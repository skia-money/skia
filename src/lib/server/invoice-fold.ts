/**
 * src/lib/server/invoice-fold.ts — THE PURE FOLD (work order step 2).
 *
 * Spec law: docs/mvp-spec-v0.4.7.yaml (the lock layer — fold precedence R-3
 * "LOCKED BEFORE CODE", the 9-kind taxonomy, the 7 fold states, the two-clocks
 * rule, the locked late-fee formula) + docs/ops/invoice-thesis-intake-2026-11-29.md.
 *
 * PURITY CONTRACT (property-tested by scripts/invoice-fold-property-test.ts —
 * "no unreachable states; overdue/partial always derivable"):
 *   - No I/O, no clock, no randomness. Time enters ONLY through explicit
 *     arguments (`nowSeconds` for read-time accrual, `recordedAt` fields on
 *     events — which is how the DEFAULT-after-grace check stays pure).
 *   - applyEvent returns a NEW view; the input view and events are never
 *     mutated. fold(shuffled events) == fold(sorted events) — the fold sorts
 *     a copy by seq.
 *   - Money arithmetic is BigInt atomic units ONLY — floats never touch money
 *     on this surface (strings in, canonical strings out).
 *
 * TRUST BOUNDARY (honest, disclosed): the fold validates ROLES, STATE and
 * LEDGER INTEGRITY — it does NOT verify EIP-712 signatures. Signature
 * verification happens at the append boundary (the invoice service verifies
 * the recovered signer before calling the ledger append); the decision-word /
 * disputedAmount ledger-trust boundary is the disclosed Phase-1 posture.
 *
 * STATE MACHINE (spec InvoiceStatus — DERIVED, NEVER STORED):
 *   ISSUE -> ISSUED; +ACK -> ACKNOWLEDGED; +first receipted payment while
 *   outstanding > 0 -> PARTIALLY_PAID; outstanding == 0 -> SETTLED (terminal);
 *   +REJECT -> REJECTED (terminal); +VOID -> VOIDED (terminal); +DEFAULT
 *   (issuer, ONLY after dueAt + gracePeriodSeconds, ONLY from a non-terminal
 *   state with outstanding > 0) -> DEFAULTED (terminal). OVERDUE and
 *   OPEN-DISPUTE are orthogonal FLAGS on the Receivable view, not states.
 *
 * EVENT RULES (9 kinds):
 *   ISSUE        seq 1, first event, actor = issuer (role ISSUER).
 *   ACK          ISSUED -> ACKNOWLEDGED. Debtor only.
 *   REJECT       ISSUED -> REJECTED (terminal). Debtor only.
 *   DISPUTE      ISSUED|ACKNOWLEDGED|PARTIALLY_PAID; disputedAmount
 *                (0 < amt <= outstanding) SUPERSEDES the open dispute
 *                (replace, never sum). Debtor only. State unchanged.
 *   CREDIT_NOTE  ISSUED|ACKNOWLEDGED|PARTIALLY_PAID; creditId unique per
 *                invoice; 0 < amount <= outstanding; reduces PRINCIPAL ONLY
 *                (credited exactly once — the dispute closure it triggers is
 *                a FLAG transition the ledger records as a derived RESOLVE
 *                event, never a second deduction). Issuer only.
 *                outstanding' == 0 -> SETTLED (a credit note can settle).
 *   RESOLVE      DERIVED ONLY (derived === true, sourceEventId REQUIRED —
 *                provenance or it did not happen). Requires an open dispute;
 *                coveredAmount must equal the open disputed amount; zeroes
 *                the flag. State unchanged — and valid from ANY state,
 *                INCLUDING SETTLED (the ledger appends the mooting RESOLVE
 *                right after the settlement event that drove outstanding to
 *                0; a non-terminal guard here would make that ledger
 *                unfoldable on replay). NEVER client-posted.
 *   PAYMENT      Recordable in EVERY state (spec: payments received on a
 *                VOIDED/REJECTED claim are recorded as events — refunds are
 *                out-of-band in Phase 1). Debtor only. Guards: amount > 0;
 *                attemptId unique across PAYMENT events (one receipt per
 *                attempt); nonce unique across PAYMENT events (R-2: the nonce
 *                column is a complete payment history with no exceptions);
 *                payload.chainId == claim.settleChainId (D-INV-1: the rail
 *                where the claim resolves). Money ALWAYS counts (paidToDate
 *                += amount); the STATUS transition happens only from a
 *                non-terminal state (outstanding' == 0 -> SETTLED, else
 *                PARTIALLY_PAID); terminals are absorbing.
 *   VOID         ISSUED|ACKNOWLEDGED|PARTIALLY_PAID -> VOIDED (terminal).
 *                Issuer only. ROUND-13 VOID GUARD (G-2): refused once
 *                paidToDate > 0 (409) — a VOID after money moved strands
 *                debtor funds on the out-of-band path; VOID stays a clean-
 *                withdrawal instrument for UNPAID claims, moneyed claims
 *                unwind with credit notes. creditedToDate does NOT trip the
 *                guard (no debtor funds involved).
 *   DEFAULT      ISSUED|ACKNOWLEDGED|PARTIALLY_PAID with outstanding > 0;
 *                recordedAt >= dueAt + gracePeriodSeconds (the fold checks
 *                this PURELY from data — the append gate owns the clock);
 *                payload.declaredAfterGraceSeconds must equal the computed
 *                gap -> DEFAULTED (terminal). An ASSERTED issuer signal,
 *                never cryptographic proof (R-5). ROUND-13 FEE FREEZE (G-3):
 *                the late-fee clock freezes at the DEFAULT event's recordedAt
 *                — terminals are absorbing, the fee clock stops with the
 *                status; the freeze point is ledger-recorded provenance.
 */

