/**
 * src/lib/server/invoice-ledger.ts — THE EVENT LEDGER (work order step 2).
 *
 * The Prisma-backed append path over the pure fold
 * (src/lib/server/invoice-fold.ts). Spec law: docs/mvp-spec-v0.4.7.yaml —
 * the ledger is the substrate the payment-intent service (step 3), REST+MCP
 * (step 4), issuance gate (step 5) and F1 battery (step 6) build on.
 *
 * LEDGER MECHANICS LOCKED HERE:
 *   - APPEND-ONLY IS ABSOLUTE: corrections are new events, never edits or
 *     deletions. Every append runs the PURE FOLD as the gate (fold-as-gate):
 *     load claim + events -> apply candidate in memory -> insert ONLY on ok,
 *     inside one transaction, with seq = lastSeq + 1 (contiguous from 1;
 *     seq 1 = ISSUE). Status is NEVER stored.
 *   - IDEMPOTENCY (R-1 + Gemini sharp check 2): invoice replay is idempotent
 *     by claimHash (same claim -> same record; different claim on the same
 *     invoiceId -> INVOICE_ID_EXISTS). Payment attempts: the Idempotency-Key
 *     namespace is scoped PER INVOICE (unique (invoiceId, idempotencyKey));
 *     the same key + same requestHash replays the SAME attempt (live or
 *     terminal — a key NEVER re-executes); same key + different payload ->
 *     INVOICE_IDEMPOTENCY_CONFLICT. No header key -> the derived
 *     (invoiceId, attemptSeq) key. Rows are permanent: replay never expires.
 *   - NONCE DISCIPLINE (R-2): a fresh nonce per attempt, NEVER reused —
 *     enforced by a global unique index on PaymentAttempt.nonce with ZERO
 *     exceptions ("auditability over cleverness").
 *   - ACTIVE-CHAIN RULE (Gemini sharp check 1): issueInvoice takes the
 *     service's ONE active settlement chain as an explicit argument and
 *     refuses claims whose settleChainId differs (INVOICE_CHAIN_NOT_ACTIVE).
 *     Payment attempts INHERIT the claim's settleChainId — there is no
 *     per-request cross-chain routing in Phase 1. The claim is recorded
 *     verbatim regardless.
 *   - DERIVED RESOLVE: the ledger (never the client) appends RESOLVE when a
 *     CREDIT_NOTE covers the open dispute or a settlement moots it
 *     (derived: true + sourceEventId — provenance or it did not happen).
 *   - Signature verification (EIP-712 recovery) is the CALLER's gate — the
 *     ledger records the recovered actor/role it is given. The fold enforces
 *     role/state law; the service layer (steps 3/5) enforces auth + crypto.
 */

import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { newId, randomHex, sha256Hex } from "@/lib/server/ids";
import type { TxClient } from "@/lib/server/prisma-tx";
import {
  applyEvent,
  computeReceivable,
  foldInvoice,
  httpStatusForCode,
  isTerminal,
  validateClaimStructure,
  type FoldableEvent,
  type FoldErrorCode,
  type InvoiceClaimFields,
  type InvoiceStatus,
  type ReceivableView,
} from "@/lib/server/invoice-fold";

/* ----------------------------------------------------------------- errors */

export class LedgerError extends Error {
  constructor(
    public readonly code: string,
    public readonly httpStatus: number,
    message: string,
  ) {
    super(`[${code}] ${message}`);
    this.name = "LedgerError";
  }
}

function fromFoldError(error: { code: FoldErrorCode; detail: string }): LedgerError {
  return new LedgerError(error.code, httpStatusForCode(error.code), error.detail);
}

/* ------------------------------------------------------------- mappers */

type InvoiceWithEvents = Prisma.InvoiceGetPayload<{ include: { events: true } }>;

