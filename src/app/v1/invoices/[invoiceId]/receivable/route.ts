import { NextRequest, NextResponse } from "next/server";
import { errorResponse, getBearerAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError } from "@/lib/server/invoice-ledger";
import { getInvoiceReceivableRest } from "@/lib/server/invoice-rest";

export const dynamic = "force-dynamic";

/**
 * GET /v1/invoices/{invoiceId}/receivable — SINGLE RECEIVABLE VIEW (spec
 * operationId getInvoiceReceivable). The fold view of ONE invoice — STATUS
 * IS NEVER STORED, it is a PURE FOLD over the append-only event list
 * (property-tested: no unreachable states; overdue/partial always
 * derivable). Money arithmetic is INTEGER atomic-unit math; the late fee is
 * the NON-COMPOUNDING read-time accrual on outstanding - disputed (the
 * locked formula). Bearer must be the issuer or the debtor (403
 * INVOICE_PARTY_MISMATCH). The events list is included — the audit trail is
 * first-class.
 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string }> }
) {
  const { invoiceId } = await ctx.params;
  const bearer = getBearerAddress(req);
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`v1-invoice-view:${bearer.toLowerCase()}`, 240, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Read rate limit exceeded.", {
      retryable: true,
      headers: { "Retry-After": String(rl.retryAfter) },
    });
  }

  try {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const { receivable } = await getInvoiceReceivableRest({ invoiceId, bearer, nowSeconds });
    return NextResponse.json(receivable);
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
