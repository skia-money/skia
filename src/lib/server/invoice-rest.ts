/**
 * src/lib/server/invoice-rest.ts — THE REST+MCP SERVICE LAYER (work order
 * step 4, operator go-ahead 2026-11-30: "step 4 — REST+MCP (the 7 endpoints +
 * 5 tools over this substrate)").
 *
 * Spec law: docs/mvp-spec-v0.4.7.yaml — the SEVEN /v1 paths, LOCKED BEFORE
 * CODE (the Gemini condition, held a fourth time):
 *   POST /v1/invoices                          issueInvoice
 *   POST /v1/invoices/{invoiceId}/ack          acknowledgeInvoice (ack|reject)
 *   POST /v1/invoices/{invoiceId}/dispute      disputeInvoice
 *   POST /v1/invoices/{invoiceId}/credit-notes issueCreditNote
 *   POST /v1/invoices/{invoiceId}/payments     createPaymentIntent
 *   GET  /v1/invoices/{invoiceId}/receivable   getInvoiceReceivable
 *   GET  /v1/receivables                       listReceivables
 *
 * THE ONE-IMPLEMENTATION RULE: the /v1 routes AND the five MCP tools
 * (`issue_invoice`, `acknowledge_invoice`, `pay_invoice`, `dispute_invoice`,
 * `get_receivable` — the names locked in docs/release-notes-v0.4.7.md §6.4)
 * call THIS module. The /api/invoices working surface (step 3) shares the
 * issue + intent cores, so there is ONE law and no drift between surfaces.
 * The MCP surface never forks settlement logic — its tools proxy the live
 * /v1 endpoints with bearer forwarding, the same discipline the quote-plane
 * tools established (all state changes go through the live HTTP endpoints).
 *
 * LAWS PINNED HERE (each with its spec citation):
 *  - ROLE LAW (confirmed vote #1): bearer must BE the acting party — issuer
 *    for ISSUE/CREDIT_NOTE, debtor for ACK/REJECT/DISPUTE/payments (403
 *    INVOICE_PARTY_MISMATCH otherwise). The countersignature MUST recover to
 *    the acting party over the claim digest (400 INVOICE_SIGNATURE_INVALID).
 *  - CLAIM-HASH BINDING: every event binds to the issued claim's claimHash —
 *    the digest is recomputed from the stored claim and mismatch is 409
 *    INVOICE_CLAIM_HASH_MISMATCH (integrity, not client behavior).
 *  - CREDIT NOTICE (confirmed vote #2): the ONLY second EIP-712 type; the
 *    CreditNotice signature MUST recover to the referenced claim's issuer
 *    (403 INVOICE_PARTY_MISMATCH per the credit-notes description); the
 *    notice's claimHash MUST equal the invoice's claimHash.
 *  - LEDGER-TRUST BOUNDARY (disclosed): the decision word (acknowledge/reject),
 *    disputedAmount and reason are ledger-recorded, NOT covered by the
 *    countersignature — the signature proves the party saw and signed the
 *    claim (Phase 2 binds decisions into signed structs).
 *  - FOLD-AS-GATE: every append re-validates through the pure fold inside the
 *    ledger transaction; the service layer adds only auth + crypto.
 *  - ISSUANCE GATE (R-4, step 5 — LIVE): the registry-encoded
 *    jurisdictionRestrictions are consumed by the application-layer gate
 *    (src/lib/server/issuance-gate.ts) — overlap with the issuer-declared
 *    counterpartyJurisdictions refuses 422 INVOICE_JURISDICTION_RESTRICTED;
 *    absent metadata / transport failure allow + "no-attestation"; provenance
 *    past the governance cadence allows + "stale"; a restricted currency with
 *    NO declaration refuses (an absent declaration is NOT a clear). The
 *    registry stays declarative (ENCODES, does NOT ENFORCE).
 *  - READS: GET receivable requires the bearer to be issuer or debtor (403);
 *    GET /v1/receivables lists the bearer's two-sided book with
 *    lexicographic cursor pagination (the ledger is append-only, so the
 *    cursor is stable) and fold-side filters (status/currency/settleChainId).
 */
