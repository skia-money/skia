import { NextRequest, NextResponse } from "next/server";
import { errorResponse, getBearerAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError } from "@/lib/server/invoice-ledger";
import { disputeInvoiceRest } from "@/lib/server/invoice-rest";

export const dynamic = "force-dynamic";

/**
 * POST /v1/invoices/{invoiceId}/dispute — DISPUTE (spec operationId
 * disputeInvoice). The DEBTOR countersigns the claim digest (one-pattern
 * rule). disputedAmount (<= outstanding — the fold refuses 409 otherwise;
 * partial disputes allowed) and reason (<= 512 chars, free text — NOT a
 * negotiation transcript; that protocol is Phase 2) are ledger-recorded —
 * the same disclosed Phase-1 ledger-trust boundary as the ack decision word.
 * The dispute is a flag on the remainder, NOT a payment blocker: payments
 * still settle against the undisputed remainder and the late fee accrues on
 * outstanding - disputed (R-3). ONE open dispute at a time — a new DISPUTE
 * SUPERSEDES (replace, never sum). Closure is DERIVED, never posted: a
 * CREDIT_NOTE covering the disputed amount (or full settlement) appends a
 * RESOLVE event.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string }> }
) {
  const { invoiceId } = await ctx.params;
  const bearer = getBearerAddress(req);
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`v1-invoice-dispute:${bearer.toLowerCase()}`, 60, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Dispute rate limit exceeded.", {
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
    const result = await disputeInvoiceRest({ invoiceId, bearer, body, nowSeconds });
    return NextResponse.json({
      eventId: result.eventId,
      seq: result.seq,
      eventType: "DISPUTE",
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
