import { db } from "@/lib/db";
import {
  ChainId,
  QuoteResponse,
  UnsignedIntent,
  TierName,
  TOKEN_REFERENCE_RATE,
  SUPPORTED_TOKENS,
  ZERO_ADDRESS,
} from "@/lib/wallet-types";
import { newId } from "@/lib/server/ids";
import { buildSignedOrder, relayerAddress } from "@/lib/server/order-crypto";
import {
  BuiltQuote,
  buildQuoteFields,
  computeQuoteMath,
  fromBaseUnits,
  toBaseUnits,
  usdValue,
} from "@/lib/server/quote-math";
import { getOrCreateTierProfile, recordVolumeAndRecomputeTier } from "@/lib/server/tier";
import { isChainBacked, getNetwork } from "@/lib/server/chain/network";
import { ensureRelayerInventory } from "@/lib/server/chain/provisioning";
import { ChainError } from "@/lib/server/chain/errors";
import {
  findPorosRoute,
  porosCoversChain,
  porosTokenDecimals,
} from "@/lib/server/poros/router";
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

  // POROS (F-303, 2026-12-03): relayer-first, venue fallback. When the relayer
  // lane cannot fill on this chain, the Poros router produces an executable
  // venue route — labeled (routeSource), inventory-checked BEFORE any signature
  // (never sign blind), and carrying no invented prices: every number is a live
  // venue read. A venue route replaces the desk envelope math entirely.
  if (porosCoversChain(params.chainId)) {
    const poros = await issuePorosQuote(params);
    if (poros) return poros;
    if (!isSupportedToken(params.tokenIn) || !isSupportedToken(params.tokenOut)) {
      // A fallback-lane symbol (e.g. WETH) has no relayer lane to fall through to.
      throw new ChainError(
        503,
        "NO_ROUTE",
        `No executable route for ${params.tokenIn} -> ${params.tokenOut} on ${params.chainId}: no relayer inventory and no venue route.`,
        true
      );
    }
    // Stable pair with no venue route: fall through to the pre-Poros honest lanes.
  }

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
    try {
      await ensureRelayerInventory(built.signerToken, signerUnits + feeUnits);
    } catch (err) {
      // AC-F303-02: the inventory shortfall is discovered BEFORE signing —
      // never sign blind. When an adapter covers this chain, the shortfall
      // routes to venue inventory instead of failing the quote.
      if (
        err instanceof ChainError &&
        err.code === "RELAYER_INVENTORY" &&
        porosCoversChain(params.chainId)
      ) {
        const poros = await issuePorosQuote(params);
        if (poros) return poros;
      }
      throw err;
    }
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

/* ------------------------------------------------------------------ */
/* POROS — venue fallback lane (F-303, 2026-12-03)                      */
/*                                                                      */
/* A Poros quote is a labeled venue route, not a maker offer: no Skia    */
/* signature is produced (AC-F303-01), the desk envelope does not apply, */
/* and the venue's own live price IS the quote. The stored row keeps a   */
/* `poros: true` payload in the unsignedIntent column so every consumer  */
/* that expects a signed order can detect and decline it honestly.       */
/* ------------------------------------------------------------------ */

function isSupportedToken(symbol: string): boolean {
  return (SUPPORTED_TOKENS as readonly string[]).includes(symbol);
}