import { db } from "@/lib/db";
import { z } from "zod";
import { LedgerError, appendInvoiceEvent, canonicalRequestHash, issueInvoice, loadReceivable } from "@/lib/server/invoice-ledger";
import { isAtomicUint, type InvoiceStatus, type ReceivableView } from "@/lib/server/invoice-fold";
import {
  invoiceClaimDigest,
  recoverCreditNoticeSigner,
  recoverInvoiceClaimSigner,
  verifyInvoiceClaimSignature,
} from "@/lib/server/invoice-claim";
import { createPaymentIntent, activeChainFacts, SupportedTemplate } from "@/lib/server/payment-intent";
import { enforceIssuanceGate, type RestrictionCheck } from "@/lib/server/issuance-gate";

/* ------------------------------------------------------------------ issue */

const claimSchema = z.object({
  invoiceId: z.string().min(1).max(64),
  issuer: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  debtor: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  amount: z.string().regex(/^(0|[1-9][0-9]*)$/),
  currency: z.string().min(1).max(32),
  settleChainId: z.number().int().positive(),
  issuedAt: z.number().int().positive(),
  dueAt: z.number().int().positive(),
  gracePeriodSeconds: z.number().int().min(0),
  lateFeeBpsPerDay: z.number().int().min(0).max(10000),
  feeBearer: z.enum(["debtor", "issuer"]),
  memo: z.string().max(256),
  externalRef: z.string().max(128).optional(),
});

const issueSchema = z.object({
  claim: claimSchema,
  issuerSignature: z.string().regex(/^0x[a-fA-F0-9]{130}$/),
  // R-4 (step 5): the counterparties' jurisdiction codes, ISSUER-DECLARED at
  // ISSUE (ISO-3166 alpha-2; validated by the gate's normalizer). Absent =
  // no declaration — which on a RESTRICTED currency is itself a refusal.
  counterpartyJurisdictions: z.array(z.string()).max(64).optional(),
});

export interface RestIssueResult {
  invoiceId: string;
  claimHash: string;
  created: boolean;
  restrictionCheck: RestrictionCheck;
  gateNote: string;
  receivable: ReceivableView;
}

/**
 * ISSUE (spec operationId issueInvoice). The bearer MUST be claim.issuer (the
 * issuer submits its own claim — 403 otherwise); the signature MUST recover
 * to claim.issuer over the canonical D-INV-1 digest; the ACTIVE-CHAIN rule
 * runs inside issueInvoice (pre-checked here so the R-4 gate never consumes
 * the wrong chain's encoded data — same code, same message). THE R-4 GATE
 * (step 5, LIVE): the registry-encoded jurisdictionRestrictions on the
 * claim's currency are consumed HERE — overlap with the declared counterparty
 * codes refuses 422 INVOICE_JURISDICTION_RESTRICTED; absent metadata /
 * transport failure allow + "no-attestation"; provenance past the governance
 * cadence allows + "stale"; a restricted currency with NO declaration
 * refuses (an absent declaration is NOT a clear). The gate is
 * application-layer policy — the registry stays declarative.
 */
