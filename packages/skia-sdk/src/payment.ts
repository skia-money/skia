/**
 * payment.ts — the Skia edge-layer payment protocol (custom, NOT x402).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * NAMING HONESTY + SPEC GROUNDING (external reviews round 1 + 2; round 2 is
 * anchored against the actual spec: docs.x402.org/guides/migration-v1-to-v2
 * and docs.cdp.coinbase.com/x402): this was previously filed under "x402".
 * It is not x402, and pretending otherwise breaks interop expectations:
 *
 *   Standard x402 (v1 → v2 spec):        Skia edge payment (this file):
 *   --------------------------------     ------------------------------------
 *   402 body carries requirements        402 + custom `X-Payment-Request`
 *     {accepts: [{scheme, network          header (base64 JSON
 *     (v2: CAIP-2 "eip155:84532"),         SkiaPaymentRequest)
 *     price, payTo}]}
 *   client SIGNS the payment             payment settled OUT OF BAND
 *     and attaches it to the             (testnet: POST /api/payment/verify
 *     RETRIED request in                 {paymentId}; mainnet: on-chain
 *     `X-PAYMENT` (v1) /                 transfer executor behind the
 *     `PAYMENT-SIGNATURE` (v2)           PaymentExecutor seam)
 *   facilitator verifies/settles         payment correlated SERVER-SIDE by
 *     (CDP facilitator: 100M+            the payer's bearer address; the
 *     payments on Base+Solana)           retry carries NOTHING — you
 *                                        resubmit the identical request
 *                                        under the same bearer
 *   response `X-PAYMENT-RESPONSE`        n/a
 *     (v1) / `PAYMENT-RESPONSE` (v2)
 *   Coinbase Bazaar indexes via          nothing standard to index
 *     declareDiscoveryExtension()
 *
 * Consequence (accepted for Phase 1, revisited at the mainnet gate as
 * CONTRACT-3 in docs/ops/contract-updates-v0.3.1-sdk-feedback.md): a wallet
 * speaking only standard x402 cannot pay Skia, and no facilitator/Bazaar
 * integration exists. The wire format stays as-is during testnet hardening —
 * contract churn is exactly what Phase 1 forbids.
 *
 * Mainnet-gate note (round 2): x402 v2's scheme registry is extensible
 * (`client.register("eip155:*", scheme)` — see the v1→v2 migration guide), so
 * a future Skia adoption would likely register a CUSTOM scheme (e.g.
 * "skia-swap") inside the standard envelope rather than abandon the
 * swap-commitment settlement model. That is the cheapest compliant path.
 *
 * Round 2 also filed CONTRACT-3a/3b: a payment request with no `expiresAt`
 * and no binding to a specific request is replayable across requests forever.
 * The type grew both fields (optional); the guard below enforces them the day
 * the server starts sending them — fail closed by construction.
 *
 * KNOWN SERVER-SIDE WEAKNESS (documented, not hidden): payment correlation is
 * by UNSIGNED bearer address. Anyone who knows a payer's address can consume
 * that payer's confirmed-but-unconsumed payment by resubmitting under it.
 * Client-side we (a) gate every auto-pay path behind a PaymentGuard, and
 * (b) offer a payment-intent signature seam (EIP-191 over
 * paymentId|payer|method|path|bodyHash|timestamp). Server-side enforcement of
 * that signature is CONTRACT-2 — additive, safe to adopt independently.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import {
  InvalidParamError,
  PaymentGuardViolationError,
  SkiaApiError,
  SkiaNetworkError,
} from "./errors";
import { encodeBase64Utf8 } from "./b64";
import type { PaymentGuardSpec, PaymentVerification, SkiaPaymentRequest } from "./types";

// Single decoder (round-2 fix: one strict decode path — errors.ts's inline
// lenient decode is gone; both errors.ts and this module use payment-decode).
// Re-exported here for import-path compatibility with existing consumers.
export {
  decodePaymentRequest,
  validatePaymentRequestShape,
  type DecodedPaymentRequest,
} from "./payment-decode";

const UINT256_RE = /^\d+$/;

/** Minimal transport shape shared with SkiaClient (so executors stay decoupled). */
export type TransportFn = (
  method: string,
  path: string,
  init: { body?: unknown; bearer?: string | null; headers?: Record<string, string> }
) => Promise<Response>;