function rowToClaim(row: {
  id: string;
  claimHash: string;
  issuer: string;
  debtor: string;
  amount: string;
  currency: string;
  settleChainId: number;
  issuedAt: number;
  dueAt: number;
  gracePeriodSeconds: number;
  lateFeeBpsPerDay: number;
  feeBearer: string;
  memo: string;
  externalRef: string;
}): InvoiceClaimFields {
  if (row.feeBearer !== "debtor" && row.feeBearer !== "issuer") {
    throw new LedgerError("LEDGER_INTERNAL", 500, `invoice ${row.id}: corrupt feeBearer ${row.feeBearer}`);
  }
  return {
    invoiceId: row.id,
    claimHash: row.claimHash,
    issuer: row.issuer,
    debtor: row.debtor,
    amount: row.amount,
    currency: row.currency,
    settleChainId: row.settleChainId,
    issuedAt: row.issuedAt,
    dueAt: row.dueAt,
    gracePeriodSeconds: row.gracePeriodSeconds,
    lateFeeBpsPerDay: row.lateFeeBpsPerDay,
    feeBearer: row.feeBearer,
    memo: row.memo,
    externalRef: row.externalRef,
  };
}

type EventRow = {
  id: string;
  seq: number;
  type: string;
  actor: string;
  role: string;
  claimHash: string;
  signature: string | null;
  payload: string;
  derived: boolean;
  sourceEventId: string | null;
  recordedAt: number;
};

function rowToFoldable(row: EventRow): FoldableEvent {
  let payload: unknown = undefined;
  if (row.payload && row.payload !== "{}") {
    try {
      payload = JSON.parse(row.payload);
    } catch {
      throw new LedgerError("LEDGER_MALFORMED", 500, `event ${row.id}: payload is not valid JSON`);
    }
  }
  return {
    eventId: row.id,
    seq: row.seq,
    type: row.type,
    actor: row.actor,
    role: row.role,
    claimHash: row.claimHash,
    signature: row.signature,
    payload,
    derived: row.derived,
    sourceEventId: row.sourceEventId,
    recordedAt: row.recordedAt,
  };
}

async function loadLedger(
  client: TxClient,
  invoiceId: string,
): Promise<{ claim: InvoiceClaimFields; events: FoldableEvent[]; row: InvoiceWithEvents } | null> {
  const row = await client.invoice.findUnique({
    where: { id: invoiceId },
    include: { events: { orderBy: { seq: "asc" } } },
  });
  if (!row) return null;
  return {
    claim: rowToClaim(row),
    events: row.events.map(rowToFoldable),
    row,
  };
}

function mintNonce(): string {
  // Canonical uint256 decimal from 128 bits of entropy. The global unique
  // index on PaymentAttempt.nonce is the hard R-2 guarantee; 128-bit collision
  // odds are negligible and the unique constraint is the backstop.
  return BigInt(`0x${randomHex(16)}`).toString();
}

/* ----------------------------------------------------------- issuance */

export interface IssueInvoiceInput {
  claim: InvoiceClaimFields;
  issuerSignature: string; // 65-byte r||s||v over the claim digest (D-INV-1 domain) — recovery is the CALLER's gate
  activeChainId: number; // the ACTIVE-CHAIN RULE input (the service's one operating chain)
  recordedAt: number; // unix seconds (the gate owns the clock)
}

export interface IssueInvoiceResult {
  invoiceId: string;
  claimHash: string;
  created: boolean; // false = the same-claim replay (idempotent by claimHash)
}

/**
 * ISSUE — the only entry point that creates an Invoice row. Structural claim
 * validation + the ACTIVE-CHAIN rule run here; the same-claim replay is
 * idempotent by claimHash (200 semantics), a different claim on the same
 * invoiceId is 409 INVOICE_ID_EXISTS.
 */