export async function issueInvoiceRest(args: {
  bearer: string;
  body: unknown;
  nowSeconds: number;
}): Promise<RestIssueResult> {
  const parsed = issueSchema.safeParse(args.body);
  if (!parsed.success) {
    throw new LedgerError(
      "INVALID_PARAM",
      400,
      `IssueInvoiceRequest requires {claim, issuerSignature} (+ optional counterpartyJurisdictions): ${parsed.error.issues.map((i) => i.message).join("; ")}`,
    );
  }
  const chain = activeChainFacts();
  const claimInput = parsed.data.claim;
  if (args.bearer.toLowerCase() !== claimInput.issuer.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_PARTY_MISMATCH",
      403,
      "the authenticated bearer must be the invoice ISSUER — only the creditor submits its own signed claim (role-bound signatures, confirmed vote #1)",
    );
  }

  const claim = {
    ...claimInput,
    externalRef: claimInput.externalRef ?? "",
    claimHash: "", // replaced by the canonical digest below
  };
  const claimHash = invoiceClaimDigest(claim, chain.swapErc20);
  const claimWithHash = { ...claim, claimHash };

  const recovered = await verifyInvoiceClaimSignature({
    claim: claimWithHash,
    signature: parsed.data.issuerSignature,
    verifyingContract: chain.swapErc20,
  });
  if (!recovered || recovered.toLowerCase() !== claim.issuer.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_SIGNATURE_INVALID",
      400,
      "the issuerSignature does not recover to claim.issuer over the canonical InvoiceClaim digest (D-INV-1)",
    );
  }

  // ACTIVE-CHAIN pre-check (the ledger re-checks inside the transaction): the
  // gate consumes the ACTIVE chain's registry rows — a foreign-chain claim
  // must answer INVOICE_CHAIN_NOT_ACTIVE, never a wrong-chain 422.
  if (claim.settleChainId !== chain.chainIdNumeric) {
    throw new LedgerError(
      "INVOICE_CHAIN_NOT_ACTIVE",
      400,
      `claim settleChainId ${claim.settleChainId} is not the active settlement chain (${chain.chainIdNumeric}); no per-request cross-chain routing exists in Phase 1`,
    );
  }

  // THE R-4 ISSUANCE GATE (step 5 — the last reserved row is LIVE): consume
  // the registry-encoded data, refuse on overlap / absent declaration, allow
  // LOUD on the locked fallbacks.
  const gate = enforceIssuanceGate({
    chainId: chain.chainId,
    symbol: claim.currency,
    counterpartyJurisdictions: parsed.data.counterpartyJurisdictions ?? null,
    nowSeconds: args.nowSeconds,
  });

  await issueInvoice({
    claim: claimWithHash,
    issuerSignature: parsed.data.issuerSignature,
    activeChainId: chain.chainIdNumeric,
    recordedAt: args.nowSeconds,
  });
  const receivable = await loadReceivable(claim.invoiceId, args.nowSeconds);

  return {
    invoiceId: claim.invoiceId,
    claimHash,
    created: true,
    restrictionCheck: gate.restrictionCheck,
    gateNote: gate.gateNote,
    receivable,
  };
}

/* ---------------------------------------------------------- ack / dispute */

const ackSchema = z.object({
  decision: z.enum(["acknowledge", "reject"]),
  debtorSignature: z.string().regex(/^0x[a-fA-F0-9]{130}$/),
});

export interface RestAckResult {
  receivable: ReceivableView;
  eventId: string;
  seq: number;
  eventType: "ACK" | "REJECT";
  status: InvoiceStatus;
}

/**
 * ACK|REJECT (spec operationId acknowledgeInvoice — ONE endpoint, the debtor
 * countersignature decides nothing beyond presence: the decision WORD is
 * ledger-recorded — the disclosed Phase-1 ledger-trust boundary). Bearer and
 * countersignature MUST both be the debtor; the countersignature is over the
 * SAME claim digest (no second EIP-712 type).
 */
