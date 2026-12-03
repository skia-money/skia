import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/server/auth";
import { LedgerError, loadReceivable } from "@/lib/server/invoice-ledger";
import { listPaymentAttempts } from "@/lib/server/payment-intent";

export const dynamic = "force-dynamic";

/**
 * GET /api/invoices/{invoiceId} — the receivable fold view + the payment
 * attempts with their mapping. THE MAPPING IS THE PRODUCT here (step 3):
 * invoiceId <-> attempt <-> nonce <-> txHash <-> chainId, exposed in one read
 * alongside the pure-fold receivable (status never stored; read-time derived).
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string }> }
) {
  const { invoiceId } = await ctx.params;
  const nowSeconds = Math.floor(Date.now() / 1000);
  try {
    const receivable = await loadReceivable(invoiceId, nowSeconds);
    const { attempts, sweep } = await listPaymentAttempts(invoiceId, nowSeconds);
    return NextResponse.json({
      receivable,
      events: receivable.events,
      attempts,
      sweep,
      nowSeconds,
    });
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
