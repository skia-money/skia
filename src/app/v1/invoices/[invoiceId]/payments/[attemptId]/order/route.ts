import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, getBearerAddress, sameAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError, loadReceivable } from "@/lib/server/invoice-ledger";
import { bindSignedOrder } from "@/lib/server/payment-intent";

export const dynamic = "force-dynamic";

const orderSchema = z.object({
  nonce: z.string().min(1),
  expiry: z.string().min(1),
  signerWallet: z.string().min(1),
  signerToken: z.string().min(1),
  signerAmount: z.string().min(1),
  protocolFee: z.string().min(1),
  senderWallet: z.string().min(1),
  senderToken: z.string().min(1),
  senderAmount: z.string().min(1),
  signature: z.string().min(1),
  signatureType: z.number().int(),
});

/**
 * POST /v1/invoices/{invoiceId}/payments/{attemptId}/order — BIND the signed
 * Order to the attempt (INTENT_CREATED -> ORDER_SIGNED). THE CONTRACT MOUNT
 * of ORDER_SIGNED (round-13, B-2: the attempt state machine is drivable from
 * the DECLARED surface — this path is the 8th /v1 invoice path; the app lane
 * POST /api/invoices/{invoiceId}/payments/{attemptId}/order is the SAME
 * handler, one law, two mounts). THE SIGNATURE IS THE PAYMENT'S SIGNATURE:
 * the order must be debtor-signed over the exact template fields (template
 * law verified in bindSignedOrder — nonce, legs, fee, expiry = mint + 600,
 * amount within the CURRENT outstanding — the stale-template guard). The
 * debtor's agent brings its own signature; the custodial DEMO signing path
 * is /api/.../sign (TESTNET only, SIGNING_REQUIRES_CUSTODIAL_WALLET).
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string; attemptId: string }> }
) {
  const { invoiceId, attemptId } = await ctx.params;
  const bearer = getBearerAddress(req);
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`v1-bind:${bearer.toLowerCase()}`, 120, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Bind rate limit exceeded.", {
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
  const parsed = orderSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "Bind requires the full signed Order (11 fields).", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }

  try {
    // Defense in depth on top of the cryptographic gate: the authenticated
    // agent must be the debtor (the signature check below is the real gate).
    const receivable = await loadReceivable(invoiceId, Math.floor(Date.now() / 1000));
    if (!sameAddress(bearer, receivable.debtor)) {
      return errorResponse(403, "INVOICE_PARTY_MISMATCH", "only the invoice DEBTOR (or its agent) binds payment Orders.");
    }
    const result = await bindSignedOrder({
      invoiceId,
      attemptId,
      order: parsed.data,
      nowSeconds: Math.floor(Date.now() / 1000),
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