export async function acknowledgeInvoiceRest(args: {
  invoiceId: string;
  bearer: string;
  body: unknown;
  nowSeconds: number;
}): Promise<RestAckResult> {
  const parsed = ackSchema.safeParse(args.body);
  if (!parsed.success) {
    throw new LedgerError(
      "INVALID_PARAM",
      400,
      `AckInvoiceRequest requires {decision: acknowledge | reject, debtorSignature}: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
    );
  }
  const chain = activeChainFacts();
  const receivable = await loadReceivable(args.invoiceId, args.nowSeconds); // 404 when unknown
  if (args.bearer.toLowerCase() !== receivable.debtor.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_PARTY_MISMATCH",
      403,
      "the authenticated bearer must be the invoice DEBTOR — ack/reject is the debtor's countersignature act",
    );
  }

  const { claimHash, claimFields } = await claimIntegrity(args.invoiceId, chain.swapErc20);
  const signer = await recoverInvoiceClaimSigner({
    claim: claimFields,
    signature: parsed.data.debtorSignature,
    verifyingContract: chain.swapErc20,
  });
  if (!signer || signer.toLowerCase() !== receivable.debtor.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_SIGNATURE_INVALID",
      400,
      "the debtorSignature does not recover to claim.debtor over the issued claim digest (D-INV-1 countersignature, same digest — no second EIP-712 type)",
    );
  }

  const eventType = parsed.data.decision === "acknowledge" ? "ACK" : "REJECT";
  const appended = await appendInvoiceEvent({
    invoiceId: args.invoiceId,
    type: eventType,
    actor: receivable.debtor,
    role: "DEBTOR",
    claimHash,
    signature: parsed.data.debtorSignature,
    recordedAt: args.nowSeconds,
  });
  const after = await loadReceivable(args.invoiceId, args.nowSeconds);
  return { receivable: after, eventId: appended.eventId, seq: appended.seq, eventType, status: appended.status };
}

const disputeSchema = z.object({
  disputedAmount: z.string().refine(isAtomicUint, "disputedAmount must be a uint256 atomic-units decimal string"),
  reason: z.string().max(512).optional(),
  debtorSignature: z.string().regex(/^0x[a-fA-F0-9]{130}$/),
});

export interface RestDisputeResult {
  receivable: ReceivableView;
  eventId: string;
  seq: number;
  status: InvoiceStatus;
}

/**
 * DISPUTE (spec operationId disputeInvoice). Partial disputes allowed; the
 * fold enforces disputedAmount <= outstanding (409) and SUPERSEDE-never-sums.
 * disputedAmount/reason are ledger-recorded — the same disclosed boundary.
 */
export async function disputeInvoiceRest(args: {
  invoiceId: string;
  bearer: string;
  body: unknown;
  nowSeconds: number;
}): Promise<RestDisputeResult> {
  const parsed = disputeSchema.safeParse(args.body);
  if (!parsed.success) {
    throw new LedgerError(
      "INVALID_PARAM",
      400,
      `DisputeInvoiceRequest requires {disputedAmount, debtorSignature} (+ optional reason <= 512 chars): ${parsed.error.issues.map((i) => i.message).join("; ")}`,
    );
  }
  if (BigInt(parsed.data.disputedAmount) <= 0n) {
    throw new LedgerError("INVOICE_AMOUNT_INVALID", 400, "disputedAmount must be a positive integer in atomic units (zero is the absence of a dispute).");
  }
  const chain = activeChainFacts();
  const receivable = await loadReceivable(args.invoiceId, args.nowSeconds);
  if (args.bearer.toLowerCase() !== receivable.debtor.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_PARTY_MISMATCH",
      403,
      "the authenticated bearer must be the invoice DEBTOR — dispute is the debtor's countersignature act",
    );
  }

  const { claimHash, claimFields } = await claimIntegrity(args.invoiceId, chain.swapErc20);
  const signer = await recoverInvoiceClaimSigner({
    claim: claimFields,
    signature: parsed.data.debtorSignature,
    verifyingContract: chain.swapErc20,
  });
  if (!signer || signer.toLowerCase() !== receivable.debtor.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_SIGNATURE_INVALID",
      400,
      "the debtorSignature does not recover to claim.debtor over the issued claim digest (D-INV-1 countersignature)",
    );
  }

  const appended = await appendInvoiceEvent({
    invoiceId: args.invoiceId,
    type: "DISPUTE",
    actor: receivable.debtor,
    role: "DEBTOR",
    claimHash,
    signature: parsed.data.debtorSignature,
    payload: { disputedAmount: parsed.data.disputedAmount, reason: parsed.data.reason ?? "" },
    recordedAt: args.nowSeconds,
  });
  const after = await loadReceivable(args.invoiceId, args.nowSeconds);
  return { receivable: after, eventId: appended.eventId, seq: appended.seq, status: appended.status };
}

/* ------------------------------------------------------------ credit note */

const creditNoticeSchema = z.object({
  claimHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  creditId: z.string().min(1).max(64),
  amount: z.string().refine(isAtomicUint, "amount must be a uint256 atomic-units decimal string"),
  issuedAt: z.number().int().positive(),
  memo: z.string().max(256),
});

const creditNoteSchema = z.object({
  creditNotice: creditNoticeSchema,
  issuerSignature: z.string().regex(/^0x[a-fA-F0-9]{130}$/),
});

export interface RestCreditNoteResult {
  receivable: ReceivableView;
  eventId: string;
  seq: number;
  derivedResolveEventId?: string;
  status: InvoiceStatus;
}

/**
 * CREDIT_NOTE (spec operationId issueCreditNote). The issuer signs the
 * EIP-712 CreditNotice — the ONLY second type on this surface (vote #2) — in
 * the SAME D-INV-1 domain; the signature MUST recover to the referenced
 * claim's issuer (403 per the spec description; malformed -> 400). The
 * notice's claimHash MUST equal the invoice's claimHash (409). Fold law
 * (R-3) runs in the ledger: principal-only, credited exactly once, derived
 * RESOLVE on dispute coverage — NEVER client-posted.
 */
export async function issueCreditNoteRest(args: {
  invoiceId: string;
  bearer: string;
  body: unknown;
  nowSeconds: number;
}): Promise<RestCreditNoteResult> {
  const parsed = creditNoteSchema.safeParse(args.body);
  if (!parsed.success) {
    throw new LedgerError(
      "INVALID_PARAM",
      400,
      `CreditNoteRequest requires {creditNotice: {claimHash, creditId, amount, issuedAt, memo}, issuerSignature}: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
    );
  }
  if (BigInt(parsed.data.creditNotice.amount) <= 0n) {
    throw new LedgerError("INVOICE_AMOUNT_INVALID", 400, "creditNotice.amount must be a positive integer in atomic units.");
  }
  const chain = activeChainFacts();
  const receivable = await loadReceivable(args.invoiceId, args.nowSeconds);
  if (args.bearer.toLowerCase() !== receivable.issuer.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_PARTY_MISMATCH",
      403,
      "the authenticated bearer must be the invoice ISSUER — the credit note is the creditor's signed CreditNotice",
    );
  }
  if (parsed.data.creditNotice.claimHash.toLowerCase() !== receivable.claimHash.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_CLAIM_HASH_MISMATCH",
      409,
      "creditNotice.claimHash does not match the referenced invoice's issued claimHash — a CreditNotice binds to ONE claim",
    );
  }

  const domain = { settleChainId: receivable.settleChainId, verifyingContract: chain.swapErc20 };
  const notice = parsed.data.creditNotice;
  const signer = await recoverCreditNoticeSigner({
    notice,
    signature: parsed.data.issuerSignature,
    domain,
  });
  if (!signer) {
    throw new LedgerError(
      "INVOICE_SIGNATURE_INVALID",
      400,
      "the issuerSignature is not a valid 65-byte EIP-712 CreditNotice signature over {claimHash, creditId, amount, issuedAt, memo} (D-INV-1 domain)",
    );
  }
  if (signer.toLowerCase() !== receivable.issuer.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_PARTY_MISMATCH",
      403,
      "the CreditNotice signature recovers to a non-issuer address — the note MUST be signed by the referenced claim's issuer",
    );
  }

  const appended = await appendInvoiceEvent({
    invoiceId: args.invoiceId,
    type: "CREDIT_NOTE",
    actor: receivable.issuer,
    role: "ISSUER",
    claimHash: receivable.claimHash,
    signature: parsed.data.issuerSignature,
    payload: { creditId: notice.creditId, amount: notice.amount },
    recordedAt: args.nowSeconds,
  });
  const after = await loadReceivable(args.invoiceId, args.nowSeconds);
  return {
    receivable: after,
    eventId: appended.eventId,
    seq: appended.seq,
    derivedResolveEventId: appended.derivedResolveEventId,
    status: appended.status,
  };
}

