import * as core from '../../core';
import { PaymentAttemptStatus, paymentAttemptStatus } from './PaymentAttemptStatus';
import { PaymentAttemptTemplateId, paymentAttemptTemplateId } from './PaymentAttemptTemplateId';

/**
 * ONE attempt = one payment try; an invoice maps to a LIST of attempts (mapping 1->N — R-1). IDEMPOTENCY CONTRACT (the Gemini condition, adopted): idempotencyKey = the client-supplied Idempotency-Key or the derived (invoiceId, attemptSeq) pair; a retried intent with the SAME key returns the SAME attempt — a network retry never burns a second nonce or double-counts an in-flight payment; the same key with a DIFFERENT payload is 409 INVOICE_IDEMPOTENCY_CONFLICT. NONCE DISCIPLINE (R-2): a fresh nonce per attempt, NEVER reused — even when the previous attempt expired unburned (the bitmap only burns on success); auditability over cleverness: the nonce column is a complete payment history with no exceptions to explain. chainId is recorded FROM DAY ONE alongside nonce/txHash (Gemini watchout 1) so Phase 2's cross-chain settlement needs no schema surgery. SCOPE + TERMINAL-RETRY RULE (Gemini sharp check 2): the key namespace is scoped PER INVOICE — uniqueness is (invoiceId, idempotencyKey); a key on a terminal attempt (RECEIPTED/FAILED/EXPIRED) replays the SAME terminal record and NEVER re-executes; a new attempt mints a NEW key (or takes the derived (invoiceId, attemptSeq) key by omitting the header), which allocates the next attemptSeq and a fresh nonce (R-2). Attempt rows are permanent: replay-by-key never expires; the only TTL is the 10-minute Order liveness clock inside the attempt. The attempt also records paymentCurrency (null for swap-direct) so the Phase-1 production study measures multi-currency settlement usage (the USDG-face / USD₮0-settlement lane) from day one — feeds the R-6 conversion-book inventory decision.
 */
export interface PaymentAttempt {
  /** Ledger-minted unique attempt id. */
  attemptId: string;
  invoiceId: string;
  /** Monotonic per invoice, server-assigned (part of the derived idempotency key). */
  attemptSeq: number;
  /** Client key or derived (invoiceId, attemptSeq). */
  idempotencyKey: string;
  /** Attempt state machine (R-1): INTENT_CREATED (template issued; the 10-minute settlement-liveness clock starts) -> ORDER_SIGNED (the signed Order is bound to the attempt via the BIND endpoint POST /v1/invoices/{invoiceId}/payments/{attemptId}/order — round-13 (B): the signature IS the payment's signature) -> SUBMITTED (commit accepted on the existing lanes) -> RECEIPTED (the Swap event is seen — the settlement receipt) | FAILED (revert or invalid — recorded, nothing corrupted) | EXPIRED (the 10-minute window passed unburned). FAILED/EXPIRED are terminal for the ATTEMPT, not the invoice — the 1->N mapping simply creates the next attempt. */
  status: PaymentAttemptStatus;
  /** swap-sponsored is RESERVED Phase 2 (public-bundler receipt gate) — 501 in Phase 1. */
  templateId: PaymentAttemptTemplateId;
  /** swap-convert only — the currency the debtor actually pays (null for swap-direct). The day-one multi-currency settlement-usage metric reads this column (Kimi/R-6 — the USDG-face / USD₮0-settlement lane is measured from the first receipted attempt). */
  paymentCurrency?: string;
  /** The attempt's PINNED invoice-currency target (round-13 (D), B-4): set when the client sent `amount` at intent creation (<= outstanding at that moment); null = derived (the template tracks the current outstanding — the disclosed pre-round-13 behavior). Immutable for the attempt's life: replays return the same template (R-1). */
  intentAmount?: string;
  /** Fresh per attempt, NEVER reused (R-2). */
  nonce: string;
  /** Numeric settle chain — recorded FROM DAY ONE (Gemini watchout 1). */
  chainId: number;
  /** Present from SUBMITTED; the settlement receipt pointer. */
  txHash?: string;
  /** The signed Order's digest — binds attempt <-> commit on the existing lanes. */
  orderDigest?: string;
  /** Receipt pointers (txHash / blockNumber / Swap-event fields incl. protocolFeeAmount — the event alone reconstructs the settlement proof AND the debtor's cost trail). */
  receiptRefs?: string[];
  createdAt: number;
  updatedAt?: number;
}

export namespace PaymentAttempt {
  export type TemplateId = PaymentAttemptTemplateId;
  export const TemplateId = PaymentAttemptTemplateId;
}

/**
 * Cast schema for the PaymentAttempt model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const paymentAttempt = core.cast.identity<PaymentAttempt>();

/**
 * Cast schema for mapping API responses to the PaymentAttempt application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const paymentAttemptResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'attemptId',
      'invoiceId',
      'attemptSeq',
      'idempotencyKey',
      'status',
      'templateId',
      'paymentCurrency',
      'intentAmount',
      'nonce',
      'chainId',
      'txHash',
      'orderDigest',
      'receiptRefs',
      'createdAt',
      'updatedAt',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      attemptId: raw['attemptId'],
      invoiceId: raw['invoiceId'],
      attemptSeq: raw['attemptSeq'],
      idempotencyKey: raw['idempotencyKey'],
      status: raw['status'],
      templateId: raw['templateId'],
      paymentCurrency: raw['paymentCurrency'],
      intentAmount: raw['intentAmount'],
      nonce: raw['nonce'],
      chainId: raw['chainId'],
      txHash: raw['txHash'],
      orderDigest: raw['orderDigest'],
      receiptRefs: raw['receiptRefs'],
      createdAt: raw['createdAt'],
      updatedAt: raw['updatedAt'],
    };
  },
  [
    'attemptId',
    'invoiceId',
    'attemptSeq',
    'idempotencyKey',
    'status',
    'templateId',
    'nonce',
    'chainId',
    'createdAt',
  ],
);

/**
 * Cast schema for mapping the PaymentAttempt application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const paymentAttemptRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      attemptId: raw['attemptId'],
      invoiceId: raw['invoiceId'],
      attemptSeq: raw['attemptSeq'],
      idempotencyKey: raw['idempotencyKey'],
      status: raw['status'],
      templateId: raw['templateId'],
      paymentCurrency: raw['paymentCurrency'],
      intentAmount: raw['intentAmount'],
      nonce: raw['nonce'],
      chainId: raw['chainId'],
      txHash: raw['txHash'],
      orderDigest: raw['orderDigest'],
      receiptRefs: raw['receiptRefs'],
      createdAt: raw['createdAt'],
      updatedAt: raw['updatedAt'],
    };
  },
  [
    'attemptId',
    'invoiceId',
    'attemptSeq',
    'idempotencyKey',
    'status',
    'templateId',
    'nonce',
    'chainId',
    'createdAt',
  ],
);
