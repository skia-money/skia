import { db } from "@/lib/db";
import {
  ChainId,
  QuoteResponse,
  UnsignedIntent,
  TierName,
} from "@/lib/wallet-types";
import { newId } from "@/lib/server/ids";
import { buildSignedOrder, relayerAddress } from "@/lib/server/order-crypto";
import {
  BuiltQuote,
  buildQuoteFields,
  computeQuoteMath,
  usdValue,
} from "@/lib/server/quote-math";
import {
  getOrCreateTierProfile,
  recordVolumeAndRecomputeTier,
} from "@/lib/server/tier";
import { isChainBacked, getNetwork } from "@/lib/server/chain/network";
import { ensureRelayerInventory } from "@/lib/server/chain/provisioning";
import { ChainError } from "@/lib/server/chain/errors";
import type { Quote } from "@prisma/client";

export interface QuoteIssueParams {
  chainId: ChainId;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  layer: "sovereign" | "edge";
  tier: TierName;
  walletAddress?: string;
  paymentId?: string;
  requestedExpiry?: string;
}

export async function issueQuote(params: QuoteIssueParams): Promise<{
  row: Quote;
  response: QuoteResponse;
  usdIn: number;
}> {
  const amountInNumber = Number(params.amountIn);
  const { amountOut, rate, feeBps } = computeQuoteMath(
    params.tokenIn as never,
    params.tokenOut as never,
    amountInNumber
  );
  const built: BuiltQuote = buildQuoteFields({
    chainId: params.chainId,
    tokenIn: params.tokenIn as never,
    tokenOut: params.tokenOut as never,
    amountIn: params.amountIn,
    amountOut,
    rate,
    feeBps,
  });

  // Backed chain: only DEPLOYED tokens are quotable (every issued order must
  // be actually settleable through the deployed SwapERC20 + mock contracts),
  // and the relayer's maker inventory must cover the offer BEFORE it is signed.
  if (isChainBacked(params.chainId)) {
    const net = getNetwork();
    for (const symbol of [params.tokenIn, params.tokenOut] as string[]) {
      if (!net.tokens[symbol]) {
        throw new ChainError(
          400,
          "UNSUPPORTED_TOKEN",
          `${symbol} is not deployed on the active settlement network (${net.key}). On the settlement chain only deployed tokens are quotable; pick USDC/DAI or another chain.`,
          false
        );
      }
    }
    const signerUnits = BigInt(built.signerAmount);
    const feeUnits = (signerUnits * BigInt(built.protocolFee)) / 10000n;
    await ensureRelayerInventory(built.signerToken, signerUnits + feeUnits);
  }

  const ttlMs = 90_000;
  let expiry = new Date(Date.now() + ttlMs);
  if (params.requestedExpiry) {
    const requested = new Date(params.requestedExpiry);
    if (!Number.isNaN(requested.getTime()) && requested.getTime() < expiry.getTime()) {
      expiry = requested;
    }
  }

  const id = newId("qt");

  // Mint the FULL SwapERC20 order and sign it with the relayer key (EIP-712,
  // SwapERC20 v4 domain). This signed order is the maker's binding offer: the
  // taker can verify it — and self-settle it on-chain if the relayer ever
  // vanishes. Sovereignty fix #1 (exit capability), now real.
  const order = await buildSignedOrder({
    chainId: params.chainId,
    signerToken: built.signerToken,
    signerAmount: built.signerAmount,
    senderWallet: params.walletAddress ?? "0x0000000000000000000000000000000000000000",
    senderToken: built.senderToken,
    senderAmount: built.senderAmount,
    protocolFee: built.protocolFee,
    expirySeconds: Math.floor(expiry.getTime() / 1000),
  });
  const unsignedIntent: UnsignedIntent = {
    signerWallet: order.signerWallet,
    signerToken: order.signerToken,
    signerAmount: order.signerAmount,
    senderWallet: order.senderWallet,
    senderToken: order.senderToken,
    senderAmount: order.senderAmount,
    protocolFee: order.protocolFee,
    nonce: order.nonce,
    expiry: order.expiry,
    makerSignature: order.signature,
    signatureType: order.signatureType,
  };

  const row = await db.quote.create({
    data: {
      id,
      chainId: params.chainId,
      tokenIn: built.tokenIn,
      tokenOut: built.tokenOut,
      amountIn: built.amountIn,
      amountOut: built.amountOut,
      rate: built.rate,
      dynamicFeeBps: String(feeBps), // realized envelope fee (fractional bps) — informational; amounts are authoritative
      tier: params.tier,
      layer: params.layer,
      signerToken: built.signerToken,
      signerAmount: built.signerAmount,
      senderToken: built.senderToken,
      senderAmount: built.senderAmount,
      protocolFee: built.protocolFee,
      unsignedIntent: JSON.stringify(unsignedIntent),
      expiry,
      walletAddress: params.walletAddress ?? null,
      paymentId: params.paymentId ?? null,
    },
  });

  const response: QuoteResponse = {
    quoteId: row.id,
    chainId: params.chainId,
    tokenIn: built.tokenIn,
    tokenOut: built.tokenOut,
    amountIn: built.amountIn,
    amountOut: built.amountOut,
    rate: built.rate,
    dynamicFeeApplied: `${feeBps.toFixed(2)} bps`,
    tier: params.tier,
    expiry: expiry.toISOString(),
    unsignedIntent,
    signerWallet: relayerAddress(),
    signerToken: built.signerToken,
    signerAmount: built.signerAmount,
    senderToken: built.senderToken,
    senderAmount: built.senderAmount,
    protocolFee: built.protocolFee,
    layer: params.layer,
    // QUOTE-TIME honesty signal (R4-17, v0.4.5): same predicate reveal uses —
    // chain-backed quotes settle through real SwapERC20 txs, everything else is
    // DB-simulated. Surfaced here so agents know BEFORE committing.
    settlementMode: isChainBacked(params.chainId) ? "on-chain" : "simulated",
  };

  return { row, response, usdIn: usdValue(amountInNumber, params.tokenIn as never) };
}

export async function resolveQuoteTier(walletAddress?: string | null): Promise<TierName> {
  if (!walletAddress) return "None";
  const profile = await getOrCreateTierProfile(walletAddress);
  return profile.currentTier as TierName;
}

export async function bumpTierAfterPaidQuote(agentId: string, usdIn: number): Promise<void> {
  await getOrCreateTierProfile(agentId);
  await db.tierProfile.update({
    where: { agentId },
    data: { paidQuotes24h: { increment: 1 } },
  });
  await recordVolumeAndRecomputeTier(agentId, usdIn, "paid quote volume");
}