export async function issueInvoice(input: IssueInvoiceInput): Promise<IssueInvoiceResult> {
  const claimCheck = validateClaimStructure(input.claim);
  if (!claimCheck.ok) throw fromFoldError(claimCheck.error);

  // ACTIVE-CHAIN RULE (Phase 1: ONE active settlement chain — Gemini sharp
  // check 1). The claim is still recorded verbatim when this passes; a
  // foreign-chain claim never reaches the ledger at all.
  if (input.claim.settleChainId !== input.activeChainId) {
    throw new LedgerError(
      "INVOICE_CHAIN_NOT_ACTIVE",
      400,
      `claim settleChainId ${input.claim.settleChainId} is not the active settlement chain (${input.activeChainId}); no per-request cross-chain routing exists in Phase 1`,
    );
  }

  return db.$transaction(async (tx) => {
    const existing = await tx.invoice.findUnique({ where: { id: input.claim.invoiceId } });
    if (existing) {
      if (existing.claimHash !== input.claim.claimHash) {
        throw new LedgerError(
          "INVOICE_ID_EXISTS",
          409,
          `invoiceId ${input.claim.invoiceId} is already used by a DIFFERENT claim (same-claim replay is idempotent by claimHash)`,
        );
      }
      return { invoiceId: existing.id, claimHash: existing.claimHash, created: false };
    }
    // Defensive: claimHash is globally unique — the same claim content can
    // never ride a second invoiceId (the digest includes invoiceId, so this
    // is an integrity backstop, not an expected path).
    const hashCollision = await tx.invoice.findUnique({ where: { claimHash: input.claim.claimHash } });
    if (hashCollision) {
      throw new LedgerError(
        "INVOICE_ID_EXISTS",
        409,
        `claimHash ${input.claim.claimHash} already issued as ${hashCollision.id}`,
      );
    }

    await tx.invoice.create({
      data: {
        id: input.claim.invoiceId,
        claimHash: input.claim.claimHash,
        issuer: input.claim.issuer,
        debtor: input.claim.debtor,
        amount: input.claim.amount,
        currency: input.claim.currency,
        settleChainId: input.claim.settleChainId,
        issuedAt: input.claim.issuedAt,
        dueAt: input.claim.dueAt,
        gracePeriodSeconds: input.claim.gracePeriodSeconds,
        lateFeeBpsPerDay: input.claim.lateFeeBpsPerDay,
        feeBearer: input.claim.feeBearer,
        memo: input.claim.memo,
        externalRef: input.claim.externalRef,
        issuerSignature: input.issuerSignature,
      },
    });
    await tx.invoiceEvent.create({
      data: {
        id: newId("ev"),
        invoiceId: input.claim.invoiceId,
        seq: 1,
        type: "ISSUE",
        actor: input.claim.issuer,
        role: "ISSUER",
        claimHash: input.claim.claimHash,
        signature: input.issuerSignature,
        payload: "{}",
        recordedAt: input.recordedAt,
      },
    });
    return { invoiceId: input.claim.invoiceId, claimHash: input.claim.claimHash, created: true };
  });
}

/* ------------------------------------------------------------- appends */

export type AppendableKind = "ACK" | "REJECT" | "DISPUTE" | "CREDIT_NOTE" | "VOID" | "DEFAULT";

export interface AppendEventInput {
  invoiceId: string;
  type: AppendableKind;
  actor: string; // recovered signer (the CALLER verified the EIP-712 recovery)
  role: "ISSUER" | "DEBTOR";
  claimHash: string; // must equal the issued claim's claimHash
  signature?: string | null;
  payload?: Record<string, unknown>;
  recordedAt: number;
}

export interface AppendEventResult {
  eventId: string;
  seq: number;
  derivedResolveEventId?: string; // present when the append emitted a derived RESOLVE
  status: InvoiceStatus; // the post-fold status (read-time derived, returned for convenience — never stored)
}

/**
 * Append one client-actable event (ACK/REJECT/DISPUTE/CREDIT_NOTE/VOID/
 * DEFAULT) with the pure fold as the gate. RESOLVE and PAYMENT have their own
 * paths (derived-only / receipt-only). Everything happens in ONE transaction:
 * the fold validates the candidate against the current event list, then the
 * insert lands with the next contiguous seq.
 */
