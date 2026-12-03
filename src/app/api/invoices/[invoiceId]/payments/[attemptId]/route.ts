import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/server/auth";
import { LedgerError } from "@/lib/server/invoice-ledger";
import { getPaymentAttempt } from "@/lib/server/payment-intent";

export const dynamic = "force-dynamic";

/**
 * GET /api/invoices/{invoiceId}/payments/{attemptId} — ONE attempt with the
 * full mapping (invoiceId <-> attempt <-> nonce <-> txHash <-> chainId),
 * receipt refs, and the failure reason when terminal-FAILED. The 10-minute
 * liveness sweep runs before the read.
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string; attemptId: string }> }
) {
  const { invoiceId, attemptId } = await ctx.params;
  const nowSeconds = Math.floor(Date.now() / 1000);
  try {
    const attempt = await getPaymentAttempt(attemptId, nowSeconds);
    if (attempt.invoiceId !== invoiceId) {
      return errorResponse(404, "INVOICE_NOT_FOUND", `attempt ${attemptId} does not belong to invoice ${invoiceId}.`);
    }
    return NextResponse.json({ attempt, nowSeconds });
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