/* ------------------------------------------------------------------ types */

export const INVOICE_STATUSES = [
  "ISSUED",
  "ACKNOWLEDGED",
  "PARTIALLY_PAID",
  "SETTLED",
  "REJECTED",
  "VOIDED",
  "DEFAULTED",
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_EVENT_TYPES = [
  "ISSUE",
  "ACK",
  "REJECT",
  "DISPUTE",
  "CREDIT_NOTE",
  "RESOLVE",
  "PAYMENT",
  "VOID",
  "DEFAULT",
] as const;
export type InvoiceEventType = (typeof INVOICE_EVENT_TYPES)[number];

export type EventRole = "ISSUER" | "DEBTOR";

export const TERMINAL_STATUSES: readonly InvoiceStatus[] = [
  "SETTLED",
  "REJECTED",
  "VOIDED",
  "DEFAULTED",
];

const NON_TERMINAL: readonly InvoiceStatus[] = ["ISSUED", "ACKNOWLEDGED", "PARTIALLY_PAID"];

export function isTerminal(status: InvoiceStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** The signed InvoiceClaim fields the fold needs (the Invoice row's claim block). */
export interface InvoiceClaimFields {
  invoiceId: string;
  claimHash: string;
  issuer: string;
  debtor: string;
  amount: string; // face amount, invoice-currency atomic units
  currency: string;
  settleChainId: number;
  issuedAt: number;
  dueAt: number;
  gracePeriodSeconds: number;
  lateFeeBpsPerDay: number;
  feeBearer: "debtor" | "issuer";
  memo: string;
  externalRef: string;
}

/** A ledger event normalized for folding (parsed payload, seq int). */
export interface FoldableEvent {
  eventId: string;
  seq: number;
  type: string;
  actor: string;
  role: string;
  claimHash: string;
  signature?: string | null;
  payload?: unknown;
  derived?: boolean;
  sourceEventId?: string | null;
  recordedAt: number;
}

/* ----------------------------------------------------------------- errors */

/**
 * Fold error codes map onto the reserved invoice group of the error registry
 * (src/lib/server/error-registry.ts). LEDGER_MALFORMED is INTERNAL ledger
 * integrity (never client-caused in Phase 1: events are ledger-minted) — the
 * service layer maps it to a 500.
 */
export type FoldErrorCode =
  | "INVOICE_STATE_INVALID"
  | "INVOICE_AMOUNT_INVALID"
  | "INVOICE_PARTY_MISMATCH"
  | "INVOICE_CLAIM_HASH_MISMATCH"
  | "INVOICE_TERM_INVALID"
  | "LEDGER_MALFORMED";

const HTTP_FOR_CODE: Record<string, number> = {
  INVOICE_STATE_INVALID: 409,
  INVOICE_AMOUNT_INVALID: 400,
  INVOICE_PARTY_MISMATCH: 403,
  INVOICE_CLAIM_HASH_MISMATCH: 409,
  INVOICE_TERM_INVALID: 400,
  INVOICE_CURRENCY_UNSUPPORTED: 400,
  INVOICE_SIGNATURE_INVALID: 400,
  INVOICE_CHAIN_NOT_ACTIVE: 400,
  INVOICE_NOT_FOUND: 404,
  INVOICE_ID_EXISTS: 409,
  INVOICE_IDEMPOTENCY_CONFLICT: 409,
  INVOICE_JURISDICTION_RESTRICTED: 422,
  LEDGER_MALFORMED: 500,
  LEDGER_INTERNAL: 500,
  PHASE_GATED: 501,
};

export function httpStatusForCode(code: string): number {
  return HTTP_FOR_CODE[code] ?? 500;
}

export class FoldError extends Error {
  constructor(
    public readonly code: FoldErrorCode,
    public readonly detail: string,
  ) {
    super(`[${code}] ${detail}`);
    this.name = "FoldError";
  }
}

export type FoldResult<T> = { ok: true; value: T } | { ok: false; error: FoldError };

function ok<T>(value: T): FoldResult<T> {
  return { ok: true, value };
}

function err<T>(code: FoldErrorCode, detail: string): FoldResult<T> {
  return { ok: false, error: new FoldError(code, detail) };
}

/* ------------------------------------------------------------- primitives */

const ATOMIC_RE = /^(0|[1-9][0-9]*)$/; // canonical integer decimal string (no leading zeros)

/** Canonical uint256 decimal string — rejects non-strings, floats, leading zeros. */
export function isAtomicUint(s: unknown): s is string {
  return typeof s === "string" && ATOMIC_RE.test(s);
}

function parsePositiveAmount(s: unknown, label: string): FoldResult<bigint> {
  if (!isAtomicUint(s)) {
    return err("LEDGER_MALFORMED", `${label}: missing or non-canonical amount field`);
  }
  const v = BigInt(s);
  if (v <= 0n) return err("INVOICE_AMOUNT_INVALID", `${label}: amount must be a positive integer (atomic units), got ${s}`);
  return ok(v);
}

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const HASH32_RE = /^0x[0-9a-fA-F]{64}$/;

function isInt(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n);
}

function payloadObject(evt: FoldableEvent): FoldResult<Record<string, unknown>> {
  if (evt.payload === undefined || evt.payload === null) return ok({});
  if (typeof evt.payload !== "object" || Array.isArray(evt.payload)) {
    return err("LEDGER_MALFORMED", `seq ${evt.seq} ${evt.type}: payload must be an object`);
  }
  return ok(evt.payload as Record<string, unknown>);
}

function payloadString(p: Record<string, unknown>, key: string): string | null {
  const v = p[key];
  return typeof v === "string" && v.length > 0 ? v : null;
}

/* ------------------------------------------------------- claim validation */

/**
 * Structural claim validation (INVOICE_TERM_INVALID / INVOICE_AMOUNT_INVALID).
 * NOTE: currency-attestation, signature recovery and the ACTIVE-CHAIN rule
 * are service-layer gates (steps 3/5) — the fold is chain-agnostic by design
 * (it records settleChainId verbatim).
 */
export function validateClaimStructure(claim: InvoiceClaimFields): FoldResult<true> {
  if (typeof claim.invoiceId !== "string" || claim.invoiceId.length < 1 || claim.invoiceId.length > 64) {
    return err("INVOICE_TERM_INVALID", "invoiceId must be a 1..64 char string");
  }
  if (!ADDR_RE.test(claim.issuer)) return err("INVOICE_TERM_INVALID", "issuer must be a 0x address");
  if (!ADDR_RE.test(claim.debtor)) return err("INVOICE_TERM_INVALID", "debtor must be a 0x address");
  if (claim.issuer.toLowerCase() === claim.debtor.toLowerCase()) {
    return err("INVOICE_TERM_INVALID", "issuer and debtor must differ");
  }
  if (!HASH32_RE.test(claim.claimHash)) return err("INVOICE_TERM_INVALID", "claimHash must be a 32-byte 0x hash");
  if (!isAtomicUint(claim.amount) || BigInt(claim.amount) <= 0n) {
    return err("INVOICE_AMOUNT_INVALID", "face amount must be a positive integer in atomic units");
  }
  if (typeof claim.currency !== "string" || claim.currency.length === 0 || claim.currency.length > 32) {
    return err("INVOICE_TERM_INVALID", "currency must be a 1..32 char settlement-accepted symbol");
  }
  if (!isInt(claim.settleChainId) || claim.settleChainId <= 0) {
    return err("INVOICE_TERM_INVALID", "settleChainId must be a positive integer (EIP-155)");
  }
  if (!isInt(claim.issuedAt) || !isInt(claim.dueAt) || claim.issuedAt <= 0) {
    return err("INVOICE_TERM_INVALID", "issuedAt/dueAt must be positive unix-seconds integers");
  }
  if (claim.dueAt <= claim.issuedAt) {
    return err("INVOICE_TERM_INVALID", "dueAt must be > issuedAt (two-clocks rule: unix seconds, never a block number)");
  }
  if (!isInt(claim.gracePeriodSeconds) || claim.gracePeriodSeconds < 0) {
    return err("INVOICE_TERM_INVALID", "gracePeriodSeconds must be an integer >= 0");
  }
  if (!isInt(claim.lateFeeBpsPerDay) || claim.lateFeeBpsPerDay < 0 || claim.lateFeeBpsPerDay > 10000) {
    return err("INVOICE_TERM_INVALID", "lateFeeBpsPerDay must be an integer in 0..10000 (validation guard)");
  }
  if (claim.feeBearer !== "debtor" && claim.feeBearer !== "issuer") {
    return err("INVOICE_TERM_INVALID", 'feeBearer must be "debtor" | "issuer" (a pricing term, never a protocol path)');
  }
  if (typeof claim.memo !== "string" || claim.memo.length > 256) {
    return err("INVOICE_TERM_INVALID", "memo must be a string of at most 256 chars (NOT a negotiation transcript)");
  }
  if (typeof claim.externalRef !== "string" || claim.externalRef.length > 128) {
    return err("INVOICE_TERM_INVALID", "externalRef must be a string of at most 128 chars (always encoded in the digest)");
  }
  return ok(true);
}

/* --------------------------------------------------------------- the view */

/**
 * The folded view. Amounts are canonical uint256 decimal strings. The seen*
 * arrays are append-gate bookkeeping (uniqueness scans) — NOT part of the
 * wire Receivable shape.
 */
export interface InvoiceFoldView {
  invoiceId: string;
  claimHash: string;
  issuer: string;
  debtor: string;
  currency: string;
  settleChainId: number;
  faceAmount: string;
  status: InvoiceStatus;
  paidToDate: string;
  creditedToDate: string;
  outstanding: string; // max(0, face − paidToDate − creditedToDate)
  openDisputedAmount: string; // the latest open DISPUTE's amount (SUPERSEDES, never sums); 0 when none/resolved
  surplus: string; // max(0, paidToDate + creditedToDate − faceAmount) — out-of-band refund in Phase 1 (disclosed)
  seq: number; // last applied event seq (0 = claim only, before ISSUE)
  lastRecordedAt: number | null;
  defaultedAt: number | null; // the DEFAULT event's recordedAt (round-13 G-3: the late-fee clock freezes here) — append-gate bookkeeping, NOT wire
  seenAttemptIds: readonly string[];
  seenNonces: readonly string[];
  seenCreditIds: readonly string[];
}

export function initialView(claim: InvoiceClaimFields): InvoiceFoldView {
  return {
    invoiceId: claim.invoiceId,
    claimHash: claim.claimHash,
    issuer: claim.issuer,
    debtor: claim.debtor,
    currency: claim.currency,
    settleChainId: claim.settleChainId,
    faceAmount: claim.amount,
    status: "ISSUED", // provisional — materialized by the ISSUE event; fold() requires ISSUE as seq 1
    paidToDate: "0",
    creditedToDate: "0",
    outstanding: claim.amount,
    openDisputedAmount: "0",
    surplus: "0",
    seq: 0,
    lastRecordedAt: null,
    defaultedAt: null,
    seenAttemptIds: [],
    seenNonces: [],
    seenCreditIds: [],
  };
}

const b = (s: string): bigint => BigInt(s);
const canonical = (n: bigint): string => n.toString();

/* ----------------------------------------------------------- applyEvent  */

/**
 * Apply ONE event to a view. Returns a NEW view (never mutates the inputs).
 * Total: every (view, event) pair yields a Result — never throws (the
 * exhaustive-matrix property test proves it over all 7 states x 9 kinds).
 */
export function applyEvent(
  claim: InvoiceClaimFields,
  view: InvoiceFoldView,
  evt: FoldableEvent,
): FoldResult<InvoiceFoldView> {
  // -- ledger integrity: known kind, bound claim, seq order ----------------
  if (!(INVOICE_EVENT_TYPES as readonly string[]).includes(evt.type)) {
    return err("LEDGER_MALFORMED", `seq ${evt.seq}: unknown event type ${evt.type}`);
  }
  if (evt.type === "ISSUE") {
    return err("LEDGER_MALFORMED", `seq ${evt.seq}: ISSUE must be exactly the first event (seq 1)`);
  }
  if (evt.claimHash !== claim.claimHash) {
    return err("INVOICE_CLAIM_HASH_MISMATCH", `seq ${evt.seq} ${evt.type}: event binds claimHash ${evt.claimHash}, issued claim is ${claim.claimHash}`);
  }
  if (!Number.isInteger(evt.seq) || evt.seq !== view.seq + 1) {
    return err("LEDGER_MALFORMED", `seq ${evt.seq}: expected ${view.seq + 1} (contiguous per-invoice sequence)`);
  }
  if (!Number.isInteger(evt.recordedAt) || evt.recordedAt <= 0) {
    return err("LEDGER_MALFORMED", `seq ${evt.seq}: recordedAt must be a positive unix-seconds integer`);
  }
  const payloadRes = payloadObject(evt);
  if (!payloadRes.ok) return payloadRes;
  const p = payloadRes.value;

  // role enum + party binding (the fold trusts the ledger's recovered actor —
  // signature verification is the append boundary's job; see the trust note).
  if (evt.role !== "ISSUER" && evt.role !== "DEBTOR") {
    return err("LEDGER_MALFORMED", `seq ${evt.seq}: role must be ISSUER | DEBTOR`);
  }
  const actorIsIssuer = evt.actor.toLowerCase() === claim.issuer.toLowerCase();
  const actorIsDebtor = evt.actor.toLowerCase() === claim.debtor.toLowerCase();
  if (!actorIsIssuer && !actorIsDebtor) {
    return err("INVOICE_PARTY_MISMATCH", `seq ${evt.seq} ${evt.type}: actor ${evt.actor} is neither issuer nor debtor`);
  }
  if ((evt.role === "ISSUER") !== actorIsIssuer || (evt.role === "DEBTOR") !== actorIsDebtor) {
    return err("INVOICE_PARTY_MISMATCH", `seq ${evt.seq} ${evt.type}: role ${evt.role} does not match the recovered actor`);
  }

  // helper: next view skeleton (shares immutable party fields, advances seq)
  const next = (patch: Partial<InvoiceFoldView>): InvoiceFoldView => ({
    ...view,
    ...patch,
    seq: evt.seq,
    lastRecordedAt: evt.recordedAt,
  });

  switch (evt.type) {
    case "ACK": {
      if (view.status !== "ISSUED") {
        return err("INVOICE_STATE_INVALID", `ACK is valid only from ISSUED (current ${view.status})`);
      }
      if (evt.role !== "DEBTOR") {
        return err("INVOICE_PARTY_MISMATCH", "ACK is the debtor's countersignature over the SAME claim digest");
      }
      return ok(next({ status: "ACKNOWLEDGED" }));
    }

    case "REJECT": {
      if (view.status !== "ISSUED") {
        return err("INVOICE_STATE_INVALID", `REJECT is valid only from ISSUED (current ${view.status})`);
      }
      if (evt.role !== "DEBTOR") {
        return err("INVOICE_PARTY_MISMATCH", "REJECT is the debtor's countersignature");
      }
      return ok(next({ status: "REJECTED" })); // terminal
    }

    case "DISPUTE": {
      if (!NON_TERMINAL.includes(view.status)) {
        return err("INVOICE_STATE_INVALID", `DISPUTE is valid only from a non-terminal state (current ${view.status})`);
      }
      if (evt.role !== "DEBTOR") {
        return err("INVOICE_PARTY_MISMATCH", "DISPUTE is the debtor's countersignature");
      }
      const amt = parsePositiveAmount(p.disputedAmount, `seq ${evt.seq} DISPUTE.disputedAmount`);
      if (!amt.ok) return amt;
      const outstanding = b(view.outstanding);
      if (amt.value > outstanding) {
        return err("INVOICE_STATE_INVALID", `disputedAmount ${amt.value} exceeds outstanding ${outstanding} (partial disputes allowed, never above the remainder)`);
      }
      // SUPERSEDES, never sums — the fold reads the latest open dispute.
      return ok(next({ openDisputedAmount: canonical(amt.value) }));
    }

    case "CREDIT_NOTE": {
      if (!NON_TERMINAL.includes(view.status)) {
        return err("INVOICE_STATE_INVALID", `CREDIT_NOTE is valid only from a non-terminal state (current ${view.status})`);
      }
      if (evt.role !== "ISSUER") {
        return err("INVOICE_PARTY_MISMATCH", "CREDIT_NOTE is the issuer-signed CreditNotice (the ONLY second EIP-712 type)");
      }
      const creditId = payloadString(p, "creditId");
      if (!creditId) return err("LEDGER_MALFORMED", `seq ${evt.seq} CREDIT_NOTE: creditId required`);
      if (view.seenCreditIds.includes(creditId)) {
        return err("INVOICE_STATE_INVALID", `creditId ${creditId} already used on this invoice (unique per invoice)`);
      }
      const amt = parsePositiveAmount(p.amount, `seq ${evt.seq} CREDIT_NOTE.amount`);
      if (!amt.ok) return amt;
      const outstanding = b(view.outstanding);
      if (amt.value > outstanding) {
        return err("INVOICE_STATE_INVALID", `credit note ${amt.value} exceeds outstanding ${outstanding} (reduces PRINCIPAL ONLY, credited exactly once)`);
      }
      const credited = b(view.creditedToDate) + amt.value;
      const discharged = b(view.paidToDate) + credited;
      const outstandingAfter = b(view.faceAmount) - discharged;
      return ok(
        next({
          creditedToDate: canonical(credited),
          outstanding: canonical(outstandingAfter > 0n ? outstandingAfter : 0n),
          surplus: canonical(discharged > b(view.faceAmount) ? discharged - b(view.faceAmount) : 0n),
          status: outstandingAfter <= 0n ? "SETTLED" : view.status, // a credit note can settle
          seenCreditIds: [...view.seenCreditIds, creditId],
        }),
      );
    }

    case "RESOLVE": {
      // DERIVED ONLY — never client-posted (provenance or it did not happen).
      if (evt.derived !== true || !evt.sourceEventId) {
        return err("LEDGER_MALFORMED", `seq ${evt.seq} RESOLVE: must be ledger-derived (derived: true + sourceEventId — NEVER client-posted)`);
      }
      // Valid from ANY state with an open dispute — including SETTLED (the
      // mooting RESOLVE follows the settlement event that zeroed outstanding;
      // it is a FLAG transition and never changes status, so terminals stay
      // absorbing for status purposes).
      const open = b(view.openDisputedAmount);
      if (open <= 0n) {
        return err("INVOICE_STATE_INVALID", "RESOLVE requires an open dispute (the flag is already closed)");
      }
      const covered = parsePositiveAmount(p.coveredAmount, `seq ${evt.seq} RESOLVE.coveredAmount`);
      if (!covered.ok) return covered;
      if (covered.value !== open) {
        return err("INVOICE_STATE_INVALID", `RESOLVE.coveredAmount ${covered.value} must equal the open disputed amount ${open} (zeroes exactly that flag)`);
      }
      return ok(next({ openDisputedAmount: "0" })); // FLAG transition — state unchanged
    }

    case "PAYMENT": {
      // Recordable in EVERY state (payments on VOIDED/REJECTED claims are
      // recorded as events; refunds are out-of-band in Phase 1).
      if (evt.role !== "DEBTOR") {
        return err("INVOICE_PARTY_MISMATCH", "PAYMENT is the debtor's settlement (the Order signature IS the payment's signature)");
      }
      const attemptId = payloadString(p, "attemptId");
      const nonce = payloadString(p, "nonce");
      if (!attemptId || !nonce) {
        return err("LEDGER_MALFORMED", `seq ${evt.seq} PAYMENT: attemptId and nonce required (invoiceId <-> attempt <-> nonce <-> txHash <-> chainId mapping)`);
      }
      if (!isInt(p.attemptSeq) || (p.attemptSeq as number) <= 0) {
        return err("LEDGER_MALFORMED", `seq ${evt.seq} PAYMENT: attemptSeq must be a positive integer`);
      }
      if (!isInt(p.chainId)) {
        return err("LEDGER_MALFORMED", `seq ${evt.seq} PAYMENT: chainId required (recorded from day one — Gemini watchout 1)`);
      }
      if (p.chainId !== claim.settleChainId) {
        return err("LEDGER_MALFORMED", `seq ${evt.seq} PAYMENT: chainId ${p.chainId} != claim settleChainId ${claim.settleChainId} (D-INV-1: the claim settles on its own rail)`);
      }
      if (view.seenAttemptIds.includes(attemptId)) {
        return err("LEDGER_MALFORMED", `seq ${evt.seq} PAYMENT: attemptId ${attemptId} already receipted (one settlement receipt per attempt)`);
      }
      if (view.seenNonces.includes(nonce)) {
        return err("LEDGER_MALFORMED", `seq ${evt.seq} PAYMENT: nonce ${nonce} already seen (R-2: fresh nonce per attempt, NEVER reused — no exceptions)`);
      }
      const amt = parsePositiveAmount(p.amount, `seq ${evt.seq} PAYMENT.amount`);
      if (!amt.ok) return amt;
      const paid = b(view.paidToDate) + amt.value;
      const discharged = paid + b(view.creditedToDate);
      const face = b(view.faceAmount);
      const outstandingAfter = face - discharged;
      // STATUS transition only from a non-terminal state; terminals absorb.
      const status: InvoiceStatus = isTerminal(view.status)
        ? view.status
        : outstandingAfter <= 0n
          ? "SETTLED"
          : "PARTIALLY_PAID";
      return ok(
        next({
          paidToDate: canonical(paid),
          outstanding: canonical(outstandingAfter > 0n ? outstandingAfter : 0n),
          surplus: canonical(discharged > face ? discharged - face : 0n),
          status,
          seenAttemptIds: [...view.seenAttemptIds, attemptId],
          seenNonces: [...view.seenNonces, nonce],
        }),
      );
    }

    case "VOID": {
      if (!NON_TERMINAL.includes(view.status)) {
        return err("INVOICE_STATE_INVALID", `VOID is valid only from a non-terminal state (current ${view.status})`);
      }
      if (evt.role !== "ISSUER") {
        return err("INVOICE_PARTY_MISMATCH", "VOID is the issuer's withdrawal");
      }
      // ROUND-13 VOID GUARD (G-2): a VOID after money moved strands debtor
      // funds on the out-of-band refund path — refuse it. VOID withdraws an
      // UNPAID claim; a moneyed claim unwinds with credit notes (the designed
      // bilateral instrument). creditedToDate does NOT trip this guard (the
      // issuer's own concession — no debtor funds involved).
      if (b(view.paidToDate) > 0n) {
        return err("INVOICE_STATE_INVALID", `VOID refused: paidToDate ${view.paidToDate} > 0 (round-13 G-2 — a claim money has touched unwinds with credit notes, never VOID; refunds are out-of-band in Phase 1)`);
      }
      return ok(next({ status: "VOIDED" })); // terminal
    }

    case "DEFAULT": {
      if (!NON_TERMINAL.includes(view.status)) {
        return err("INVOICE_STATE_INVALID", `DEFAULT is valid only from a non-terminal state (current ${view.status})`);
      }
      if (evt.role !== "ISSUER") {
        return err("INVOICE_PARTY_MISMATCH", "DEFAULT is an issuer-asserted signal (R-5 — asserted, never proof)");
      }
      if (b(view.outstanding) <= 0n) {
        return err("INVOICE_STATE_INVALID", "DEFAULT requires outstanding > 0");
      }
      const accrualStart = claim.dueAt + claim.gracePeriodSeconds;
      if (evt.recordedAt < accrualStart) {
        return err("INVOICE_STATE_INVALID", `DEFAULT is valid ONLY after dueAt + gracePeriodSeconds (${accrualStart}); recordedAt ${evt.recordedAt}`);
      }
      const declared = p.declaredAfterGraceSeconds;
      const computedGap = evt.recordedAt - accrualStart;
      if (!isInt(declared) || (declared as number) !== computedGap) {
        return err("INVOICE_STATE_INVALID", `DEFAULT payload declaredAfterGraceSeconds must equal recordedAt − (dueAt + grace) = ${computedGap}`);
      }
      return ok(next({ status: "DEFAULTED", defaultedAt: evt.recordedAt })); // terminal; the fee clock freezes here (G-3)
    }

    default: {
      // Unreachable in a well-formed ledger: the kind whitelist above rejects
      // everything that is not one of the 9 kinds, and ISSUE is rejected
      // explicitly (seq-1-only). This arm exists so the switch is TOTAL —
      // the fold can never fall through silently.
      return err("LEDGER_MALFORMED", `seq ${evt.seq}: unhandled event type ${String(evt.type)}`);
    }
  }
}

/* ------------------------------------------------------------------- fold */

/**
 * Fold the full event list into a view. Validates the ledger's structural
 * invariants: ISSUE first at seq 1, contiguous seq, events sorted by seq
 * (the input may arrive in any order — the fold sorts a COPY; never mutates).
 */
export function foldInvoice(
  claim: InvoiceClaimFields,
  events: readonly FoldableEvent[],
): FoldResult<InvoiceFoldView> {
  const claimCheck = validateClaimStructure(claim);
  if (!claimCheck.ok) return claimCheck;

  if (events.length === 0) {
    return err("LEDGER_MALFORMED", "the ledger is empty: an invoice's first event is ISSUE (seq 1)");
  }
  const sorted = [...events].sort((a, b2) => a.seq - b2.seq); // pure: copy + sort

  const first = sorted[0];
  if (first.type !== "ISSUE" || first.seq !== 1) {
    return err("LEDGER_MALFORMED", `seq 1 must be the ISSUE event (got seq ${first.seq} ${first.type})`);
  }
  if (first.claimHash !== claim.claimHash) {
    return err("INVOICE_CLAIM_HASH_MISMATCH", "ISSUE event binds a different claimHash than the issued claim");
  }
  if (first.actor.toLowerCase() !== claim.issuer.toLowerCase() || first.role !== "ISSUER") {
    return err("INVOICE_PARTY_MISMATCH", "ISSUE must be signed by the issuer (role ISSUER)");
  }
  if (!Number.isInteger(first.recordedAt) || first.recordedAt <= 0) {
    return err("LEDGER_MALFORMED", "ISSUE recordedAt must be a positive unix-seconds integer");
  }

  let view: InvoiceFoldView = {
    ...initialView(claim),
    status: "ISSUED",
    seq: 1,
    lastRecordedAt: first.recordedAt,
  };

  for (let i = 1; i < sorted.length; i++) {
    const res = applyEvent(claim, view, sorted[i]);
    if (!res.ok) return res;
    view = res.value;
  }
  return ok(view);
}

/* ------------------------------------------------- the Receivable (read) */

/**
 * The Receivable view (spec shape) — computed at READ time; nothing here is
 * stored except the event list it derives from. `nowSeconds` is explicit
 * (purity: the caller owns the clock).
 *
 * FOLD PRECEDENCE — LOCKED BEFORE CODE (R-3): payments reduce PRINCIPAL ONLY;
 * credit notes reduce PRINCIPAL ONLY; the late fee is a NON-COMPOUNDING
 * read-time accrual on outstanding − disputed:
 *   lateFeeAccrued = floor(undisputedOutstanding × lateFeeBpsPerDay ×
 *                          wholeDaysPastDue / 10000)
 * where wholeDaysPastDue counts whole 86400-second days from
 * dueAt + gracePeriodSeconds. FEES NEVER CONSUME PAYMENTS in Phase 1 — the
 * late fee never increases outstanding and never reduces a payment.
 */
export interface ReceivableView {
  invoiceId: string;
  claimHash: string;
  issuer: string;
  debtor: string;
  currency: string;
  settleChainId: number;
  faceAmount: string;
  status: InvoiceStatus;
  outstanding: string;
  paidToDate: string;
  creditedToDate: string;
  openDisputedAmount: string;
  overdue: boolean;
  lateFeeAccrued: string;
  surplus: string;
  dueAt: number;
  gracePeriodSeconds: number;
  lateFeeBpsPerDay: number;
}

export function lateFeeAccrued(
  claim: InvoiceClaimFields,
  outstanding: bigint,
  openDisputed: bigint,
  nowSeconds: number,
  status?: InvoiceStatus,
  defaultedAt?: number | null,
): bigint {
  // Fee-on-terminal law (round-13): a WITHDRAWN (VOIDED) or REFUSED
  // (REJECTED) claim accrues NO late fee — the claim is no longer live;
  // SETTLED has a zero base anyway; DEFAULTED FREEZES at the DEFAULT event's
  // recordedAt (round-13 G-3 — terminals are absorbing, the fee clock stops
  // with the status; the freeze point is ledger-recorded provenance, so any
  // two readers compute the same fee; the BASE stays the live undisputed
  // remainder — a post-DEFAULT payment shrinks the fee but never grows the
  // clock). Disclosed: DEFAULT is an assertion, not proof — the issuer's
  // declaration closes their own fee clock; post-default accrual policy is
  // Phase-2 attestation territory.
  if (status === "REJECTED" || status === "VOIDED") return 0n;
  const effectiveNow = status === "DEFAULTED" && defaultedAt != null ? Math.min(nowSeconds, defaultedAt) : nowSeconds;
  const accrualStart = claim.dueAt + claim.gracePeriodSeconds;
  if (effectiveNow <= accrualStart || claim.lateFeeBpsPerDay <= 0) return 0n;
  const wholeDays = Math.floor((effectiveNow - accrualStart) / 86400);
  if (wholeDays <= 0) return 0n;
  const undisputed = outstanding - openDisputed > 0n ? outstanding - openDisputed : 0n;
  // NON-COMPOUNDING: pure read-time product, floored — never a balance.
  return (undisputed * BigInt(claim.lateFeeBpsPerDay) * BigInt(wholeDays)) / 10000n;
}

export function computeReceivable(
  claim: InvoiceClaimFields,
  events: readonly FoldableEvent[],
  nowSeconds: number,
): FoldResult<ReceivableView> {
  const folded = foldInvoice(claim, events);
  if (!folded.ok) return folded;
  const v = folded.value;
  const outstanding = b(v.outstanding);
  const openDisputed = b(v.openDisputedAmount);
  const accrualStart = claim.dueAt + claim.gracePeriodSeconds;
  return ok({
    invoiceId: v.invoiceId,
    claimHash: v.claimHash,
    issuer: v.issuer,
    debtor: v.debtor,
    currency: v.currency,
    settleChainId: v.settleChainId,
    faceAmount: v.faceAmount,
    status: v.status,
    outstanding: v.outstanding,
    paidToDate: v.paidToDate,
    creditedToDate: v.creditedToDate,
    openDisputedAmount: v.openDisputedAmount,
    // now > dueAt + grace AND outstanding > 0 AND status not terminal
    overdue: nowSeconds > accrualStart && outstanding > 0n && !isTerminal(v.status),
    lateFeeAccrued: canonical(lateFeeAccrued(claim, outstanding, openDisputed, nowSeconds, v.status, v.defaultedAt)),
    surplus: v.surplus,
    dueAt: claim.dueAt,
    gracePeriodSeconds: claim.gracePeriodSeconds,
    lateFeeBpsPerDay: claim.lateFeeBpsPerDay,
  });
}

/* --------------------------------------------- transition metadata (tests) */

/**
 * Kind x state enablement for the property tests and the append-gate dry run.
 * PAYMENT is enabled in every state (recorded even on terminals — absorbing);
 * RESOLVE is enabled wherever an OPEN dispute exists (any state, including
 * SETTLED — it zeroes the flag and never changes status); DEFAULT additionally
 * requires outstanding > 0 AND recordedAt >= dueAt + grace; VOID additionally
 * requires paidToDate == 0 (round-13 G-2 — applyEvent enforces it, so the
 * matrix lists VOID only where the guard can pass; from PARTIALLY_PAID it
 * never can). The property test drives the REAL fold through every
 * (state, kind) pair and proves the matrix below agrees with the
 * implementation.
 */
export const ENABLED_KINDS: Record<InvoiceStatus, readonly InvoiceEventType[]> = {
  ISSUED: ["ACK", "REJECT", "DISPUTE", "CREDIT_NOTE", "PAYMENT", "VOID", "DEFAULT", "RESOLVE"],
  ACKNOWLEDGED: ["DISPUTE", "CREDIT_NOTE", "PAYMENT", "VOID", "DEFAULT", "RESOLVE"],
  PARTIALLY_PAID: ["DISPUTE", "CREDIT_NOTE", "PAYMENT", "DEFAULT", "RESOLVE"],
  SETTLED: ["PAYMENT", "RESOLVE"],
  REJECTED: ["PAYMENT", "RESOLVE"],
  VOIDED: ["PAYMENT", "RESOLVE"],
  DEFAULTED: ["PAYMENT", "RESOLVE"],
};
