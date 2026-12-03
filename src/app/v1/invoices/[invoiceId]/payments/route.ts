import { NextRequest, NextResponse } from "next/server";
import { errorResponse, getBearerAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError } from "@/lib/server/invoice-ledger";
import { createPaymentIntentRest } from "@/lib/server/invoice-rest";

export const dynamic = "force-dynamic";

/**
 * POST /v1/invoices/{invoiceId}/payments — CREATE A PAYMENT INTENT (spec
 * operationId createPaymentIntent). ONE PaymentAttempt (mapping 1->N, R-1)
 * + an UNSIGNED 10-minute Order template: the debtor's agent signs it and
 * settles through the EXISTING /api/commit -> /api/reveal lanes (bearer =
 * debtor; the reveal's Swap event completes the attempt and the ledger binds
 * invoiceId <-> attempt <-> nonce <-> txHash <-> chainId). IDEMPOTENCY (R-1):
 * Idempotency-Key header — same key + same payload replays the SAME attempt
 * (a network retry never burns a second nonce); same key + different payload
 * = 409 INVOICE_IDEMPOTENCY_CONFLICT; no key -> the derived (invoiceId,
 * attemptSeq) key. NONCE DISCIPLINE (R-2): a fresh nonce per attempt, never
 * reused. TERMINAL-RETRY RULE: a key on a FAILED/EXPIRED attempt replays the
 * SAME terminal record and NEVER re-executes (a key never resurrects) — the
 * next attempt mints a NEW key with the next attemptSeq and a fresh nonce.
 * swap-sponsored = 501 PHASE_GATED (RESERVED Phase 2).
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string }> }
) {
  const { invoiceId } = await ctx.params;
  const bearer = getBearerAddress(req);
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`v1-intent:${bearer.toLowerCase()}`, 120, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Payment-intent rate limit exceeded.", {
      retryable: true,
      headers: { "Retry-After": String(rl.retryAfter) },
    });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;

  try {
    const result = await createPaymentIntentRest({ invoiceId, bearer, body, idempotencyKey });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