export async function appendInvoiceEvent(input: AppendEventInput): Promise<AppendEventResult> {
  return db.$transaction(async (tx) => {
    const ledger = await loadLedger(tx, input.invoiceId);
    if (!ledger) throw new LedgerError("INVOICE_NOT_FOUND", 404, `unknown invoiceId ${input.invoiceId}`);
    const { claim, events } = ledger;

    const current = foldInvoice(claim, events);
    if (!current.ok) throw fromFoldError(current.error);

    const candidate: FoldableEvent = {
      eventId: newId("ev"),
      seq: current.value.seq + 1,
      type: input.type,
      actor: input.actor,
      role: input.role,
      claimHash: input.claimHash,
      signature: input.signature ?? null,
      payload: input.payload,
      derived: false,
      recordedAt: input.recordedAt,
    };

    const applied = applyEvent(claim, current.value, candidate);
    if (!applied.ok) throw fromFoldError(applied.error);

    await tx.invoiceEvent.create({
      data: {
        id: candidate.eventId,
        invoiceId: input.invoiceId,
        seq: candidate.seq,
        type: candidate.type,
        actor: candidate.actor,
        role: candidate.role,
        claimHash: candidate.claimHash,
        signature: candidate.signature,
        payload: candidate.payload ? JSON.stringify(candidate.payload) : "{}",
        derived: false,
        recordedAt: candidate.recordedAt,
      },
    });

    // Derived RESOLVE (credit-note coverage of the open dispute — or the
    // credit settling the invoice outright). NEVER client-posted.
    let derivedResolveEventId: string | undefined;
    if (input.type === "CREDIT_NOTE") {
      const noteAmount = BigInt(String(input.payload?.amount ?? "0"));
      const openDisputed = BigInt(applied.value.openDisputedAmount);
      const settledNow = applied.value.status === "SETTLED";
      if (openDisputed > 0n && (noteAmount >= openDisputed || settledNow)) {
        derivedResolveEventId = await appendDerivedResolve(tx, {
          claim,
          invoiceId: input.invoiceId,
          afterView: applied.value,
          sourceEventId: candidate.eventId,
          coveredAmount: applied.value.openDisputedAmount,
          actor: candidate.actor,
          role: candidate.role,
          recordedAt: input.recordedAt,
        });
      }
    }

    return { eventId: candidate.eventId, seq: candidate.seq, derivedResolveEventId, status: applied.value.status };
  });
}

async function appendDerivedResolve(
  tx: TxClient,
  args: {
    claim: InvoiceClaimFields;
    invoiceId: string;
    afterView: { seq: number };
    sourceEventId: string;
    coveredAmount: string;
    actor: string;
    role: string;
    recordedAt: number;
  },
): Promise<string> {
  const resolveEventId = newId("ev");
  await tx.invoiceEvent.create({
    data: {
      id: resolveEventId,
      invoiceId: args.invoiceId,
      seq: args.afterView.seq + 1, // the fold view already includes the source event
      type: "RESOLVE",
      actor: args.actor,
      role: args.role,
      claimHash: args.claim.claimHash,
      signature: null,
      payload: JSON.stringify({ sourceEventId: args.sourceEventId, coveredAmount: args.coveredAmount }),
      derived: true,
      sourceEventId: args.sourceEventId,
      recordedAt: args.recordedAt,
    },
  });
  return resolveEventId;
}

/* ------------------------------------------------- payment attempts (1->N) */

export type AttemptAction =
  | { kind: "ORDER_SIGNED"; orderDigest: string }
  | { kind: "SUBMITTED"; txHash?: string } // txHash optional: commit-accepted has no tx yet (the receipt sets it)
  | { kind: "FAILED"; failureReason?: string }
  | { kind: "EXPIRED" };

