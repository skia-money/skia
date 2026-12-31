import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, authenticateRequest, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError, canonicalRequestHash } from "@/lib/server/invoice-ledger";
import { createPaymentIntent, listPaymentAttempts, SupportedTemplate } from "@/lib/server/payment-intent";

export const dynamic = "force-dynamic";

const intentSchema = z.object({
  templateId: z.enum(["swap-direct", "swap-convert", "swap-sponsored"]),
  paymentCurrency: z.string().min(1).max(32).optional(),
  // round-13 amount law (B-4): optional PARTIAL target — invoice-currency
  // atomic units (the service enforces > 0 and <= outstanding at intent
  // creation with 400 INVOICE_AMOUNT_INVALID).
  amount: z.string().regex(/^(0|[1-9][0-9]*)$/).optional(),
  attemptSeq: z.number().int().positive().optional(),
});

/**
 * POST /api/invoices/{invoiceId}/payments — CREATE A PAYMENT INTENT
 * (spec operationId createPaymentIntent; 10-minute Order template; idempotent
 * nonce allocation). Bearer = the DEBTOR (403 INVOICE_PARTY_MISMATCH otherwise).
 * Idempotency-Key header (the commit/reveal convention): same key + same
 * payload replays the SAME attempt (200); same key + different payload = 409
 * INVOICE_IDEMPOTENCY_CONFLICT; no key -> the derived (invoiceId, attemptSeq)
 * key. Fresh nonce per attempt (R-2). swap-sponsored = 501 PHASE_GATED.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string }> }
) {
  const { invoiceId } = await ctx.params;
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`intent:${bearer.toLowerCase()}`, 120, 60_000);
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
  const parsed = intentSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "PaymentIntentRequest requires templateId (swap-direct | swap-convert | swap-sponsored).", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }

  const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;
  const requestHash = canonicalRequestHash({
    invoiceId,
    templateId: parsed.data.templateId,
    paymentCurrency: parsed.data.paymentCurrency ?? null,
    amount: parsed.data.amount ?? null,
    attemptSeq: parsed.data.attemptSeq ?? null,
  });

  try {
    const result = await createPaymentIntent({
      invoiceId,
      bearer,
      templateId: parsed.data.templateId as SupportedTemplate,
      paymentCurrency: parsed.data.paymentCurrency ?? null,
      amount: parsed.data.amount ?? null,
      idempotencyKey,
      attemptSeq: parsed.data.attemptSeq ?? null,
      requestHash,
      nowSeconds: Math.floor(Date.now() / 1000),
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}

/**
 * GET /api/invoices/{invoiceId}/payments — the attempt list WITH THE MAPPING
 * (invoiceId <-> attempt <-> nonce <-> txHash <-> chainId). The 10-minute
 * liveness sweep runs first: non-terminal attempts past their window flip
 * EXPIRED before the read (terminal rows are permanent — the sweep never
 * touches RECEIPTED/FAILED).
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string }> }
) {
  const { invoiceId } = await ctx.params;
  const nowSeconds = Math.floor(Date.now() / 1000);
  try {
    const { attempts, sweep } = await listPaymentAttempts(invoiceId, nowSeconds);
    return NextResponse.json({ attempts, sweep, nowSeconds });
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
