import {
  PaymentIntentRequestTemplateId,
  paymentIntentRequestTemplateId,
} from '../../types/PaymentIntentRequestTemplateId';

export interface PaymentIntentRequest {
  invoiceId: string;
  /** Response-REPLAY aid, NOT the correctness mechanism (R4-5): once-only settlement is a SERVER invariant (transactional claim-before-execute, SV-2 — LANDED 2026-11-18). Scope = one logical reveal (one commitId); TTL = the commitment's lifetime; same key with a DIFFERENT body or caller → 400 IDEMPOTENCY_REUSED (SV-3, LANDED 2026-11-18). Still send it on every attempt: with it, a retried reveal gets the stored response; without it, a retried reveal after a lost response relies on ALREADY_REVEALED (400) as the recovery answer. */
  'Idempotency-Key'?: string;
  /** swap-sponsored is 501 in Phase 1 (RESERVED Phase 2 — the public-bundler receipt gate). */
  templateId: PaymentIntentRequestTemplateId;
  /** swap-convert only — the currency the debtor actually pays; the DESK quotes the conversion (maxHops: 1 — R-6, an ops item, not a protocol change). */
  paymentCurrency?: string;
  /** Optional PARTIAL payment target (round-13 (D), B-4): invoice-currency atomic units (canonical integer string), > 0 and <= outstanding AT INTENT CREATION — else 400 INVOICE_AMOUNT_INVALID. Default (absent): the FULL outstanding at intent creation. The attempt PINS this target (PaymentAttempt.intentAmount, immutable for the attempt's life): replays return the same template (R-1). The race is disclosed — outstanding can shrink between intent and receipt (the bind's stale-template guard refuses an order whose signer leg exceeds the CURRENT outstanding); two concurrent full-outstanding attempts can both receipt -> surplus (out-of-band, disclosed). */
  amount?: string;
  /** Optional client-pinned sequence — part of the derived idempotency key (invoiceId, attemptSeq) when no Idempotency-Key header is sent. */
  attemptSeq?: number;
}

export namespace PaymentIntentRequest {
  export type TemplateId = PaymentIntentRequestTemplateId;
  export const TemplateId = PaymentIntentRequestTemplateId;
}