const ATTEMPT_FLOW: Record<string, readonly string[]> = {
  INTENT_CREATED: ["ORDER_SIGNED", "FAILED", "EXPIRED"],
  ORDER_SIGNED: ["SUBMITTED", "FAILED", "EXPIRED"],
  SUBMITTED: ["FAILED", "EXPIRED"], // RECEIPTED goes through receiptAttempt (the Swap event is the trigger)
  RECEIPTED: [],
  FAILED: [],
  EXPIRED: [],
};

export interface CreatePaymentAttemptInput {
  invoiceId: string;
  templateId: "swap-direct" | "swap-convert" | "swap-sponsored";
  paymentCurrency?: string | null; // swap-convert only (the day-one multi-currency metric column)
  intentAmount?: string | null; // round-13 amount law (B-4): the PINNED invoice-currency target (<= outstanding at intent creation); null = derived (tracks outstanding)
  idempotencyKey?: string | null; // client header key; null -> derived (invoiceId, attemptSeq)
  requestHash: string; // sha256 over the canonical request body (same key + different payload = conflict)
  nonce?: string; // optional caller-minted nonce; else the ledger mints a fresh one (R-2)
}

export interface CreatePaymentAttemptResult {
  attempt: {
    id: string;
    invoiceId: string;
    attemptSeq: number;
    idempotencyKey: string;
    status: string;
    templateId: string;
    paymentCurrency: string | null;
    intentAmount: string | null; // round-13 amount law (B-4): the pinned invoice-currency target; null = derived (tracks outstanding)
    nonce: string;
    chainId: number;
  };
  replayed: boolean; // true when an existing attempt was returned under the same key
  terminal: boolean; // true when the replayed attempt is terminal (RECEIPTED/FAILED/EXPIRED) — the caller replays the SAME record and never re-executes
}

/**
 * Create (or idempotently return) a payment attempt. THE IDEMPOTENCY CONTRACT
 * (R-1 + Gemini sharp check 2, locked in spec): key scope is PER INVOICE;
 * same key + same requestHash -> the SAME attempt (live or terminal); same
 * key + different requestHash -> 409 INVOICE_IDEMPOTENCY_CONFLICT; no key ->
 * the derived (invoiceId, attemptSeq) key. A fresh nonce per attempt, never
 * reused (R-2). The attempt INHERITS the claim's settleChainId.
 */