async function issuePorosQuote(params: QuoteIssueParams): Promise<{
  row: Quote;
  response: QuoteResponse;
  usdIn: number;
} | null> {
  const amountInNumber = Number(params.amountIn);
  const decimalsIn = porosTokenDecimals(params.chainId, params.tokenIn);
  const decimalsOut = porosTokenDecimals(params.chainId, params.tokenOut);
  if (decimalsIn === null || decimalsOut === null) return null;
  const amountInRaw = BigInt(toBaseUnits(params.amountIn, decimalsIn));
  if (amountInRaw <= 0n) return null;
  const route = await findPorosRoute({
    chainId: params.chainId,
    tokenIn: params.tokenIn,
    tokenOut: params.tokenOut,
    amountInRaw,
  });
  if (!route) return null;

  const amountOutDecimal = fromBaseUnits(route.amountOutRaw.toString(), decimalsOut);
  // Exact ratio from raw units only: 6dp fixed point, integer math throughout.
  const rateScaled = (route.amountOutRaw * BigInt(10 ** decimalsIn) * 1_000_000n) / (amountInRaw * BigInt(10 ** decimalsOut));
  const rateDigits = rateScaled.toString().padStart(7, "0");
  const rate = `${rateDigits.slice(0, rateDigits.length - 6)}.${rateDigits.slice(-6)}`;

  const ttlMs = 90_000;
  const expiry = new Date(Date.now() + ttlMs);
  const id = newId("qt");
  const routePayload = {
    poros: true,
    adapter: route.adapter,
    venueChainIdNumeric: route.venueChainIdNumeric,
    poolAddress: route.poolAddress,
    feeTierBps: route.feeTierBps,
    tokenInAddress: route.tokenInAddress,
    tokenOutAddress: route.tokenOutAddress,
    amountInRaw: amountInRaw.toString(),
    amountOutRaw: route.amountOutRaw.toString(),
  };
  const row = await db.quote.create({
    data: {
      id,
      chainId: params.chainId,
      tokenIn: params.tokenIn,
      tokenOut: params.tokenOut,
      amountIn: params.amountIn,
      amountOut: amountOutDecimal,
      rate,
      dynamicFeeBps: "0", // venue route — the pool fee is inside the quoted amount
      tier: params.tier,
      layer: params.layer,
      signerToken: route.tokenOutAddress,
      signerAmount: route.amountOutRaw.toString(),
      senderToken: route.tokenInAddress,
      senderAmount: amountInRaw.toString(),
      protocolFee: "0",
      unsignedIntent: JSON.stringify(routePayload),
      expiry,
      walletAddress: params.walletAddress ?? null,
      paymentId: params.paymentId ?? null,
    },
  });

  const response: QuoteResponse = {
    quoteId: row.id,
    chainId: params.chainId,
    tokenIn: params.tokenIn,
    tokenOut: params.tokenOut,
    amountIn: params.amountIn,
    amountOut: amountOutDecimal,
    rate,
    dynamicFeeApplied: "0 bps (venue route — the pool fee is inside the quoted amount)",
    tier: params.tier,
    expiry: expiry.toISOString(),
    // AC-F303-01: no Skia maker signature is produced for a venue route.
    unsignedIntent: null,
    signerWallet: ZERO_ADDRESS,
    signerToken: route.tokenOutAddress,
    signerAmount: route.amountOutRaw.toString(),
    senderToken: route.tokenInAddress,
    senderAmount: amountInRaw.toString(),
    protocolFee: "0",
    layer: params.layer,
    // The SwapERC20 rail is not the execution path for a venue route; the
    // route block carries the venue facts instead.
    settlementMode: null,
    routeSource: route.adapter as "uniswap-v3",
    route: {
      adapter: route.adapter,
      venueChainIdNumeric: route.venueChainIdNumeric,
      tokenInAddress: route.tokenInAddress,
      tokenOutAddress: route.tokenOutAddress,
      poolAddress: route.poolAddress,
      feeTierBps: route.feeTierBps,
      sources: route.sources,
      note: "Executable venue route from the Poros fallback router (relayer lane could not fill). No Skia maker order exists for this quote; execute against the venue directly. The route block names the exact venue-side contracts that answered.",
    },
  };

  const usdIn = isSupportedToken(params.tokenIn)
    ? usdValue(amountInNumber, params.tokenIn as never)
    : 0; // venue-only symbols (e.g. WETH) are outside the display reference table

  return { row, response, usdIn };
}

export async function bumpTierAfterPaidQuote(agentId: string, usdIn: number): Promise<void> {
  await getOrCreateTierProfile(agentId);
  await db.tierProfile.update({
    where: { agentId },
    data: { paidQuotes24h: { increment: 1 } },
  });
  await recordVolumeAndRecomputeTier(agentId, usdIn, "paid quote volume");
}