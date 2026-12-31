import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, authenticateRequest, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError, issueInvoice, loadReceivable } from "@/lib/server/invoice-ledger";
import { activeChainFacts, resolveCurrencyToken } from "@/lib/server/payment-intent";
import { enforceIssuanceGate } from "@/lib/server/issuance-gate";
import { invoiceClaimDigest, signInvoiceClaim, verifyInvoiceClaimSignature } from "@/lib/server/invoice-claim";
import { relayerAddress, relayerPrivateKey } from "@/lib/server/order-crypto";
import { toBaseUnits, truncateToDecimals } from "@/lib/server/quote-math";
import { newId } from "@/lib/server/ids";
import type { InvoiceClaimFields } from "@/lib/server/invoice-fold";

export const dynamic = "force-dynamic";

const demoSchema = z.object({
  debtor: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  currency: z.string().min(1).max(32),
  humanAmount: z.string().regex(/^\d+(\.\d{1,8})?$/).optional(),
  amount: z.string().regex(/^(0|[1-9][0-9]*)$/).optional(),
  dueInSeconds: z.number().int().min(60).max(540 * 86400).optional(),
  gracePeriodSeconds: z.number().int().min(0).max(90 * 86400).optional(),
  lateFeeBpsPerDay: z.number().int().min(0).max(10000).optional(),
  memo: z.string().max(256).optional(),
  externalRef: z.string().max(128).optional(),
  // R-4 (step 5): the counterparties' jurisdiction codes, ISSUER-DECLARED at
  // ISSUE (ISO-3166 alpha-2; validated by the gate's normalizer).
  counterpartyJurisdictions: z.array(z.string()).max(64).optional(),
});

/**
 * POST /api/invoices/demo — THE DESK'S DEMO ISSUER (disclosed). The desk (the
 * relayer key) signs a fresh InvoiceClaim (EIP-712, D-INV-1) as ISSUER and the
 * ledger appends ISSUE. The signature is VERIFIED here (recovery to
 * claim.issuer) — the same law the real POST /api/invoices enforces; this
 * route only composes the claim server-side so the console can walk the
 * golden path. settleChainId = the ACTIVE chain (the ACTIVE-CHAIN rule at
 * ISSUE). THE R-4 ISSUANCE GATE (step 5, LIVE) runs before the append — ONE
 * law with /v1 (the same gate module); the response carries the verdict.
 */
export async function POST(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`invoice-demo:${bearer.toLowerCase()}`, 60, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Demo-issue rate limit exceeded.", {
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
  const parsed = demoSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "Demo issue requires {debtor, currency, humanAmount | amount}.", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }
  if (!parsed.data.humanAmount && !parsed.data.amount) {
    return errorResponse(400, "INVALID_PARAM", "provide exactly one of humanAmount (decimal string) or amount (atomic units string).");
  }

  try {
    const chain = activeChainFacts();
    const token = resolveCurrencyToken(chain.chainId, parsed.data.currency);
    // SP-05: explicit round-down through truncateToDecimals — the demo schema
    // caps humanAmount at 8 fraction digits and a token may carry fewer
    // decimals; the recorded truncate semantics are preserved, but the
    // conversion is now an explicit, greppable rounding decision (and the
    // strict parser behind it refuses malformed shapes instead of mangling).
    const amountAtomic = parsed.data.amount
      ? parsed.data.amount
      : toBaseUnits(truncateToDecimals(parsed.data.humanAmount!, token.decimals), token.decimals);
    if (BigInt(amountAtomic) <= 0n) {
      return errorResponse(400, "INVOICE_AMOUNT_INVALID", "face amount must be a positive integer in atomic units.");
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    const claim: InvoiceClaimFields = {
      invoiceId: newId("inv"),
      claimHash: "", // replaced by the canonical digest below
      issuer: relayerAddress(), // the desk IS the creditor on the demo path
      debtor: parsed.data.debtor,
      amount: amountAtomic,
      currency: parsed.data.currency.toUpperCase(),
      settleChainId: chain.chainIdNumeric, // ACTIVE-CHAIN: the claim settles on the operating chain
      issuedAt: nowSeconds,
      dueAt: nowSeconds + (parsed.data.dueInSeconds ?? 30 * 86400),
      gracePeriodSeconds: parsed.data.gracePeriodSeconds ?? 0,
      lateFeeBpsPerDay: parsed.data.lateFeeBpsPerDay ?? 0,
      feeBearer: "debtor",
      memo: parsed.data.memo ?? "desk demo receivable (work-order step 3 golden path)",
      externalRef: parsed.data.externalRef ?? "",
    };
    const claimHash = invoiceClaimDigest(claim, chain.swapErc20);
    const issuerSignature = await signInvoiceClaim({ privateKey: relayerPrivateKey(), claim, verifyingContract: chain.swapErc20 });

    // The honest boundary: verify the desk's own signature before the append
    // (recovery to claim.issuer) — same gate as the external route.
    const recovered = await verifyInvoiceClaimSignature({
      claim: { ...claim, claimHash },
      signature: issuerSignature,
      verifyingContract: chain.swapErc20,
    });
    if (!recovered || recovered.toLowerCase() !== claim.issuer.toLowerCase()) {
      return errorResponse(500, "LEDGER_INTERNAL", "demo issuer signature failed self-verification (BUG — refusing to append).");
    }

    // THE R-4 ISSUANCE GATE (step 5 — LIVE): ONE law with /v1 — the same gate
    // module consumes the registry-encoded data before the append.
    const gate = enforceIssuanceGate({
      chainId: chain.chainId,
      symbol: claim.currency,
      counterpartyJurisdictions: parsed.data.counterpartyJurisdictions ?? null,
      nowSeconds,
    });

    const result = await issueInvoice({
      claim: { ...claim, claimHash },
      issuerSignature,
      activeChainId: chain.chainIdNumeric,
      recordedAt: nowSeconds,
    });
    const receivable = await loadReceivable(result.invoiceId, nowSeconds);
    return NextResponse.json(
      {
        invoiceId: result.invoiceId,
        claimHash: result.claimHash,
        created: result.created,
        currencyToken: token.address,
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