export async function createPaymentAttempt(input: CreatePaymentAttemptInput): Promise<CreatePaymentAttemptResult> {
  if (input.templateId === "swap-sponsored") {
    // RESERVED Phase 2 — behind the public-bundler receipt gate (ERC-7562).
    throw new LedgerError("PHASE_GATED", 501, "templateId swap-sponsored is Phase 2 (public-bundler receipt gate); Phase 1 answers 501");
  }
  if (input.templateId === "swap-convert" && (!input.paymentCurrency || input.paymentCurrency.length === 0)) {
    throw new LedgerError("INVOICE_TERM_INVALID", 400, "templateId swap-convert requires paymentCurrency (the currency the debtor actually pays)");
  }
  if (input.templateId === "swap-direct" && input.paymentCurrency) {
    throw new LedgerError("INVOICE_TERM_INVALID", 400, "paymentCurrency is swap-convert only (null for swap-direct)");
  }

  return db.$transaction(async (tx) => {
    const ledger = await loadLedger(tx, input.invoiceId);
    if (!ledger) throw new LedgerError("INVOICE_NOT_FOUND", 404, `unknown invoiceId ${input.invoiceId}`);
    const { claim, events } = ledger;

    // Terminal states take no payment intents (spec: INVOICE_STATE_INVALID).
    const current = foldInvoice(claim, events);
    if (!current.ok) throw fromFoldError(current.error);
    if (isTerminal(current.value.status)) {
      throw new LedgerError("INVOICE_STATE_INVALID", 409, `invoice is ${current.value.status} (terminal) — no payment intents`);
    }

    const last = await tx.paymentAttempt.findFirst({
      where: { invoiceId: input.invoiceId },
      orderBy: { attemptSeq: "desc" },
    });
    const nextSeq = (last?.attemptSeq ?? 0) + 1;
    const key = input.idempotencyKey && input.idempotencyKey.length > 0
      ? input.idempotencyKey
      : `${input.invoiceId}#${nextSeq}`; // the derived (invoiceId, attemptSeq) key

    const existing = await tx.paymentAttempt.findUnique({
      where: { invoiceId_idempotencyKey: { invoiceId: input.invoiceId, idempotencyKey: key } },
    });
    if (existing) {
      if (existing.requestHash !== input.requestHash) {
        throw new LedgerError(
          "INVOICE_IDEMPOTENCY_CONFLICT",
          409,
          "the same Idempotency-Key was used with a DIFFERENT payload (R-1: the same key MUST return the same attempt; a different payload is a client bug)",
        );
      }
      // Terminal replay: the SAME terminal record is returned, never
      // re-executed (a key never resurrects — mint a NEW key for a new
      // attempt, which takes the next attemptSeq and a fresh nonce).
      return {
        attempt: attemptToResult(existing),
        replayed: true,
        terminal: isAttemptTerminal(existing.status),
      };
    }

    // ROUND-13 AMOUNT LAW (B-4) — the <= outstanding bound lives HERE, on the
    // CREATION branch only: a same-key replay never re-validates against the
    // current outstanding (R-1 — the same key returns the SAME attempt,
    // whatever the fold did since the mint). Canonical shape / > 0 were
    // checked at the service boundary.
    if (input.intentAmount != null && input.intentAmount.length > 0) {
      const amt = BigInt(input.intentAmount);
      if (amt <= 0n || amt > BigInt(current.value.outstanding)) {
        throw new LedgerError("INVOICE_AMOUNT_INVALID", 400, `amount ${input.intentAmount} exceeds outstanding ${current.value.outstanding} at intent creation (partial intents target the remainder, never above it)`);
      }
    }

    let nonce = input.nonce ?? mintNonce();
    for (let tries = 0; tries < 3; tries++) {
      const clash = await tx.paymentAttempt.findUnique({ where: { nonce } });
      if (!clash) break;
      if (input.nonce) {
        throw new LedgerError("INVOICE_STATE_INVALID", 409, `nonce ${nonce} already used (R-2: a fresh nonce per attempt, NEVER reused)`);
      }
      nonce = mintNonce();
    }
    if (await tx.paymentAttempt.findUnique({ where: { nonce } })) {
      throw new LedgerError("LEDGER_INTERNAL", 500, "nonce collision persisted after retries");
    }

    const created = await tx.paymentAttempt.create({
      data: {
        id: newId("at"),
        invoiceId: input.invoiceId,
        attemptSeq: nextSeq,
        idempotencyKey: key,
        requestHash: input.requestHash,
        status: "INTENT_CREATED",
        templateId: input.templateId,
        paymentCurrency: input.paymentCurrency ?? null,
        intentAmount: input.intentAmount ?? null, // round-13 amount law (B-4): the pinned target, immutable for the attempt's life
        nonce,
        chainId: claim.settleChainId, // ACTIVE-CHAIN INHERITANCE — no per-request cross-chain routing
      },
    });
    return { attempt: attemptToResult(created), replayed: false, terminal: false };
  });
}

function isAttemptTerminal(status: string): boolean {
  return status === "RECEIPTED" || status === "FAILED" || status === "EXPIRED";
}