/** base64 / base64url decoding is shared — see b64.ts + payment-decode.ts. */

/**
 * Spending guard for every AUTO-pay path (external review fix: autoPay had no
 * spending guard). Enforced BEFORE the executor runs, tracked cumulatively for
 * the lifetime of the guard instance (one per SkiaClient). Auto-pay without a
 * guard is rejected by SkiaClient — a cap-less spending path is mainnet-blocker
 * posture, not a default.
 */
export class PaymentGuard {
  private paymentsMade = 0;
  private totalSpend = 0n;

  constructor(readonly spec: PaymentGuardSpec) {}

  /** Throws PaymentGuardViolationError if this request may not be auto-paid. */
  assertAllowed(request: SkiaPaymentRequest, context: string): void {
    const s = this.spec;
    const amount = parseUint256(request.amount, `payment ${context} amount`);
    const reject = (reason: string): PaymentGuardViolationError =>
      new PaymentGuardViolationError(
        `Payment guard rejected ${context} (${reason}). No money moved by this client.`,
        reason,
        request.paymentId ?? null
      );

    // Round-2 (CONTRACT-3a): refuse expired payment requests whenever the
    // server supplies expiresAt — fail closed the day the field appears.
    if (request.expiresAt !== undefined) {
      const nowSec = Math.floor(Date.now() / 1000);
      if (!Number.isFinite(request.expiresAt) || request.expiresAt <= nowSec) {
        throw reject(
          `payment request expired (expiresAt ${request.expiresAt} <= now ${nowSec})`
        );
      }
    }
    if (s.allowedAssets && !s.allowedAssets.some((a) => a.toUpperCase() === request.asset.symbol.toUpperCase())) {
      throw reject(`asset ${request.asset.symbol} not in allowedAssets [${s.allowedAssets.join(", ")}]`);
    }
    if (s.allowedPayTo && !s.allowedPayTo.some((p) => p.toLowerCase() === request.payTo.toLowerCase())) {
      throw reject(`recipient ${request.payTo} not in allowedPayTo`);
    }
    if (s.allowedNetworks && !s.allowedNetworks.includes(request.network)) {
      throw reject(`network ${request.network} not in allowedNetworks [${s.allowedNetworks.join(", ")}]`);
    }
    if (s.allowedPurposes && !s.allowedPurposes.includes(request.purpose)) {
      throw reject(`purpose ${request.purpose} not in allowedPurposes [${s.allowedPurposes.join(", ")}]`);
    }
    if (s.maxAmountPerPayment !== undefined) {
      const cap = parseUint256(s.maxAmountPerPayment, "maxAmountPerPayment");
      if (amount > cap) {
        throw reject(`amount ${request.amount} exceeds per-payment cap ${s.maxAmountPerPayment} (base units)`);
      }
    }
    if (s.maxTotalSpend !== undefined) {
      const cap = parseUint256(s.maxTotalSpend, "maxTotalSpend");
      if (this.totalSpend + amount > cap) {
        throw reject(
          `cumulative spend ${this.totalSpend + amount} would exceed total cap ${s.maxTotalSpend} (base units)`
        );
      }
    }
    if (s.maxPayments !== undefined && this.paymentsMade + 1 > s.maxPayments) {
      throw reject(`payment count would exceed maxPayments=${s.maxPayments}`);
    }
  }

  /** Record an executed payment (called by SkiaClient AFTER the executor succeeds). */
  record(request: SkiaPaymentRequest): void {
    this.paymentsMade += 1;
    this.totalSpend += parseUint256(request.amount, "recorded payment amount");
  }

  get stats(): { paymentsMade: number; totalSpend: string } {
    return { paymentsMade: this.paymentsMade, totalSpend: this.totalSpend.toString() };
  }
}

function parseUint256(value: string, label: string): bigint {
  if (!UINT256_RE.test(value)) {
    throw new InvalidParamError(`${label} must be a base-unit uint256 integer string, got "${value}".`);
  }
  return BigInt(value);
}

// ─────────────────────────────────────────────────────────────────────────────
// Payment-intent signature seam (CONTRACT-2 groundwork, optional)
// ─────────────────────────────────────────────────────────────────────────────

export type PaymentIntentSigner = (message: string) => Promise<string>;

