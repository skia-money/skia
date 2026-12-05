import * as core from '../../core';
import {
  PaymentAttempt,
  paymentAttempt,
  paymentAttemptRequest,
  paymentAttemptResponse,
} from './PaymentAttempt';
import {
  OrderTemplate,
  orderTemplate,
  orderTemplateRequest,
  orderTemplateResponse,
} from './OrderTemplate';
import {
  PaymentIntentResponseSettleVia,
  paymentIntentResponseSettleVia,
} from './PaymentIntentResponseSettleVia';

export interface PaymentIntentResponse {
  /** ONE attempt = one payment try; an invoice maps to a LIST of attempts (mapping 1->N — R-1). IDEMPOTENCY CONTRACT (the Gemini condition, adopted): idempotencyKey = the client-supplied Idempotency-Key or the derived (invoiceId, attemptSeq) pair; a retried intent with the SAME key returns the SAME attempt — a network retry never burns a second nonce or double-counts an in-flight payment; the same key with a DIFFERENT payload is 409 INVOICE_IDEMPOTENCY_CONFLICT. NONCE DISCIPLINE (R-2): a fresh nonce per attempt, NEVER reused — even when the previous attempt expired unburned (the bitmap only burns on success); auditability over cleverness: the nonce column is a complete payment history with no exceptions to explain. chainId is recorded FROM DAY ONE alongside nonce/txHash (Gemini watchout 1) so Phase 2's cross-chain settlement needs no schema surgery. SCOPE + TERMINAL-RETRY RULE (Gemini sharp check 2): the key namespace is scoped PER INVOICE — uniqueness is (invoiceId, idempotencyKey); a key on a terminal attempt (RECEIPTED/FAILED/EXPIRED) replays the SAME terminal record and NEVER re-executes; a new attempt mints a NEW key (or takes the derived (invoiceId, attemptSeq) key by omitting the header), which allocates the next attemptSeq and a fresh nonce (R-2). Attempt rows are permanent: replay-by-key never expires; the only TTL is the 10-minute Order liveness clock inside the attempt. The attempt also records paymentCurrency (null for swap-direct) so the Phase-1 production study measures multi-currency settlement usage (the USDG-face / USD₮0-settlement lane) from day one — feeds the R-6 conversion-book inventory decision. */
  attempt: PaymentAttempt;
  /** The UNSIGNED SwapERC20 Order skeleton for ONE payment attempt — the same field set as UnsignedIntent MINUS makerSignature/signatureType (signing is the debtor's agent's job; the signed order binds via the bind endpoint POST /v1/invoices/{invoiceId}/payments/{attemptId}/order — round-13 (B)). THE RECEIPTED LEG CONSTRUCTION — PINNED round-13 (D), B-4: SwapERC20 requires sender.amount > 0 (INVALID_AMOUNT refuted the zero-value sender leg — receipted by the step-3 E2E and the F1 battery), so the template carries TARGET + 1 atomic unit with a 1-atomic-unit round-trip dust leg: debtor-cost = target + fee, creditor-net = target, dust returns to the debtor (the service self-heals the creditor's dust allowance — settlement.ts). TARGET = the attempt's pinned intentAmount or the outstanding at intent creation (never above outstanding at intent creation). The F1 battery receipts the leg bytes against the deployed contract. */
  orderTemplate: OrderTemplate;
  /** Unix seconds — the 10-minute settlement-liveness clock (EXPIRED past it; the nonce is still never reused, R-2). */
  expiresAt: number;
  /** Phase 1: the EXISTING /api/commit -> /api/reveal lanes only (byte-identical). Direct 4337 sponsorship (swap-sponsored) is Phase 2 behind the public-bundler receipt gate. */
  settleVia: PaymentIntentResponseSettleVia;
}

export namespace PaymentIntentResponse {
  export type SettleVia = PaymentIntentResponseSettleVia;
  export const SettleVia = PaymentIntentResponseSettleVia;
}

/**
 * Cast schema for the PaymentIntentResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const paymentIntentResponse = core.cast.identity<PaymentIntentResponse>();

/**
 * Cast schema for mapping API responses to the PaymentIntentResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const paymentIntentResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['attempt', 'orderTemplate', 'expiresAt', 'settleVia']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      attempt:
        raw['attempt'] == null ? raw['attempt'] : paymentAttemptResponse.parse(raw['attempt']),
      orderTemplate:
        raw['orderTemplate'] == null
          ? raw['orderTemplate']
          : orderTemplateResponse.parse(raw['orderTemplate']),
      expiresAt: raw['expiresAt'],
      settleVia: raw['settleVia'],
    };
  },
  ['attempt', 'orderTemplate', 'expiresAt', 'settleVia'],
);

/**
 * Cast schema for mapping the PaymentIntentResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const paymentIntentResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      attempt:
        raw['attempt'] == null ? raw['attempt'] : paymentAttemptRequest.parse(raw['attempt']),
      orderTemplate:
        raw['orderTemplate'] == null
          ? raw['orderTemplate']
          : orderTemplateRequest.parse(raw['orderTemplate']),
      expiresAt: raw['expiresAt'],
      settleVia: raw['settleVia'],
    };
  },
  ['attempt', 'orderTemplate', 'expiresAt', 'settleVia'],
);