function attemptToResult(a: {
  id: string;
  invoiceId: string;
  attemptSeq: number;
  idempotencyKey: string;
  status: string;
  templateId: string;
  paymentCurrency: string | null;
  intentAmount: string | null;
  nonce: string;
  chainId: number;
}): CreatePaymentAttemptResult["attempt"] {
  return {
    id: a.id,
    invoiceId: a.invoiceId,
    attemptSeq: a.attemptSeq,
    idempotencyKey: a.idempotencyKey,
    status: a.status,
    templateId: a.templateId,
    paymentCurrency: a.paymentCurrency,
    intentAmount: a.intentAmount,
    nonce: a.nonce,
    chainId: a.chainId,
  };
}

/** Transition an attempt along its state machine (ORDER_SIGNED/SUBMITTED/FAILED/EXPIRED). */
export async function transitionAttempt(attemptId: string, action: AttemptAction): Promise<{ id: string; status: string }> {
  return db.$transaction(async (tx) => {
    const attempt = await tx.paymentAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt) throw new LedgerError("INVOICE_NOT_FOUND", 404, `unknown attemptId ${attemptId}`);
    if (isAttemptTerminal(attempt.status)) {
      throw new LedgerError("INVOICE_STATE_INVALID", 409, `attempt ${attemptId} is ${attempt.status} (terminal) — a new attempt needs a new key`);
    }
    if (!ATTEMPT_FLOW[attempt.status].includes(action.kind)) {
      throw new LedgerError("INVOICE_STATE_INVALID", 409, `attempt ${attemptId}: ${attempt.status} -> ${action.kind} not allowed (machine: INTENT_CREATED -> ORDER_SIGNED -> SUBMITTED -> RECEIPTED | FAILED | EXPIRED)`);
    }
    const updated = await tx.paymentAttempt.update({
      where: { id: attemptId },
      data:
        action.kind === "ORDER_SIGNED"
          ? { status: "ORDER_SIGNED", orderDigest: action.orderDigest }
          : action.kind === "SUBMITTED"
            ? { status: "SUBMITTED", ...(action.txHash ? { txHash: action.txHash } : {}) }
            : action.kind === "FAILED"
              ? { status: "FAILED", failureReason: action.failureReason ?? "recorded, nothing corrupted" }
              : { status: "EXPIRED" },
    });
    return { id: updated.id, status: updated.status };
  });
}

export interface ReceiptAttemptInput {
  attemptId: string;
  txHash: string; // the settlement receipt pointer (the Swap event's tx)
  receiptRefs?: string[]; // Swap-event fields incl. protocolFeeAmount — the event alone reconstructs the settlement proof
  amount: string; // invoice-currency atomic units the creditor netted (the PAYMENT event amount)
  recordedAt: number; // unix seconds of the observed Swap event
}

export interface ReceiptAttemptResult {
  attemptId: string;
  status: "RECEIPTED";
  paymentEventId: string;
  derivedResolveEventId?: string; // mooting RESOLVE when the settlement zeroes a disputed remainder
  status_after: InvoiceStatus;
}

/**
 * RECEIPTED — the Swap event is seen (the settlement receipt, source-verified
 * Task 55: nonce + both parties + both legs + protocolFeeAmount + blockNumber).
 * One transaction: attempt -> RECEIPTED, PAYMENT ledger event appended through
 * the pure fold (one receipt per attemptId, fresh nonce never reused), and the
 * mooting RESOLVE emitted when the settlement zeroes an open dispute.
 * The receipt is ground truth: allowed from any non-terminal attempt state.
 */
