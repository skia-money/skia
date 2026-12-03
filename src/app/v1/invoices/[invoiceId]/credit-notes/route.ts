import { NextRequest, NextResponse } from "next/server";
import { errorResponse, getBearerAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError } from "@/lib/server/invoice-ledger";
import { issueCreditNoteRest } from "@/lib/server/invoice-rest";

export const dynamic = "force-dynamic";

/**
 * POST /v1/invoices/{invoiceId}/credit-notes — CREDIT NOTE (spec operationId
 * issueCreditNote). The ISSUER signs the EIP-712 CreditNotice — the ONLY
 * second EIP-712 type on this surface (confirmed vote #2) — in the SAME
 * D-INV-1 domain as the referenced claim; the signature MUST recover to the
 * referenced claim's issuer (403 INVOICE_PARTY_MISMATCH; malformed -> 400
 * INVOICE_SIGNATURE_INVALID). FOLD PRECEDENCE (R-3, locked before code): a
 * credit note reduces PRINCIPAL ONLY — credited exactly once; the dispute
 * closure it triggers is a FLAG transition (the fold appends a DERIVED
 * RESOLVE event, sourceEventId = the closing CREDIT_NOTE), never a second
 * deduction. RESOLVE is NEVER client-posted. Guards: creditId unique per
 * invoice, amount > 0 and <= outstanding at fold time (409). Bilateral only
 * — no arbitrator role in Phase 1.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string }> }
) {
  const { invoiceId } = await ctx.params;
  const bearer = getBearerAddress(req);
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`v1-invoice-credit:${bearer.toLowerCase()}`, 60, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Credit-note rate limit exceeded.", {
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
    const result = await issueCreditNoteRest({ invoiceId, bearer, body, nowSeconds });
    return NextResponse.json({
      eventId: result.eventId,
      seq: result.seq,
      eventType: "CREDIT_NOTE",
      ...(result.derivedResolveEventId ? { derivedResolveEventId: result.derivedResolveEventId } : {}),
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