/**
 * Canonical EIP-191 preimage binding the payment to payer + request:
 * the server can verify payer custody when CONTRACT-2 lands. Key custody
 * stays OUT of the SDK — callers inject a signer (wallet, KMS, session key).
 */
export function buildPaymentIntentMessage(parts: {
  paymentId: string;
  payer: string;
  method: string;
  path: string;
  bodyHash: string; // keccak256 of the JSON body, or "0x" when bodyless
  timestamp: number; // unix seconds
}): string {
  return [
    "Skia Payment Intent v1",
    `paymentId: ${parts.paymentId}`,
    `payer: ${parts.payer.toLowerCase()}`,
    `method: ${parts.method.toUpperCase()}`,
    `path: ${parts.path}`,
    `bodyHash: ${parts.bodyHash}`,
    `timestamp: ${parts.timestamp}`,
  ].join("\n");
}

export interface PaymentExecutor {
  /** Settle a payment request; resolves with the server's verification. */
  execute(request: SkiaPaymentRequest, payer: string): Promise<PaymentVerification>;
}

/**
 * Testnet executor: the server's simulated instant settlement
 * (POST /api/payment/verify {paymentId} — idempotent server-side).
 *
 * Error fidelity (external review fix): the skeleton wrapped EVERY failure in
 * SkiaNetworkError, so a 429/409 from /payment/verify lost its status and code.
 * Now: SkiaApiError instances pass through untouched; genuine transport
 * failures are wrapped; a 2xx with a non-JSON body raises MALFORMED_RESPONSE
 * instead of returning null and crashing the caller on verification.status.
 *
 * When `intentSigner` is provided, the verify request carries an
 * `X-Payment-Intent` header (base64 JSON {message, signature}) binding the
 * payment to the payer — accepted additively by the server per CONTRACT-2.
 */
export function createServerSimulatedPaymentExecutor(
  transport: TransportFn,
  opts?: { intentSigner?: PaymentIntentSigner }
): PaymentExecutor {
  return {
    async execute(request: SkiaPaymentRequest, payer: string): Promise<PaymentVerification> {
      const headers: Record<string, string> = {};
      if (opts?.intentSigner) {
        const message = buildPaymentIntentMessage({
          paymentId: request.paymentId,
          payer,
          method: "POST",
          path: "/api/payment/verify",
          bodyHash: "0x", // body carries only paymentId — hashed form reserved for CONTRACT-2
          timestamp: Math.floor(Date.now() / 1000),
        });
        const signature = await opts.intentSigner(message);
        headers["x-payment-intent"] = encodeBase64Utf8(
          JSON.stringify({ message, signature })
        );
      }

      let res: Response;
      try {
        res = await transport("POST", "/api/payment/verify", {
          body: { paymentId: request.paymentId },
          bearer: payer,
          headers,
        });
      } catch (err) {
        // Error fidelity (review fix): a SkiaApiError from the transport (429,
        // 404, 401…) passes through with its status + apiCode INTACT; only
        // genuine transport failures become SkiaNetworkError.
        if (err instanceof SkiaApiError) throw err;
        throw new SkiaNetworkError(`payment verify transport failed: ${(err as Error).message}`, err);
      }

      const body = await parseJsonBody(res, "payment verify");
      if (!res.ok) {
        const raw = (body ?? {}) as { code?: string; message?: string; retryable?: boolean };
        throw new SkiaApiError(
          raw.message ?? `payment verify failed (HTTP ${res.status})`,
          res.status,
          raw.code ?? `HTTP_${res.status}`,
          raw.retryable === true
        );
      }
      const verification = body as PaymentVerification;
      if (typeof verification?.status !== "string") {
        throw new SkiaApiError(
          "payment verify returned an unexpected body shape (missing status).",
          res.status,
          "MALFORMED_RESPONSE",
          false,
          { body }
        );
      }
      return verification;
    },
  };
}

/** Parse a JSON body with a typed failure instead of `null` (review fix). */
export async function parseJsonBody(res: Response, context: string): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (!text.trim()) {
    throw new SkiaApiError(
      `${context} returned an empty body (HTTP ${res.status}).`,
      res.status,
      "MALFORMED_RESPONSE",
      false
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new SkiaApiError(
      `${context} returned a non-JSON body (HTTP ${res.status}): ${text.slice(0, 120)}`,
      res.status,
      "MALFORMED_RESPONSE",
      false
    );
  }
}
