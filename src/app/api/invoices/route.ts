import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { errorResponse, authenticateRequest, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError, issueInvoice, loadReceivable } from "@/lib/server/invoice-ledger";
import {
  invoiceClaimDigest,
  verifyInvoiceClaimSignature,
} from "@/lib/server/invoice-claim";
import { activeChainFacts } from "@/lib/server/payment-intent";
import { enforceIssuanceGate } from "@/lib/server/issuance-gate";
import { validateClaimStructure } from "@/lib/server/invoice-fold";
import type { InvoiceClaimFields } from "@/lib/server/invoice-fold";

export const dynamic = "force-dynamic";

/**
 * GET /api/invoices — the desk's receivable book (read path; reads never gate).
 * Every invoice's view is the PURE FOLD recomputed at read time — status is
 * NEVER stored (work order step 2 law, unchanged by step 3).
 */
export async function GET() {
  const rows = await db.invoice.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  const nowSeconds = Math.floor(Date.now() / 1000);
  const receivables: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    try {
      const view = await loadReceivable(row.id, nowSeconds);
      receivables.push({ ...view, eventCount: view.events.length, events: undefined });
    } catch (err) {
      receivables.push({
        invoiceId: row.id,
        error: err instanceof Error ? err.message : "fold failed",
      });
    }
  }
  const chain = activeChainFacts();
  return NextResponse.json({
    receivables,
    count: receivables.length,
    nowSeconds,
    activeChain: { label: chain.chainId, chainIdNumeric: chain.chainIdNumeric, swapErc20: chain.swapErc20 },
  });
}

const claimSchema = z.object({
  invoiceId: z.string().min(1).max(64),
  issuer: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  debtor: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  amount: z.string().regex(/^(0|[1-9][0-9]*)$/),
  currency: z.string().min(1).max(32),
  settleChainId: z.number().int().positive(),
  issuedAt: z.number().int().positive(),
  dueAt: z.number().int().positive(),
  gracePeriodSeconds: z.number().int().min(0),
  lateFeeBpsPerDay: z.number().int().min(0).max(10000),
  feeBearer: z.enum(["debtor", "issuer"]),
  memo: z.string().max(256),
  externalRef: z.string().max(128).optional(),
});

const issueSchema = z.object({
  claim: claimSchema,
  issuerSignature: z.string().regex(/^0x[a-fA-F0-9]{130}$/),
  // R-4 (step 5): the counterparties' jurisdiction codes, ISSUER-DECLARED at
  // ISSUE (ISO-3166 alpha-2; validated by the gate's normalizer).
  counterpartyJurisdictions: z.array(z.string()).max(64).optional(),
});

/**
 * POST /api/invoices — ISSUE an invoice (issuer-signed InvoiceClaim, EIP-712
 * D-INV-1). The signature MUST recover to claim.issuer over the canonical
 * digest (verified HERE — the ledger records the recovered actor; signature
 * verification is the append boundary's gate). claimHash = the canonical
 * digest; every countersignature and CreditNotice references it. THE R-4
 * ISSUANCE GATE (work-order step 5, LIVE) runs before the append: the
 * registry-encoded jurisdictionRestrictions on the claim's currency are
 * consumed by the application-layer gate — overlap with the declared
 * counterpartyJurisdictions (or an absent declaration on a restricted
 * currency) refuses 422 INVOICE_JURISDICTION_RESTRICTED; absent metadata /
 * transport failure allow + "no-attestation"; provenance past the governance
 * cadence allows + "stale". ONE law with /v1 — the same gate module.
 */
export async function POST(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`invoice-issue:${bearer.toLowerCase()}`, 60, 60_000);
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
  const parsed = issueSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "IssueInvoiceRequest requires {claim, issuerSignature}.", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }

  const chain = activeChainFacts();
  const claim: InvoiceClaimFields = {
    ...parsed.data.claim,
    externalRef: parsed.data.claim.externalRef ?? "",
    claimHash: "", // placeholder — replaced by the canonical digest below
  };

  // The digest is computed on the ACTIVE rail (D-INV-1: chainId = settleChainId,
  // verifyingContract = the pinned SwapERC20) — a foreign-chain claim fails the
  // ACTIVE-CHAIN rule inside issueInvoice and never reaches the ledger.
  const claimHash = invoiceClaimDigest(claim, chain.swapErc20);
  const structure = validateClaimStructure({ ...claim, claimHash });
  if (!structure.ok) {
    return errorResponse(400, structure.error.code, structure.error.detail);
  }

  const recovered = await verifyInvoiceClaimSignature({
    claim: { ...claim, claimHash },
    signature: parsed.data.issuerSignature,
    verifyingContract: chain.swapErc20,
  });
  if (!recovered || recovered.toLowerCase() !== claim.issuer.toLowerCase()) {
    return errorResponse(400, "INVOICE_SIGNATURE_INVALID", "the issuerSignature does not recover to claim.issuer over the canonical InvoiceClaim digest (D-INV-1).");
  }

  try {
    const nowSeconds = Math.floor(Date.now() / 1000);
    // ACTIVE-CHAIN pre-check (the ledger re-checks in the transaction): the
    // R-4 gate consumes the ACTIVE chain's registry rows — a foreign-chain
    // claim answers INVOICE_CHAIN_NOT_ACTIVE, never a wrong-chain 422.
    if (claim.settleChainId !== chain.chainIdNumeric) {
      return errorResponse(400, "INVOICE_CHAIN_NOT_ACTIVE", `claim settleChainId ${claim.settleChainId} is not the active settlement chain (${chain.chainIdNumeric}); no per-request cross-chain routing exists in Phase 1`);
    }
    // THE R-4 ISSUANCE GATE (step 5 — LIVE): consume the encoded data, refuse
    // on overlap / absent declaration, allow LOUD on the locked fallbacks.
    const gate = enforceIssuanceGate({
      chainId: chain.chainId,
      symbol: claim.currency,
      counterpartyJurisdictions: parsed.data.counterpartyJurisdictions ?? null,
      nowSeconds,
    });
    const result = await issueInvoice({
      claim: { ...claim, claimHash },
      issuerSignature: parsed.data.issuerSignature,
      activeChainId: chain.chainIdNumeric,
      recordedAt: nowSeconds,
    });
    const receivable = await loadReceivable(result.invoiceId, nowSeconds);
    return NextResponse.json(
      {
        invoiceId: result.invoiceId,
        claimHash: result.claimHash,
        created: result.created,
        restrictionCheck: gate.restrictionCheck,
        _gate: gate.gateNote,
        settleVia: "commit-reveal",
        receivable,
      },
      { status: result.created ? 201 : 200 },
    );
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
