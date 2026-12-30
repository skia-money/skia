import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { errorResponse, authenticateRequest, sameAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { LedgerError, loadReceivable } from "@/lib/server/invoice-ledger";
import { activeChainFacts, bindSignedOrder, buildOrderTemplate } from "@/lib/server/payment-intent";
import { signOrderWith } from "@/lib/server/order-crypto";
import type { OrderCore } from "@/lib/server/order-crypto";

export const dynamic = "force-dynamic";

const signSchema = z.object({
  attemptId: z.string().min(1),
});

/**
 * POST /api/invoices/{invoiceId}/payments/sign — THE CUSTODIAL DEMO SIGNING
 * PATH (disclosed Phase-1 posture, TESTNET ONLY). The server holds the
 * debtor's server-custodial TESTNET key (dev storage, never for mainnet
 * value); this route signs the attempt's EXACT template fields with that key
 * — the debtor's Order signature IS the payment's signature — and binds it
 * (INTENT_CREATED -> ORDER_SIGNED). External agents sign their own orders and
 * use POST .../order instead. This route exists so the desk console can walk
 * the golden path end-to-end; it is the same law as the bring-your-own
 * signature route (template law + recovery to the debtor), never a bypass.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ invoiceId: string }> }
) {
  const { invoiceId } = await ctx.params;
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`sign:${bearer.toLowerCase()}`, 120, 60_000);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Sign rate limit exceeded.", {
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
  const parsed = signSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "Sign requires {attemptId}.");
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  try {
    const receivable = await loadReceivable(invoiceId, nowSeconds);
    if (!sameAddress(bearer, receivable.debtor)) {
      return errorResponse(403, "INVOICE_PARTY_MISMATCH", "only the invoice DEBTOR (or its agent) signs payment Orders.");
    }
    const walletRow = await db.wallet.findUnique({ where: { address: receivable.debtor } });
    if (!walletRow || walletRow.custody !== "server-custodial" || !walletRow.privateKey) {
      return errorResponse(
        400,
        "SIGNING_REQUIRES_CUSTODIAL_WALLET",
        "the custodial demo signing path needs the debtor's server-custodial TESTNET key; external agents sign their own Order and POST .../order.",
        { retryable: false },
      );
    }

    const attempt = await db.paymentAttempt.findUnique({ where: { id: parsed.data.attemptId } });
    if (!attempt || attempt.invoiceId !== invoiceId) {
      return errorResponse(404, "INVOICE_NOT_FOUND", `unknown attemptId ${parsed.data.attemptId} on invoice ${invoiceId}.`);
    }

    const chain = activeChainFacts();
    const { template } = buildOrderTemplate({ attempt, receivable, chainId: chain.chainId, nowSeconds });
    const core: OrderCore = {
      nonce: template.nonce,
      expiry: template.expiry,
      signerWallet: template.signerWallet,
      signerToken: template.signerToken,
      signerAmount: template.signerAmount,
      protocolFee: template.protocolFee,
      senderWallet: template.senderWallet,
      senderToken: template.senderToken,
      senderAmount: template.senderAmount,
    };
    const signature = await signOrderWith(walletRow.privateKey, core, chain.chainId);

    const result = await bindSignedOrder({
      invoiceId,
      attemptId: attempt.id,
      order: { ...core, signature, signatureType: 0 },
      nowSeconds,
    });
    // The signed order rides WITH the response (the debtor's agent holds the
    // signed Order and carries it through commit/reveal — the SDK/agent flow;
    // the console demo does the same). signedBy discloses the demo posture.
    return NextResponse.json({
      ...result,
      order: { ...core, signature, signatureType: 0 },
      signedBy: "server-custodial-debtor-key (TESTNET demo posture)",
    });
  } catch (err) {
    if (err instanceof LedgerError) {
      return errorResponse(err.httpStatus, err.code, err.message, { retryable: err.httpStatus >= 500 });
    }
    throw err;
  }
}
