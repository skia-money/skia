import { NextRequest, NextResponse } from "next/server";
import { errorResponse, getBearerAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError } from "@/lib/server/invoice-ledger";
import { acknowledgeInvoiceRest } from "@/lib/server/invoice-rest";

export const dynamic = "force-dynamic";

/**
 * POST /v1/invoices/{invoiceId}/ack — ACKNOWLEDGE|REJECT (spec operationId
 * acknowledgeInvoice — ONE endpoint; the decision word is ledger-recorded,
 * the disclosed Phase-1 ledger-trust boundary). The DEBTOR countersigns the
 * SAME claim digest (confirmed vote #1: NO second EIP-712 type); the
 * countersignature MUST recover to claim.debtor (400 INVOICE_SIGNATURE_INVALID)
 * and the bearer must be the debtor (403 INVOICE_PARTY_MISMATCH). decision
 * "acknowledge" moves the fold to ACKNOWLEDGED — the credit moment: an
 * acknowledged invoice IS a receivable. "reject" records the terminal
 * REJECTED state (authenticated, so the issuer sees a reputation signal
 * instead of silence).
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string }> }
) {
  const { invoiceId } = await ctx.params;
  const bearer = getBearerAddress(req);
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`v1-invoice-ack:${bearer.toLowerCase()}`, 120, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Ack rate limit exceeded.", {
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

  try {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const result = await acknowledgeInvoiceRest({ invoiceId, bearer, body, nowSeconds });
    return NextResponse.json({
      eventId: result.eventId,
      seq: result.seq,
      eventType: result.eventType,
      decision: result.eventType === "ACK" ? "acknowledge" : "reject",
      status: result.status,
      receivable: result.receivable,
    });
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