/* -------------------------------------------------------- payment intent */

const intentSchema = z.object({
  templateId: z.enum(["swap-direct", "swap-convert", "swap-sponsored"]),
  paymentCurrency: z.string().min(1).max(32).optional(),
  // round-13 amount law (B-4): optional PARTIAL target — invoice-currency
  // atomic units, canonical integer (the service enforces > 0 and <=
  // outstanding at intent creation with 400 INVOICE_AMOUNT_INVALID).
  amount: z.string().regex(/^(0|[1-9][0-9]*)$/).optional(),
  attemptSeq: z.number().int().positive().optional(),
});

export interface RestIntentInput {
  invoiceId: string;
  bearer: string;
  body: unknown;
  idempotencyKey: string | null;
}

/**
 * PAYMENT INTENT (spec operationId createPaymentIntent). Bearer MUST be the
 * debtor; Idempotency-Key semantics live in the ledger (per-invoice scope,
 * terminal replay never resurrects). The 10-minute Order template and nonce
 * allocation are the step-3 service — this layer adds zero template law.
 */
export async function createPaymentIntentRest(args: RestIntentInput) {
  const parsed = intentSchema.safeParse(args.body);
  if (!parsed.success) {
    throw new LedgerError(
      "INVALID_PARAM",
      400,
      `PaymentIntentRequest requires templateId (swap-direct | swap-convert | swap-sponsored): ${parsed.error.issues.map((i) => i.message).join("; ")}`,
    );
  }
  const requestHash = canonicalRequestHash({
    invoiceId: args.invoiceId,
    templateId: parsed.data.templateId,
    paymentCurrency: parsed.data.paymentCurrency ?? null,
    amount: parsed.data.amount ?? null,
    attemptSeq: parsed.data.attemptSeq ?? null,
  });
  return createPaymentIntent({
    invoiceId: args.invoiceId,
    bearer: args.bearer,
    templateId: parsed.data.templateId as SupportedTemplate,
    paymentCurrency: parsed.data.paymentCurrency ?? null,
    amount: parsed.data.amount ?? null,
    idempotencyKey: args.idempotencyKey,
    attemptSeq: parsed.data.attemptSeq ?? null,
    requestHash,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
}

/* ------------------------------------------------------------- read paths */

/**
 * GET receivable (spec operationId getInvoiceReceivable). Bearer must be the
 * issuer or the debtor (403 INVOICE_PARTY_MISMATCH); the events list is
 * included — the audit trail is first-class.
 */
export async function getInvoiceReceivableRest(args: {
  invoiceId: string;
  bearer: string;
  nowSeconds: number;
}): Promise<{ receivable: ReceivableView }> {
  const receivable = await loadReceivable(args.invoiceId, args.nowSeconds);
  if (args.bearer.toLowerCase() !== receivable.issuer.toLowerCase() && args.bearer.toLowerCase() !== receivable.debtor.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_PARTY_MISMATCH",
      403,
      "the authenticated bearer must be the invoice ISSUER or DEBTOR — receivables are two-party reads",
    );
  }
  return { receivable };
}

export interface ListReceivablesFilters {
  role?: "issuer" | "debtor" | null;
  status?: InvoiceStatus | null;
  currency?: string | null;
  settleChainId?: number | null;
  limit?: number | null; // <= 100, default 50 (spec)
  cursor?: string | null; // the last invoiceId (lexicographic) — stable on append-only
}

export interface ListReceivablesResult {
  receivables: ReceivableView[];
  nextCursor?: string;
  count: number;
  skipped: { invoiceId: string; error: string }[]; // corrupt rows are SKIPPED LOUDLY, never silently dropped
}

/**
 * GET /v1/receivables (spec operationId listReceivables). The bearer's
 * two-sided book (role filter narrows to one side). Cursor = the last
 * invoiceId; the ledger is append-only so a lexicographic cursor is stable.
 * Fold views are recomputed at read time (status never stored).
 */
export async function listReceivablesRest(args: { bearer: string; filters: ListReceivablesFilters; nowSeconds: number }): Promise<ListReceivablesResult> {
  const limit = Math.min(Math.max(args.filters.limit ?? 50, 1), 100);
  const bearer = args.bearer.toLowerCase();

  const where = args.filters.role
    ? args.filters.role === "issuer"
      ? { issuer: args.bearer }
      : { debtor: args.bearer }
    : { OR: [{ issuer: args.bearer }, { debtor: args.bearer }] };

  const rows = await db.invoice.findMany({
    where: { ...where, ...(args.filters.cursor ? { id: { gt: args.filters.cursor } } : {}) },
    orderBy: { id: "asc" }, // lexicographic — stable under append-only
    take: limit + 1, // one extra to detect the next page
    select: { id: true },
  });
  const page = rows.slice(0, limit);
  const receivables: ReceivableView[] = [];
  const skipped: { invoiceId: string; error: string }[] = [];
  for (const row of page) {
    try {
      const view = await loadReceivable(row.id, args.nowSeconds);
      if (args.filters.status && view.status !== args.filters.status) continue;
      if (args.filters.currency && view.currency.toUpperCase() !== args.filters.currency.toUpperCase()) continue;
      if (args.filters.settleChainId != null && view.settleChainId !== args.filters.settleChainId) continue;
      receivables.push(view);
    } catch (err) {
      skipped.push({ invoiceId: row.id, error: err instanceof Error ? err.message : "fold failed" });
    }
  }
  const result: ListReceivablesResult = {
    receivables,
    count: receivables.length,
    ...(skipped.length > 0 ? { skipped } : {}),
  };
  // nextCursor is the LAST ROW id (pre-filter) so pagination always advances —
  // the spec's "cursor = the last invoiceId (lexicographic)".
  if (rows.length > limit) result.nextCursor = page[page.length - 1]?.id;
  return result;
}

/* --------------------------------------------------------------- helpers */

/**
 * CLAIM INTEGRITY: recompute the canonical digest from the STORED claim row
 * (the Receivable fold view does not carry the free-text claim members, so
 * this reads the Invoice row directly) and compare against the stored
 * claimHash. Mismatch is the 409 INVOICE_CLAIM_HASH_MISMATCH the spec pins
 * for countersignature binding — an integrity fault, not client behavior.
 */
async function claimIntegrity(invoiceId: string, verifyingContract: `0x${string}`): Promise<{
  claimHash: string;
  claimFields: Parameters<typeof recoverInvoiceClaimSigner>[0]["claim"];
}> {
  const row = await db.invoice.findUnique({ where: { id: invoiceId } });
  if (!row) throw new LedgerError("INVOICE_NOT_FOUND", 404, `unknown invoiceId ${invoiceId}`);
  const claimFields = {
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
    feeBearer: row.feeBearer as "debtor" | "issuer",
    memo: row.memo,
    externalRef: row.externalRef,
  };
  const digest = invoiceClaimDigest(claimFields, verifyingContract);
  if (digest.toLowerCase() !== row.claimHash.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_CLAIM_HASH_MISMATCH",
      409,
      "the stored claimHash does not match the canonical digest of the stored claim — ledger integrity fault",
    );
  }
  return { claimHash: row.claimHash, claimFields };
}