export async function receiptAttempt(input: ReceiptAttemptInput): Promise<ReceiptAttemptResult> {
  return db.$transaction(async (tx) => {
    const attempt = await tx.paymentAttempt.findUnique({ where: { id: input.attemptId }, include: { invoice: true } });
    if (!attempt) throw new LedgerError("INVOICE_NOT_FOUND", 404, `unknown attemptId ${input.attemptId}`);
    if (attempt.status === "RECEIPTED") {
      throw new LedgerError("INVOICE_STATE_INVALID", 409, `attempt ${input.attemptId} already RECEIPTED (one settlement receipt per attempt)`);
    }
    if (isAttemptTerminal(attempt.status)) {
      throw new LedgerError("INVOICE_STATE_INVALID", 409, `attempt ${input.attemptId} is ${attempt.status} (terminal) — the Swap receipt cannot bind to a dead attempt`);
    }
    const claim = rowToClaim(attempt.invoice);

    const ledger = await loadLedger(tx, attempt.invoiceId);
    if (!ledger) throw new LedgerError("LEDGER_INTERNAL", 500, `invoice ${attempt.invoiceId} vanished mid-transaction`);
    const current = foldInvoice(claim, ledger.events);
    if (!current.ok) throw fromFoldError(current.error);

    const paymentEventId = newId("ev");
    const candidate: FoldableEvent = {
      eventId: paymentEventId,
      seq: current.value.seq + 1,
      type: "PAYMENT",
      actor: claim.debtor,
      role: "DEBTOR",
      claimHash: claim.claimHash,
      signature: null, // the debtor's EXISTING Order signature IS the payment's signature
      payload: {
        attemptId: attempt.id,
        attemptSeq: attempt.attemptSeq,
        nonce: attempt.nonce,
        chainId: attempt.chainId,
        txHash: input.txHash,
        amount: input.amount,
        receiptRefs: input.receiptRefs ?? [],
      },
      derived: false,
      recordedAt: input.recordedAt,
    };

    const applied = applyEvent(claim, current.value, candidate);
    if (!applied.ok) throw fromFoldError(applied.error);

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: { status: "RECEIPTED", txHash: input.txHash, receiptRefs: JSON.stringify(input.receiptRefs ?? []) },
    });
    await tx.invoiceEvent.create({
      data: {
        id: paymentEventId,
        invoiceId: attempt.invoiceId,
        seq: candidate.seq,
        type: "PAYMENT",
        actor: candidate.actor,
        role: candidate.role,
        claimHash: candidate.claimHash,
        signature: null,
        payload: JSON.stringify(candidate.payload),
        derived: false,
        recordedAt: candidate.recordedAt,
      },
    });

    let derivedResolveEventId: string | undefined;
    if (BigInt(applied.value.outstanding) === 0n && BigInt(applied.value.openDisputedAmount) > 0n) {
      // Mooting on full settlement — derived, never client-posted.
      derivedResolveEventId = await appendDerivedResolve(tx, {
        claim,
        invoiceId: attempt.invoiceId,
        afterView: applied.value,
        sourceEventId: paymentEventId,
        coveredAmount: applied.value.openDisputedAmount,
        actor: candidate.actor,
        role: candidate.role,
        recordedAt: input.recordedAt,
      });
    }

    return {
      attemptId: attempt.id,
      status: "RECEIPTED",
      paymentEventId,
      derivedResolveEventId,
      status_after: applied.value.status,
    };
  });
}

/* ------------------------------------------------------------ read path */

export interface ReceivableWithEvents extends ReceivableView {
  events: FoldableEvent[]; // the audit trail is first-class (spec Receivable.events)
}

/** The pure-fold view of one invoice (status never stored; recomputed at read time). */
export async function loadReceivable(invoiceId: string, nowSeconds: number): Promise<ReceivableWithEvents> {
  const ledger = await loadLedger(db, invoiceId);
  if (!ledger) throw new LedgerError("INVOICE_NOT_FOUND", 404, `unknown invoiceId ${invoiceId}`);
  const receivable = computeReceivable(ledger.claim, ledger.events, nowSeconds);
  if (!receivable.ok) throw fromFoldError(receivable.error);
  return { ...receivable.value, events: ledger.events };
}

/* --------------------------------------------------- request hash helper */

/** Canonical request-body hash for the idempotency conflict check (stable JSON key sort). */
export function canonicalRequestHash(body: unknown): string {
  return sha256Hex(stableStringify(body));
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(rec[k])}`).join(",")}}`;
}
