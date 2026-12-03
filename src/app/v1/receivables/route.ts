import { NextRequest, NextResponse } from "next/server";
import { errorResponse, getBearerAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError } from "@/lib/server/invoice-ledger";
import { listReceivablesRest } from "@/lib/server/invoice-rest";
import { INVOICE_STATUSES } from "@/lib/server/invoice-fold";

export const dynamic = "force-dynamic";

/**
 * GET /v1/receivables — LIST RECEIVABLES (spec operationId listReceivables).
 * Fold views for every invoice where the bearer is issuer or debtor.
 * Filters: role (issuer|debtor — default: both roles of the caller), status
 * (fold state), currency, settleChainId (numeric). Cursor pagination:
 * limit <= 100 (default 50), cursor = the last invoiceId (lexicographic) —
 * the ledger is append-only so a lexicographic cursor is stable. Same fold
 * discipline as the single view: integer money math, derived status,
 * read-time non-compounding late-fee accrual.
 */
export async function GET(req: NextRequest) {
  const bearer = getBearerAddress(req);
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`v1-receivables:${bearer.toLowerCase()}`, 240, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Read rate limit exceeded.", {
      retryable: true,
      headers: { "Retry-After": String(rl.retryAfter) },
    });
  }

  const sp = req.nextUrl.searchParams;
  const role = sp.get("role");
  const status = sp.get("status");
  const currency = sp.get("currency");
  const settleChainIdRaw = sp.get("settleChainId");
  const limitRaw = sp.get("limit");
  const cursor = sp.get("cursor");

  if (role !== null && role !== "" && role !== "issuer" && role !== "debtor") {
    return errorResponse(400, "INVALID_PARAM", "role must be issuer | debtor (default: both roles of the caller).");
  }
  if (status !== null && status !== "" && !(INVOICE_STATUSES as readonly string[]).includes(status)) {
    return errorResponse(400, "INVALID_PARAM", `status must be one of: ${INVOICE_STATUSES.join(" | ")}.`);
  }
  if (limitRaw !== null && limitRaw !== "" && !/^[0-9]+$/.test(limitRaw)) {
    return errorResponse(400, "INVALID_PARAM", "limit must be a positive integer (max 100).");
  }
  if (settleChainIdRaw !== null && settleChainIdRaw !== "" && !/^[0-9]+$/.test(settleChainIdRaw)) {
    return errorResponse(400, "INVALID_PARAM", "settleChainId must be a numeric EIP-155 id.");
  }

  try {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const result = await listReceivablesRest({
      bearer,
      filters: {
        role: role === "issuer" || role === "debtor" ? role : null,
        status: status ? (status as (typeof INVOICE_STATUSES)[number]) : null,
        currency: currency || null,
        settleChainId: settleChainIdRaw ? Number(settleChainIdRaw) : null,
        limit: limitRaw ? Number(limitRaw) : null,
        cursor: cursor || null,
      },
      nowSeconds,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
