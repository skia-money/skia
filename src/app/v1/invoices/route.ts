import { NextRequest, NextResponse } from "next/server";
import { errorResponse, getBearerAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError } from "@/lib/server/invoice-ledger";
import { issueInvoiceRest } from "@/lib/server/invoice-rest";

export const dynamic = "force-dynamic";

/**
 * POST /v1/invoices — ISSUE (spec operationId issueInvoice, v0.4.7 forward
 * contract served). The ISSUER submits its own signed InvoiceClaim (EIP-712,
 * D-INV-1: name "Skia InvoiceClaim", version "1", chainId = settleChainId,
 * verifyingContract = the pinned SwapERC20); the signature MUST recover to
 * claim.issuer; the ACTIVE-CHAIN rule refuses foreign settleChainId (400
 * INVOICE_CHAIN_NOT_ACTIVE); same-claim replay is idempotent by claimHash
 * (200), a different claim on the same invoiceId is 409 INVOICE_ID_EXISTS.
 * THE R-4 ISSUANCE GATE (work-order step 5 — LIVE) runs before the append:
 * the registry-encoded jurisdictionRestrictions on the claim's currency are
 * consumed by the application-layer gate — overlap with the issuer-declared
 * counterpartyJurisdictions (or an absent declaration on a restricted
 * currency) refuses 422 INVOICE_JURISDICTION_RESTRICTED (the last reserved
 * error row, now LIVE); absent metadata / transport failure allow +
 * "no-attestation"; provenance past the governance cadence allows + "stale".
 * The flag is in the response, never a silent misfire; the registry stays
 * declarative (ENCODES, does NOT ENFORCE).
 */
export async function POST(req: NextRequest) {
  const bearer = getBearerAddress(req);
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`v1-invoice-issue:${bearer.toLowerCase()}`, 60, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Issue rate limit exceeded.", {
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
    const result = await issueInvoiceRest({ bearer, body, nowSeconds });
    return NextResponse.json(
      {
        invoiceId: result.invoiceId,
        claimHash: result.claimHash,
        restrictionCheck: result.restrictionCheck,
        _gate: result.gateNote,
        status: result.receivable.status,
        settleVia: "commit-reveal",
        receivable: result.receivable,
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
