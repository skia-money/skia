/**
 * api/mcp — Skia MCP server (Model Context Protocol, Streamable HTTP).
 *
 * Serves the v0.1.1 tool schema (docs/mcp-schema-v0.1.1.json) — the qwen v0.1.0
 * draft corrected per the kimi review and cross-validated against the LIVE API:
 *   - numeric EIP-155 chainIds alongside the app-chain labels the HTTP API keys on
 *   - quote `unsignedIntent` surfaced as `signedOrder` (it IS a signed maker order)
 *   - honest frontrun-resistance wording (no "MEV-immune")
 *   - reveal = single-shot, NOT idempotent; retry-safety moved to skia_swap
 *   - skia_sponsored_swap added for the ERC-4337 paymaster path (tagline parity)
 *   - balanceUsd/tier provenance annotated honestly
 *
 * v0.2.0 (work order step 4, 2026-11-30): the INVOICE FAMILY — five tools
 * (issue_invoice, acknowledge_invoice, pay_invoice, dispute_invoice,
 * get_receivable — names locked in docs/release-notes-v0.4.7.md §6.4) over
 * the step-2 event ledger + step-3 payment-intent substrate. They proxy the
 * LIVE /v1 REST surface (the seven spec paths) with bearer forwarding — the
 * MCP surface never forks settlement logic.
 *
 * All state changes go through the live HTTP endpoints (quote/commitment-hash/
 * commit/reveal/wallets/tier + the /v1 invoice paths) with bearer forwarding —
 * the MCP surface never forks settlement logic. Only auxiliary READS (quote
 * terms after a process restart) fall back to the DB directly.
 */
import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import {
  buildRegistryResponse,
  type RegistryQuery,
  type Exposure as RegistryExposure,
  type CapitalState as RegistryCapitalState,
} from "@/lib/server/capital-registry";
import type { ChainId } from "@/lib/wallet-types";

export const dynamic = "force-dynamic";

const SERVER_NAME = "skia-mcp";
const SERVER_VERSION = "0.2.0";
const SERVER_TITLE = "Skia — multi-chain DeFi settlement (MCP)";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const LATEST_PROTOCOL_VERSION = "2025-06-18";

/** App-chain labels accepted by the live quote API. CONTRACT-5 cutover
 *  (2026-11-13): 7 LIVE labels bound to canonical testnet deployments + 3
 *  DORMANT labels (taiko/bsc/polygon — no deployment, not tested, not Phase 1;
 *  accepted on the wire for backward compatibility, marked in every output).
 *  `eip155` is the id the label resolves to: the PRODUCTION id, except
 *  robinhood whose mainnet has not launched — its live TESTNET id (46630)
 *  is the only authoritative id today. */
const APP_CHAINS: Record<
  string,
  { eip155: number; status: "live" | "dormant"; note?: string }
> = {
  ethereum: { eip155: 1, status: "live" },
  arbitrum: { eip155: 42161, status: "live" },
  base: { eip155: 8453, status: "live" },
  robinhood: {
    eip155: 46630,
    status: "live",
    note: "Robinhood Chain mainnet has not launched; 46630 is the live testnet id (settlement SSOT = settlementChainId).",
  },
  mantle: { eip155: 5000, status: "live" },
  ink: { eip155: 57073, status: "live" },
  xlayer: { eip155: 196, status: "live" },
  // unichain (Poros MVP1, 2026-12-03): 9th live label — canonical set byte-verified
  // on 1301; quotes route relayer-first with the Poros Uniswap v3 fallback lane.
  unichain: { eip155: 130, status: "live" },
  taiko: { eip155: 167000, status: "dormant", note: "DORMANT in Phase 1 — no deployment, not tested. Do not route here." },
  bsc: { eip155: 56, status: "dormant", note: "DORMANT in Phase 1 — no deployment, not tested. Do not route here." },
  polygon: { eip155: 137, status: "dormant", note: "DORMANT in Phase 1 — no deployment, not tested. Do not route here." },
};
/** Label-bearing canonical TESTNET EIP-155 ids → app label (settles on the ACTIVE testnet network). */
const TESTNET_CHAIN_IDS: Record<number, string> = {
  11155111: "ethereum",
  421614: "arbitrum",
  84532: "base",
  46630: "robinhood",
  5003: "mantle",
  763373: "ink",
  1952: "xlayer",
  1301: "unichain",
};
const CHAIN_LABEL_ERROR =
  "chainId must be an app-chain label (live: ethereum | arbitrum | base | robinhood | mantle | ink | xlayer | unichain — dormant, not Phase 1: taiko | bsc | polygon) or an EIP-155 number (production ids: 1/42161/8453/5000/57073/196/130, robinhood testnet id 46630, dormant 167000/56/137, or the label-bearing canonical testnet ids: 11155111/421614/84532/46630/5003/763373/1952/1301).";

function resolveChainId(input: unknown): { label: string } | { error: string } {
  if (typeof input === "string" && input.toLowerCase() in APP_CHAINS) {
    return { label: input.toLowerCase() };
  }
  if (typeof input === "number" && Number.isInteger(input)) {
    const byEip155 = Object.entries(APP_CHAINS).find(([, meta]) => meta.eip155 === input);
    if (byEip155) return { label: byEip155[0] };
    if (input in TESTNET_CHAIN_IDS) return { label: TESTNET_CHAIN_IDS[input] };
  }
  return { error: CHAIN_LABEL_ERROR };
}

/* ------------------------------------------------------------------ */
/* Layer-info cache (30s) — the ground truth for settlement facts.      */
/* ------------------------------------------------------------------ */

interface LayerInfoPayload {
  layers: { name: string; "x-deployment-layer": string; "x-monetization-model": string; rateLimitPolicy: string }[];
  supportedChains: { name: string; chainIdNumeric: number; status?: string; settlementChainIdNumeric?: number | null }[];
  supportedTokens: string[];
  xTestnet?: {
    settlementNetwork?: { key: string; chainIdNumeric: number; rpc: string; explorer: string | null; deployedAt: string; registrySource: string };
    contracts?: Record<string, { address: string; decimals?: number; note: string }>;
    erc4337?: { entryPoint?: { address: string }; paymaster?: { address: string }; sponsorPolicy?: { rule?: string } } & Record<string, unknown>;
    custodyWarning?: string;
    canonicalSet?: unknown;
    [key: string]: unknown;
  };
  signedBuilderMessage: Record<string, unknown>;
}

let layerInfoCache: { at: number; data: LayerInfoPayload | null } | null = null;
const LAYER_INFO_TTL_MS = 30_000;

async function fetchLayerInfo(origin: string): Promise<LayerInfoPayload | null> {
  if (layerInfoCache && Date.now() - layerInfoCache.at < LAYER_INFO_TTL_MS) return layerInfoCache.data;
  let data: LayerInfoPayload | null = null;
  try {
    const res = await fetch(`${origin}/api/layer-info`, { cache: "no-store" });
    if (res.ok) data = (await res.json()) as LayerInfoPayload;
  } catch {
    /* fall through with null */
  }
  layerInfoCache = { at: Date.now(), data };
  return data;
}

/* ------------------------------------------------------------------ */
/* Internal HTTP helpers — all state changes go through the live API.  */
/* ------------------------------------------------------------------ */

class UpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly body: { code?: string; message?: string; retryable?: boolean; details?: unknown } | null
  ) {
    super(body?.message ?? `Upstream HTTP ${status}`);
  }
}

async function api<T>(
  origin: string,
  path: string,
  init?: { method?: string; body?: unknown; bearer?: string; headers?: Record<string, string> }
): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers ?? {}) };
  if (init?.body !== undefined) headers["content-type"] = "application/json";
  if (init?.bearer) headers.authorization = `Bearer ${init.bearer}`;
  const res = await fetch(`${origin}${path}`, {
    method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
    headers,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON upstream body */
  }
  if (!res.ok) throw new UpstreamError(res.status, json as UpstreamError["body"]);
  return json as T;
}

function isAddress(v: unknown): v is string {
  return typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
}

function toolError(message: string, data?: Record<string, unknown>) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
    ...(data ? { structuredContent: { error: { message, ...data } } } : {}),
  };
}

function upstreamToolError(err: unknown) {
  if (err instanceof UpstreamError) {
    const code = err.body?.code ?? `HTTP_${err.status}`;
    const message = err.body?.message ?? err.message;
    return toolError(`${code}: ${message}`, {
      code,
      httpStatus: err.status,
      ...(err.body?.retryable !== undefined ? { retryable: err.body.retryable } : {}),
    });
  }
  const message = err instanceof Error ? err.message : String(err);
  return toolError(`TOOL_FAILED: ${message}`, { code: "TOOL_FAILED" });
}

/* ------------------------------------------------------------------ */
/* Quote cache across tools (get_quote → commit → reveal continuity).  */
/* ------------------------------------------------------------------ */

interface QuoteTerms {
  quoteId: string;
  chainId: string;
  signerWallet: string;
  signerToken: string;
  signerAmount: string;
  senderWallet: string;
  senderToken: string;
  senderAmount: string;
  protocolFee: string;
  nonce: string;
  expiry: string; // uint256 unix seconds
  makerSignature: string;
  signatureType: number;
  quoteExpiryIso: string;
}

const quoteCache = new Map<string, QuoteTerms>();
/** Commit dedup + receipt cache: the MCP-layer retry safety (v0.1.1 FIX 4). */
const commitCache = new Map<string, { commitId: string; revealDeadline: string; commitmentHash: string }>();
const receiptCache = new Map<string, Record<string, unknown>>();
const CACHE_LIMIT = 500;

function cacheBoundedPut<T>(map: Map<string, T>, key: string, value: T) {
  if (map.size >= CACHE_LIMIT) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

/** Quote terms from the in-memory cache, or the quote row (restart fallback). */
async function loadQuoteTerms(quoteId: string, taker: string | null): Promise<QuoteTerms | null> {
  const key = `${quoteId}:${taker?.toLowerCase() ?? "-"}`;
  const hit = quoteCache.get(key);
  if (hit) return hit;
  const row = await db.quote.findUnique({ where: { id: quoteId } });
  if (!row) return null;
  let intent: Record<string, string> = {};
  try {
    intent = JSON.parse(row.unsignedIntent) as Record<string, string>;
  } catch {
    return null;
  }
  // POROS venue routes carry no signed maker order — they are not commitable
  // through the commit/reveal rail. Decline honestly instead of reshaping.
  if ((intent as { poros?: boolean }).poros === true) return null;
  const terms: QuoteTerms = {
    quoteId: row.id,
    chainId: row.chainId,
    signerWallet: intent.signerWallet,
    signerToken: intent.signerToken,
    signerAmount: intent.signerAmount,
    senderWallet: intent.senderWallet,
    senderToken: intent.senderToken,
    senderAmount: intent.senderAmount,
    protocolFee: intent.protocolFee,
    nonce: intent.nonce,
    expiry: intent.expiry,
    makerSignature: intent.makerSignature,
    signatureType: Number(intent.signatureType ?? 0),
    quoteExpiryIso: row.expiry.toISOString(),
  };
  cacheBoundedPut(quoteCache, key, terms);
  return terms;
}

/* ------------------------------------------------------------------ */
/* Tool implementations                                                */
/* ------------------------------------------------------------------ */

async function toolLayerInfo(origin: string) {
  const info = await fetchLayerInfo(origin);
  if (!info) return toolError("layer-info unavailable: the settlement registry could not be loaded on the server.");
  const xt = info.xTestnet;
  return {
    content: [{ type: "text" as const, text: JSON.stringify(info, null, 2) }],
    structuredContent: {
      layers: info.layers,
      // Two chain namespaces, both explicit (v0.1.1 FIX 1) + the Phase-1
      // status flag (CONTRACT-5 cutover): dormant labels are visible as dormant.
      appChainLabels: Object.entries(APP_CHAINS).map(([label, meta]) => ({
        label,
        eip155: meta.eip155,
        status: meta.status,
        ...(meta.note ? { note: meta.note } : {}),
      })),
      supportedChainsLive: info.supportedChains,
      supportedTokens: info.supportedTokens,
      activeSettlementNetwork: xt?.settlementNetwork ?? null,
      canonicalSet: xt?.canonicalSet ?? null,
      erc4337: xt?.erc4337 ?? null,
      custodyWarning: xt?.custodyWarning ?? null,
      signedBuilderMessage: info.signedBuilderMessage,
      note:
        "chain-backed label follows the active settlement network (currently " +
        (xt?.settlementNetwork?.key ?? "unknown") +
        ", EIP-155 " +
        (xt?.settlementNetwork?.chainIdNumeric ?? "?") +
        "); other labels settle DB-simulated with onChain:false.",
    },
  };
}

async function toolGetQuote(origin: string, args: Record<string, unknown>) {
  const chain = resolveChainId(args.chainId);
  if ("error" in chain) return toolError(`INVALID_PARAM: ${chain.error}`, { code: "INVALID_PARAM" });
  const taker = args.takerAddress;
  if (taker !== undefined && !isAddress(taker)) {
    return toolError("INVALID_PARAM: takerAddress must be a 0x-prefixed 20-byte address.", { code: "INVALID_PARAM" });
  }
  for (const p of ["tokenIn", "tokenOut", "amountIn"] as const) {
    if (typeof args[p] !== "string" || !(args[p] as string).length) {
      return toolError(`INVALID_PARAM: ${p} is required.`, { code: "INVALID_PARAM" });
    }
  }
  const qs = new URLSearchParams({
    chainId: chain.label,
    tokenIn: args.tokenIn as string,
    tokenOut: args.tokenOut as string,
    amountIn: args.amountIn as string,
  });
  if (typeof args.expiry === "string" && args.expiry) qs.set("expiry", args.expiry);
  const quote = await api<Record<string, unknown>>(origin, `/api/quote?${qs}`, { bearer: taker as string | undefined });

  // v0.1.1 FIX 2: rename unsignedIntent → signedOrder in the MCP surface.
  const { unsignedIntent, ...rest } = quote as {
    unsignedIntent?: Record<string, unknown>;
    routeSource?: string;
  };
  if (quote.routeSource && quote.routeSource !== "relayer") {
    return toolError(
      `POROS_ROUTE: this quote is a ${quote.routeSource} venue route with no Skia maker order. Execute it against the venue directly (see the quote's route block), or request a relayer-sourced quote.`
    );
  }
  if (!unsignedIntent) return toolError("UPSTREAM_SHAPE: quote response did not contain the signed order (unsignedIntent).");
  const info = await fetchLayerInfo(origin);
  const settlementChainId = info?.xTestnet?.settlementNetwork?.chainIdNumeric ?? null;
  const result = {
    ...rest,
    ...(settlementChainId !== null ? { settlementChainId } : {}),
    signedOrder: {
      ...unsignedIntent,
      _description:
        "Fully-signed EIP-712 maker order (HTTP API field name: unsignedIntent). SwapERC20 v4 domain — verifiable via ecrecover against signerWallet; self-settleable by the taker.",
    },
    _nextSteps:
      "Commit (skia_commit) with quoteId + takerAddress before expiry, then reveal (skia_reveal) — or use skia_swap for the retry-safe one-shot flow.",
  };
  const quoteId = (quote as { quoteId: string }).quoteId;
  if (isAddress(taker)) {
    cacheBoundedPut(quoteCache, `${quoteId}:${taker.toLowerCase()}`, {
      quoteId,
      chainId: chain.label,
      ...(unsignedIntent as Record<string, string>),
      quoteExpiryIso: (quote as { expiry: string }).expiry,
    } as QuoteTerms);
  }
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
}

async function toolCommitmentHash(origin: string, args: Record<string, unknown>) {
  const chain = args.chainId === undefined ? undefined : resolveChainId(args.chainId);
  if (chain && "error" in chain) return toolError(`INVALID_PARAM: ${chain.error}`, { code: "INVALID_PARAM" });
  const body: Record<string, unknown> = { ...args };
  delete body.chainId;
  if (chain) body.chainId = chain.label;
  const out = await api<Record<string, unknown>>(origin, "/api/commitment-hash", { body });
  return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }], structuredContent: out };
}

async function toolCommit(origin: string, args: Record<string, unknown>) {
  const taker = args.takerAddress;
  if (!isAddress(taker)) return toolError("INVALID_PARAM: takerAddress (0x address) is required.", { code: "INVALID_PARAM" });
  const quoteId = typeof args.quoteId === "string" ? args.quoteId : "";
  if (!quoteId) return toolError("INVALID_PARAM: quoteId is required.", { code: "INVALID_PARAM" });

  // MCP-layer dedup (v0.1.1 FIX 4): one commitment per (quoteId, taker).
  const dedupKey = `${quoteId}:${taker.toLowerCase()}`;
  const existing = commitCache.get(dedupKey);
  if (existing) {
    const result = { ...existing, deduplicated: true };
    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
  }

  const terms = await loadQuoteTerms(quoteId, taker);
  if (!terms) {
    return toolError(
      `QUOTE_NOT_FOUND: no quote "${quoteId}" is known to this server. Request one with skia_get_quote first.`,
      { code: "QUOTE_NOT_FOUND" }
    );
  }

  const commitmentExpiry = (typeof args.commitmentExpiry === "string" && args.commitmentExpiry) || terms.quoteExpiryIso;
  const commitNonce = (typeof args.commitNonce === "string" && args.commitNonce) || `0x${randomBytes(32).toString("hex")}`;

  const { commitmentHash, commitNonce: normalizedNonce } = await api<{ commitmentHash: string; commitNonce: string }>(
    origin,
    "/api/commitment-hash",
    {
      body: {
        signerWallet: terms.signerWallet,
        signerToken: terms.signerToken,
        signerAmount: terms.signerAmount,
        senderWallet: terms.senderWallet,
        senderToken: terms.senderToken,
        senderAmount: terms.senderAmount,
        commitmentExpiry,
        commitNonce,
        chainId: terms.chainId,
      },
    }
  );
  const committed = await api<{ commitId: string; status: string; revealDeadline: string }>(origin, "/api/commit", {
    bearer: taker,
    body: {
      commitmentHash,
      commitNonce: normalizedNonce,
      signerWallet: terms.signerWallet,
      signerToken: terms.signerToken,
      signerAmount: terms.signerAmount,
      senderWallet: terms.senderWallet,
      senderToken: terms.senderToken,
      senderAmount: terms.senderAmount,
      commitmentExpiry,
      chainId: terms.chainId,
      quoteId,
    },
  });
  const result = { ...committed, commitmentHash, deduplicated: false };
  cacheBoundedPut(commitCache, dedupKey, {
    commitId: committed.commitId,
    revealDeadline: committed.revealDeadline,
    commitmentHash,
  });
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
}

function airSwapOrderFromTerms(terms: QuoteTerms) {
  return {
    nonce: terms.nonce,
    expiry: terms.expiry,
    signerWallet: terms.signerWallet,
    signerToken: terms.signerToken,
    signerAmount: terms.signerAmount,
    protocolFee: terms.protocolFee,
    senderWallet: terms.senderWallet,
    senderToken: terms.senderToken,
    senderAmount: terms.senderAmount,
    signature: terms.makerSignature,
    signatureType: terms.signatureType,
  };
}

async function doReveal(origin: string, commitId: string, taker: string): Promise<Record<string, unknown>> {
  const commitment = await db.commitment.findUnique({ where: { id: commitId } });
  if (!commitment) {
    throw new UpstreamError(404, { code: "COMMIT_NOT_FOUND", message: `No commitment found for commitId "${commitId}".` });
  }
  const terms = await loadQuoteTerms(commitment.quoteId ?? commitment.id, taker);
  if (!terms) {
    throw new UpstreamError(500, {
      code: "ORDER_TERMS_LOST",
      message: "The signed order for this commitment is no longer available. Request a fresh quote and commit again.",
    });
  }
  return api<Record<string, unknown>>(origin, "/api/reveal", {
    bearer: taker,
    body: { commitId, order: airSwapOrderFromTerms(terms) },
  });
}

async function toolReveal(origin: string, args: Record<string, unknown>) {
  const taker = args.takerAddress;
  if (!isAddress(taker)) return toolError("INVALID_PARAM: takerAddress (0x address) is required.", { code: "INVALID_PARAM" });
  const commitId = typeof args.commitId === "string" ? args.commitId : "";
  if (!commitId) return toolError("INVALID_PARAM: commitId is required.", { code: "INVALID_PARAM" });
  // Single-shot semantics (v0.1.1 FIX 4): never blind-retry.
  try {
    const revealed = await doReveal(origin, commitId, taker);
    return { content: [{ type: "text" as const, text: JSON.stringify(revealed, null, 2) }], structuredContent: revealed };
  } catch (err) {
    if (err instanceof UpstreamError && err.body?.code === "ALREADY_REVEALED") {
      return toolError(
        "ALREADY_REVEALED: this commitment was already revealed (single-shot semantics — never re-executed). If the original response was lost, look up the settled order via skia_order_status for the taker address instead of re-revealing.",
        { code: "ALREADY_REVEALED", httpStatus: 400, retryable: false }
      );
    }
    return upstreamToolError(err);
  }
}

async function orchestrateSwap(origin: string, args: Record<string, unknown>, requireSmart: boolean) {
  const taker = args.takerAddress;
  if (!isAddress(taker)) return toolError("INVALID_PARAM: takerAddress (0x address) is required.", { code: "INVALID_PARAM" });
  const quoteId = typeof args.quoteId === "string" ? args.quoteId : "";
  if (!quoteId) return toolError("INVALID_PARAM: quoteId is required.", { code: "INVALID_PARAM" });

  // Retry safety at the MCP layer (v0.1.1 FIX 4): cached receipt, no double settle.
  const receiptKey = `${quoteId}:${taker.toLowerCase()}`;
  const cachedReceipt = receiptCache.get(receiptKey);
  if (cachedReceipt) {
    const result = { ...cachedReceipt, _retrySafe: "cached receipt returned for a repeated call — no double settlement" };
    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
  }

  if (requireSmart) {
    const wallet = await api<{ walletType?: string }>(origin, `/api/wallets/${taker}`);
    if (wallet.walletType !== "smart") {
      return toolError(
        "WALLET_NOT_SMART: the taker is not an ERC-4337 SkiaAccount. Create a smart wallet (POST /api/wallets/smart) or use skia_swap for EOA takers.",
        { code: "WALLET_NOT_SMART", retryable: false }
      );
    }
  }

  const commitResult = await toolCommit(origin, { quoteId, takerAddress: taker });
  if ("isError" in commitResult) return commitResult;
  const commit = (commitResult.structuredContent ?? {}) as { commitId?: string };
  if (!commit.commitId) return toolError("TOOL_FAILED: commit did not return a commitId.");

  let revealed: Record<string, unknown>;
  try {
    revealed = await doReveal(origin, commit.commitId, taker);
  } catch (err) {
    if (err instanceof UpstreamError && err.body?.code === "ALREADY_REVEALED") {
      return toolError(
        "ALREADY_REVEALED: this commitment was already revealed (single-shot). Check skia_order_status for the settled order.",
        { code: "ALREADY_REVEALED", retryable: false }
      );
    }
    return upstreamToolError(err);
  }

  const info = await fetchLayerInfo(origin);
  const paymasterContext = requireSmart
    ? {
        sponsored: true,
        entryPoint: info?.xTestnet?.erc4337?.entryPoint?.address ?? "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
        paymaster: info?.xTestnet?.erc4337?.paymaster?.address ?? "unknown",
        ...((info?.xTestnet?.erc4337 as { sponsorPolicy?: { rule?: string } } | undefined)?.sponsorPolicy?.rule
          ? { sponsorPolicy: (info!.xTestnet!.erc4337 as { sponsorPolicy: { rule: string } }).sponsorPolicy.rule }
          : {}),
      }
    : undefined;

  const result: Record<string, unknown> = {
    commitId: commit.commitId,
    orderId: revealed.orderId,
    txHash: revealed.txHash,
    status: revealed.status,
    onChain: revealed.onChain,
    settlement: revealed.settlement,
    ...(revealed.blockNumber !== undefined ? { blockNumber: revealed.blockNumber } : {}),
    ...(revealed.explorerUrl !== undefined ? { explorerUrl: revealed.explorerUrl } : {}),
    ...(revealed.entryPoint !== undefined ? { entryPoint: revealed.entryPoint } : {}),
    ...(paymasterContext ? { paymasterContext } : {}),
  };
  cacheBoundedPut(receiptCache, receiptKey, result);
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
}

async function toolPortfolio(origin: string, args: Record<string, unknown>) {
  const address = args.address;
  if (!isAddress(address)) return toolError("INVALID_PARAM: address must be a 0x-prefixed 20-byte address.", { code: "INVALID_PARAM" });
  const summary = await api<Record<string, unknown>>(origin, `/api/wallets/${address}`);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(summary, null, 2) }],
    structuredContent: {
      ...summary,
      _caveats: [
        "usdValue/totalUsd are DISPLAY-ONLY reference-rate conversions — testnet mock tokens have zero USD value (v0.1.1 FIX 6).",
        "custody 'server-custodial'/'simulated' = TESTNET dev storage; never send mainnet assets.",
      ],
    },
  };
}

async function toolTierStatus(origin: string, args: Record<string, unknown>) {
  const agentId = args.agentId;
  if (!isAddress(agentId)) return toolError("INVALID_PARAM: agentId must be a 0x-prefixed 20-byte address.", { code: "INVALID_PARAM" });
  const status = await api<Record<string, unknown>>(origin, `/api/tier/${agentId}`, { bearer: agentId });
  const result = {
    ...status,
    provenance:
      "server-computed; NOT operator-signed (v0.1.1 FIX 7). Volume derives from settled orders (on-chain txHashes receipt-verified); per-transition audit rows (auditId, metricsSnapshot) via GET /api/tier/{agentId}/history.",
  };
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
}

async function toolOrderStatus(origin: string, args: Record<string, unknown>) {
  const address = args.address;
  if (!isAddress(address)) return toolError("INVALID_PARAM: address must be a 0x-prefixed 20-byte address.", { code: "INVALID_PARAM" });
  const out = await api<{ trades: Record<string, unknown>[] }>(origin, `/api/wallets/${address}/orders`);
  return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }], structuredContent: out };
}

/**
 * skia_registry — read-only capital-state registry (RFC v0.1.0, deliverable 3).
 * Registry reads NEVER gate: gated routes appear with executableNow:false;
 * execution refusal (501 PHASE_GATED) lives on quote paths, never here.
 */
async function toolRegistry(_origin: string, args: Record<string, unknown>) {
  const query: RegistryQuery = {};
  if (args.chainId !== undefined && args.chainId !== null) {
    const resolved = resolveChainId(args.chainId);
    if ("error" in resolved) return toolError(resolved.error, { code: "INVALID_PARAM" });
    query.chainId = resolved.label as ChainId;
  }
  if (args.symbol !== undefined && args.symbol !== null) {
    if (typeof args.symbol !== "string" || args.symbol.trim() === "") {
      return toolError("INVALID_PARAM: symbol must be a non-empty string (uppercase, e.g. USDC | MOCKYUSD | MOCKSTKUSD).", { code: "INVALID_PARAM" });
    }
    query.symbol = args.symbol;
  }
  if (args.exposure !== undefined && args.exposure !== null) {
    const v = args.exposure;
    if (typeof v !== "string" || !(v === "USD" || v === "EUR" || v === "BTC" || v === "ETH")) {
      return toolError("INVALID_PARAM: exposure must be one of USD | EUR | BTC | ETH.", { code: "INVALID_PARAM" });
    }
    query.exposure = v as RegistryExposure;
  }
  if (args.capitalState !== undefined && args.capitalState !== null) {
    const v = args.capitalState;
    if (typeof v !== "string" || !(v === "IDLE" || v === "YIELD_ACCRUING" || v === "STAKED" || v === "WRAPPED")) {
      return toolError("INVALID_PARAM: capitalState must be one of IDLE | YIELD_ACCRUING | STAKED | WRAPPED.", { code: "INVALID_PARAM" });
    }
    query.capitalState = v as RegistryCapitalState;
  }
  if (args.includeGated !== undefined && args.includeGated !== null) {
    if (typeof args.includeGated !== "boolean") return toolError("INVALID_PARAM: includeGated must be a boolean.", { code: "INVALID_PARAM" });
    query.includeGated = args.includeGated;
  }
  if (args.includeDeprecated !== undefined && args.includeDeprecated !== null) {
    if (typeof args.includeDeprecated !== "boolean") return toolError("INVALID_PARAM: includeDeprecated must be a boolean.", { code: "INVALID_PARAM" });
    query.includeDeprecated = args.includeDeprecated;
  }
  const response = buildRegistryResponse(query);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(response, null, 2) }],
    structuredContent: response as unknown as Record<string, unknown>,
  };
}

/* ------------------------------------------------------------------ */
/* Invoice tool implementations (work order step 4). The FIVE tools     */
/* proxy the LIVE /v1 endpoints with bearer forwarding — the same       */
/* no-forked-settlement-logic discipline as the quote-plane tools.      */
/* ------------------------------------------------------------------ */

const INVOICE_ID_RE = /^[A-Za-z0-9_#:.\-]{1,64}$/;

function requireInvoiceId(args: Record<string, unknown>): string | null {
  const v = args.invoiceId;
  if (typeof v !== "string" || !INVOICE_ID_RE.test(v)) return null;
  return v;
}

async function toolIssueInvoice(origin: string, args: Record<string, unknown>) {
  const issuer = args.issuerAddress;
  if (!isAddress(issuer)) {
    return toolError("INVALID_PARAM: issuerAddress (0x address) is required — the tool authenticates AS the issuer.", { code: "INVALID_PARAM" });
  }
  const claim = args.claim;
  if (typeof claim !== "object" || claim === null) {
    return toolError("INVALID_PARAM: claim is required (the 13-member InvoiceClaim; see the spec InvoiceClaim schema).", { code: "INVALID_PARAM" });
  }
  if (typeof args.issuerSignature !== "string" || !/^0x[a-fA-F0-9]{130}$/.test(args.issuerSignature)) {
    return toolError("INVALID_PARAM: issuerSignature must be a 65-byte r||s||v EIP-712 signature over the claim digest (D-INV-1).", { code: "INVALID_PARAM" });
  }
  // R-4 (step 5): optional issuer-declared counterparty jurisdiction codes,
  // passed through to the /v1 gate (the surface never forks the law).
  let counterpartyJurisdictions: string[] | undefined;
  if (args.counterpartyJurisdictions !== undefined) {
    if (!Array.isArray(args.counterpartyJurisdictions) || args.counterpartyJurisdictions.some((c) => typeof c !== "string")) {
      return toolError("INVALID_PARAM: counterpartyJurisdictions must be an array of ISO-3166 alpha-2 strings when present.", { code: "INVALID_PARAM" });
    }
    counterpartyJurisdictions = args.counterpartyJurisdictions as string[];
  }
  const out = await api<Record<string, unknown>>(origin, "/v1/invoices", {
    bearer: issuer,
    body: {
      claim,
      issuerSignature: args.issuerSignature,
      ...(counterpartyJurisdictions ? { counterpartyJurisdictions } : {}),
    },
  });
  const result = {
    ...out,
    _nextSteps:
      "Send the claim to the debtor; the debtor countersigns via acknowledge_invoice (decision acknowledge = the credit moment — the fold moves to ACKNOWLEDGED), then pay_invoice mints the 10-minute Order template for settlement over commit/reveal.",
  };
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
}

async function toolAcknowledgeInvoice(origin: string, args: Record<string, unknown>) {
  const debtor = args.debtorAddress;
  if (!isAddress(debtor)) {
    return toolError("INVALID_PARAM: debtorAddress (0x address) is required — the tool authenticates AS the debtor.", { code: "INVALID_PARAM" });
  }
  const invoiceId = requireInvoiceId(args);
  if (!invoiceId) return toolError("INVALID_PARAM: invoiceId is required.", { code: "INVALID_PARAM" });
  const decision = args.decision;
  if (decision !== "acknowledge" && decision !== "reject") {
    return toolError("INVALID_PARAM: decision must be \"acknowledge\" or \"reject\".", { code: "INVALID_PARAM" });
  }
  if (typeof args.debtorSignature !== "string" || !/^0x[a-fA-F0-9]{130}$/.test(args.debtorSignature)) {
    return toolError(
      "INVALID_PARAM: debtorSignature must be a 65-byte countersignature over the SAME claim digest the debtor received at issue (D-INV-1 domain; NO second EIP-712 type — the countersignature IS the ack).",
      { code: "INVALID_PARAM" }
    );
  }
  const out = await api<Record<string, unknown>>(origin, `/v1/invoices/${encodeURIComponent(invoiceId)}/ack`, {
    bearer: debtor,
    body: { decision, debtorSignature: args.debtorSignature },
  });
  return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }], structuredContent: out };
}

async function toolPayInvoice(origin: string, args: Record<string, unknown>) {
  const debtor = args.debtorAddress;
  if (!isAddress(debtor)) {
    return toolError("INVALID_PARAM: debtorAddress (0x address) is required — only the debtor creates payment intents.", { code: "INVALID_PARAM" });
  }
  const invoiceId = requireInvoiceId(args);
  if (!invoiceId) return toolError("INVALID_PARAM: invoiceId is required.", { code: "INVALID_PARAM" });
  const templateId = args.templateId;
  if (templateId !== "swap-direct" && templateId !== "swap-convert" && templateId !== "swap-sponsored") {
    return toolError("INVALID_PARAM: templateId must be swap-direct | swap-convert | swap-sponsored (swap-sponsored answers 501 PHASE_GATED in Phase 1).", { code: "INVALID_PARAM" });
  }
  const body: Record<string, unknown> = { templateId };
  if (typeof args.paymentCurrency === "string" && args.paymentCurrency) body.paymentCurrency = args.paymentCurrency;
  if (typeof args.amount === "string" && args.amount && /^(0|[1-9][0-9]*)$/.test(args.amount)) body.amount = args.amount; // round-13 amount law (B-4) pass-through
  const headers: Record<string, string> = {};
  if (typeof args.idempotencyKey === "string" && args.idempotencyKey) headers["idempotency-key"] = args.idempotencyKey;
  const out = await api<Record<string, unknown>>(origin, `/v1/invoices/${encodeURIComponent(invoiceId)}/payments`, {
    bearer: debtor,
    body,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  });
  const result = {
    ...out,
    _nextSteps:
      "Sign the returned orderTemplate (debtor's key, SwapERC20 v4 EIP-712 order domain), then POST /api/commit with the order fields + attemptId, then POST /api/reveal with {commitId, attemptId, order} — the EXISTING lanes complete the attempt and bind the five-way mapping (invoiceId <-> attempt <-> nonce <-> txHash <-> chainId).",
  };
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
}

async function toolDisputeInvoice(origin: string, args: Record<string, unknown>) {
  const debtor = args.debtorAddress;
  if (!isAddress(debtor)) {
    return toolError("INVALID_PARAM: debtorAddress (0x address) is required — the tool authenticates AS the debtor.", { code: "INVALID_PARAM" });
  }
  const invoiceId = requireInvoiceId(args);
  if (!invoiceId) return toolError("INVALID_PARAM: invoiceId is required.", { code: "INVALID_PARAM" });
  if (typeof args.disputedAmount !== "string" || !/^(0|[1-9][0-9]*)$/.test(args.disputedAmount)) {
    return toolError("INVALID_PARAM: disputedAmount must be a uint256 atomic-units decimal string (partial disputes allowed; <= outstanding).", { code: "INVALID_PARAM" });
  }
  if (typeof args.debtorSignature !== "string" || !/^0x[a-fA-F0-9]{130}$/.test(args.debtorSignature)) {
    return toolError(
      "INVALID_PARAM: debtorSignature must be a 65-byte countersignature over the claim digest (D-INV-1). The disputedAmount itself is ledger-recorded — the disclosed Phase-1 ledger-trust boundary.",
      { code: "INVALID_PARAM" }
    );
  }
  const body: Record<string, unknown> = {
    disputedAmount: args.disputedAmount,
    debtorSignature: args.debtorSignature,
  };
  if (typeof args.reason === "string" && args.reason) {
    if (args.reason.length > 512) return toolError("INVALID_PARAM: reason must be <= 512 chars (free text, NOT a negotiation transcript).", { code: "INVALID_PARAM" });
    body.reason = args.reason;
  }
  const out = await api<Record<string, unknown>>(origin, `/v1/invoices/${encodeURIComponent(invoiceId)}/dispute`, {
    bearer: debtor,
    body,
  });
  return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }], structuredContent: out };
}

async function toolGetReceivable(origin: string, args: Record<string, unknown>) {
  const reader = args.readerAddress;
  if (!isAddress(reader)) {
    return toolError("INVALID_PARAM: readerAddress (0x address) is required — receivables are two-party reads (issuer or debtor).", { code: "INVALID_PARAM" });
  }
  const invoiceId = requireInvoiceId(args);
  if (!invoiceId) return toolError("INVALID_PARAM: invoiceId is required.", { code: "INVALID_PARAM" });
  const out = await api<Record<string, unknown>>(origin, `/v1/invoices/${encodeURIComponent(invoiceId)}/receivable`, {
    bearer: reader,
  });
  const result = {
    ...out,
    _caveats: [
      "status is a PURE FOLD over the append-only event list — never stored, recomputed at read time.",
      "lateFeeAccrued is the locked NON-COMPOUNDING read-time accrual on outstanding - disputed — a computed number for reporting, NEVER a balance.",
    ],
  };
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result };
}

/* ------------------------------------------------------------------ */
/* Tool descriptors (annotations + input schemas from schema v0.1.1)   */
/* ------------------------------------------------------------------ */

const CHAIN_INPUT = {
  description:
    "App-chain label (LIVE: ethereum|arbitrum|base|robinhood|mantle|ink|xlayer|unichain — DORMANT, not Phase 1: taiko|bsc|polygon) or EIP-155 number (production ids 1/42161/8453/5000/57073/196/130, robinhood testnet id 46630, dormant 167000/56/137, or the label-bearing canonical testnet ids 11155111/421614/84532/46630/5003/763373/1952/1301).",
  anyOf: [
    { enum: ["ethereum", "arbitrum", "base", "robinhood", "mantle", "ink", "xlayer", "unichain", "taiko", "bsc", "polygon"] },
    {
      type: "integer",
      enum: [1, 42161, 8453, 5000, 57073, 196, 130, 46630, 167000, 56, 137, 11155111, 421614, 84532, 5003, 763373, 1952, 1301],
    },
  ],
};

const TOOLS = [
  {
    name: "skia_layer_info",
    title: "Skia layer info",
    description:
      "Live deployment + capability facts: the two layers (sovereign Tor Core free / cleartext edge x402), supported chains in BOTH namespaces (app labels with mainnet EIP-155 ids + the seven-chain canonical testnet matrix with real EIP-155 ids incl. xlayer-testnet=1952), supported tokens, the active settlement network (real chainId for the EIP-712 domain), ERC-4337 stack, operational wallets, and the signed builder attestation. Call FIRST, then skia_registry for asset facts (capital states, yield, exit windows).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_get_quote",
    title: "Get a firm quote",
    description:
      "Firm stable-to-stable quote: quoteId, amountOut, rate, dynamicFeeApplied (e.g. \"17.71 bps\"), tier, expiry, and signedOrder — a FULLY SIGNED EIP-712 maker order (SwapERC20 v4, signatureType 0). Frontrun-resistant: when takerAddress is provided the order is bound to the taker at signature time; without it senderWallet is 0x0 (permissionless). quoteId expires (~2 min). NOTE: maker inventory provisioning may faucet mock tokens on-chain on shortage — conditional side effects on the settlement network.",
    inputSchema: {
      type: "object",
      properties: {
        chainId: CHAIN_INPUT,
        tokenIn: {
          type: "string",
          description:
            "Token the taker SELLS: symbol (case-insensitive) or known token address. Spec tokens: LUSD, PYUSD, USDS, USDC, USDT, GHO, DAI (only USDC/DAI deployed as mocks on testnet).",
        },
        tokenOut: { type: "string", description: "Token the taker BUYS. Must differ from tokenIn." },
        amountIn: { type: "string", description: "Decimal string, e.g. \"100\"." },
        takerAddress: { type: "string", description: "Optional taker wallet (0x…). Binds senderWallet at signature time (recommended)." },
        expiry: { type: "string", description: "Optional ISO date-time ceiling." },
      },
      required: ["chainId", "tokenIn", "tokenOut", "amountIn"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_commitment_hash",
    title: "Compute commitment hash",
    description:
      "Derive keccak256(abi.encodePacked(address,address,uint256,address,address,uint256,bytes32,uint256)) exactly as the live commit endpoint verifies it. Tokens: symbols or addresses; expiry: ISO or unix seconds. For local verification before committing.",
    inputSchema: {
      type: "object",
      properties: {
        signerWallet: { type: "string" },
        signerToken: { type: "string" },
        signerAmount: { type: "string", description: "uint256 base units." },
        senderWallet: { type: "string" },
        senderToken: { type: "string" },
        senderAmount: { type: "string", description: "uint256 base units." },
        commitmentExpiry: { type: "string" },
        commitNonce: { type: "string", description: "Optional; normalized to bytes32." },
        chainId: CHAIN_INPUT,
      },
      required: ["signerWallet", "signerToken", "signerAmount", "senderWallet", "senderToken", "senderAmount", "commitmentExpiry"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_commit",
    title: "Commit to a quote (phase 1/2)",
    description:
      "Commit phase: locks the quoted terms behind a verified commitment hash (frontrun-resistant: terms bound before broadcast). The server derives the hash from the quote's signed order — supply quoteId + takerAddress only. Retry behavior: BEST-EFFORT idempotent per (quoteId, taker) — retries return the existing commitId (deduplicated: true); different nonces create harmless expiring duplicates. revealDeadline == commitmentExpiry exactly.",
    inputSchema: {
      type: "object",
      properties: {
        quoteId: { type: "string" },
        takerAddress: {
          type: "string",
          description:
            "Taker wallet (0x…); must equal the signed order's senderWallet when taker-bound. Forwarded as bearer (address-as-identity, testnet).",
        },
        commitNonce: { type: "string", description: "Optional bytes32 anti-replay value; derived when omitted." },
        commitmentExpiry: { type: "string", description: "Optional ISO date-time; defaults to the quote expiry." },
      },
      required: ["quoteId", "takerAddress"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_reveal",
    title: "Reveal and settle (phase 2/2)",
    description:
      "Reveal phase — SINGLE-SHOT, NOT IDEMPOTENT. Settles the committed order: a REAL SwapERC20 swap()/swapAnySender() transaction from the taker's server-custodial key on the chain-backed label (txHash receipt-verified before return); DB-simulated (onChain:false) on non-backed labels. Duplicate reveal → ALREADY_REVEALED, never re-executes. Replay safety = the on-chain order nonce (NOT an idempotency key). If a response is lost, check skia_order_status instead of re-revealing.",
    inputSchema: {
      type: "object",
      properties: {
        commitId: { type: "string" },
        takerAddress: { type: "string", description: "Must equal the order's senderWallet (msg.sender at settlement)." },
      },
      required: ["commitId", "takerAddress"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_swap",
    title: "One-shot swap (commit + reveal, retry-safe)",
    description:
      "Orchestrated commit → reveal from an existing quoteId. Retry-safe at the MCP layer: the receipt is cached per (quoteId, taker) — a repeated call after success returns the SAME result (no double settlement). Frontrun-resistant by construction.",
    inputSchema: {
      type: "object",
      properties: {
        quoteId: { type: "string" },
        takerAddress: {
          type: "string",
          description: "Taker wallet (0x…); must be a registered server-custodial testnet wallet for on-chain settlement on the backed chain.",
        },
      },
      required: ["quoteId", "takerAddress"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_sponsored_swap",
    title: "Gasless 4337 swap (commit + reveal, sponsored)",
    description:
      "ERC-4337 path (requires a smart-wallet taker): settlement runs INSIDE the SkiaAccount as ONE UserOperation via canonical EntryPoint v0.7, gas paid by SkiaPaymaster (taker holds zero gas). Frontrun-resistant; retry-safe like skia_swap. STATUS (reconciled on-chain via getDepositInfo): paymaster EP deposits unfunded on 6/7 chains — ethereum-sepolia holds the 0.005 ETH Task-30 test deposit (unstaked); staking 0/7. Calls fail with INSUFFICIENT_PAYMASTER_DEPOSIT until the sponsor funding run completes.",
    inputSchema: {
      type: "object",
      properties: {
        quoteId: { type: "string" },
        takerAddress: {
          type: "string",
          description: "SkiaAccount address; must be walletType 'smart' (else WALLET_NOT_SMART — use skia_swap for EOAs).",
        },
      },
      required: ["quoteId", "takerAddress"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_portfolio",
    title: "Wallet portfolio",
    description:
      "Full wallet summary: per-chain per-token balances (source 'on-chain' = chain truth via Multicall3 balanceOf; 'simulated' = DB-tracked), usdValue (DISPLAY-ONLY reference rates — mock tokens have zero USD value), tier, custody, and ERC-4337 facts for smart wallets.",
    inputSchema: {
      type: "object",
      properties: { address: { type: "string", description: "Wallet address (0x…)." } },
      required: ["address"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_tier_status",
    title: "Agent tier status",
    description:
      "Volume-tier status (self-service only). Bronze ≥ $100 / Silver ≥ $1k / Gold ≥ $10k 24h volume; rebates OFF until v1.8.0. Provenance: SERVER-COMPUTED, not operator-signed — volume grounded in receipt-verified settlements; audit rows (auditId + metricsSnapshot) via GET /api/tier/{agentId}/history. fraudScore/latencyScoreMs reserved (always 0).",
    inputSchema: {
      type: "object",
      properties: { agentId: { type: "string", description: "Agent wallet address (0x…). Self only." } },
      required: ["agentId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_order_status",
    title: "Order / trade history",
    description:
      "Last 50 settled trades for a wallet, newest first. Use INSTEAD of re-revealing after a lost response — settled orders appear here with txHash (explorerUrl when available; verifiable via eth_getTransactionReceipt).",
    inputSchema: {
      "type": "object",
      properties: { address: { type: "string", description: "Taker wallet address (0x…)." } },
      required: ["address"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_registry",
    title: "Capital State Registry (facts, not advice)",
    description:
      "Read-only asset/route registry (schema v0.1.0): six attested properties per asset — exposure, capitalState, backing, yield (integer bps, R5), control facts (who can freeze/pause/upgrade — never adjectives), reach, mechanics (a HARD settlement filter) — plus routes (executor, priceSource, time-anchored latencySeconds, exitQueueDelaySeconds, RA-6 capacity bounds) keyed by (chainId, symbol). FACTS, NOT ADVICE: no recommendation surface; quotes remain the only executable numbers. Gated routes appear with executableNow:false — reads never gate, 501 PHASE_GATED lives on execution paths. Fixture provenance is in-row: 4626 vault rows (MOCKYUSD/MOCKSTKUSD) carry compiled-artifact pins until deterministic deploy. Attestation envelope: RFC 8785 (JCS) payloadHash + required validUntil; signer/signature null in keyless dev posture.",
    inputSchema: {
      type: "object",
      properties: {
        chainId: CHAIN_INPUT,
        symbol: { type: "string", description: "Uppercase symbol filter, e.g. USDC | MOCKYUSD | MOCKSTKUSD." },
        exposure: { type: "string", enum: ["USD", "EUR", "BTC", "ETH"], description: "What the asset tracks." },
        capitalState: { type: "string", enum: ["IDLE", "YIELD_ACCRUING", "STAKED", "WRAPPED"], description: "How capital is deployed." },
        includeGated: { type: "boolean", description: "Include phase-gated routes (default true — visibility without executability)." },
        includeDeprecated: { type: "boolean", description: "Include deprecated rows (default false; rows are marked, never removed)." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },

  /* ------------------------- invoice family (work order step 4) --------- */
  /* The five names are LOCKED verbatim in docs/release-notes-v0.4.7.md    */
  /* (§6.4 of the change record): issue_invoice, acknowledge_invoice,      */
  /* pay_invoice, dispute_invoice, get_receivable. They proxy the live /v1 */
  /* endpoints — the seven-path REST surface is the substrate; the MCP     */
  /* surface never forks settlement logic.                                 */
  {
    name: "issue_invoice",
    title: "Issue an invoice (issuer-signed InvoiceClaim; the R-4 gate runs here)",
    description:
      "Issue a forward-contract invoice: the ISSUER submits its own EIP-712 InvoiceClaim (D-INV-1 domain: name 'Skia InvoiceClaim', version '1', chainId = settleChainId, verifyingContract = the pinned SwapERC20 — anchor the signature to the rail where the claim resolves) + the 65-byte issuerSignature. Returns the canonical claimHash (keccak256 over the claim's EIP-712 digest input — every countersignature references it) and the pure-fold Receivable. Idempotent by claimHash for the SAME claim; a different claim on the same invoiceId is 409. ACTIVE-CHAIN RULE: Phase 1 operates ONE active settlement chain — a foreign settleChainId is refused 400 INVOICE_CHAIN_NOT_ACTIVE. ISSUANCE GATE (R-4, LIVE): the registry-encoded jurisdictionRestrictions on the claim currency are consumed by the application-layer gate — overlap with the issuer-declared counterpartyJurisdictions (or an absent declaration on a restricted currency) refuses 422 INVOICE_JURISDICTION_RESTRICTED; absent metadata / registry failure allow + restrictionCheck 'no-attestation'; provenance past the governance cadence allow + 'stale'. restrictionCheck is ALWAYS in the response — degradation is loud, never a silent misfire; the registry stays declarative (ENCODES, does NOT ENFORCE).",
    inputSchema: {
      type: "object",
      properties: {
        issuerAddress: { type: "string", description: "The issuer/creditor wallet (0x…) — forwarded as the bearer; must equal claim.issuer." },
        claim: {
          type: "object",
          description:
            "The 13-member InvoiceClaim: invoiceId (issuer-supplied, globally unique), issuer, debtor, amount (ATOMIC UNITS uint256 string — integer money math, floats never touch money), currency (registry-attested symbol on settleChainId), settleChainId (EIP-155 numeric — PART of the D-INV-1 domain), issuedAt, dueAt (unix SECONDS, never block numbers — two-clocks rule), gracePeriodSeconds, lateFeeBpsPerDay (0..10000, a validation guard), feeBearer (debtor|issuer — PRICING TERM only), memo, externalRef.",
          additionalProperties: true,
        },
        issuerSignature: { type: "string", description: "65-byte r||s||v EIP-712 signature over the claim digest (D-INV-1); MUST recover to claim.issuer." },
        counterpartyJurisdictions: { type: "array", items: { type: "string" }, description: "Optional — the counterparties' (issuer + debtor) ISO-3166 alpha-2 codes, ISSUER-DECLARED at ISSUE. REQUIRED by the R-4 gate when the currency's registry row carries jurisdictionRestrictions (an absent declaration on a restricted currency refuses 422); ignored (flagged no-attestation) when the currency is unrestricted." },
      },
      required: ["issuerAddress", "claim", "issuerSignature"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "acknowledge_invoice",
    title: "Acknowledge or reject an invoice (debtor countersignature)",
    description:
      "The DEBTOR countersigns the SAME InvoiceClaim digest the issuer signed (one-pattern rule: NO second EIP-712 type — the countersignature IS the ack). decision \"acknowledge\" = THE CREDIT MOMENT: the fold moves to ACKNOWLEDGED — an acknowledged invoice IS a receivable. decision \"reject\" records terminal REJECTED (authenticated, so the issuer sees a reputation signal instead of silence). DISCLOSED ledger-trust boundary: the decision word is ledger-recorded and NOT covered by the countersignature (the signature proves the debtor saw and signed the claim; Phase 2 binds decisions into signed structs). State guards: ack/reject from a terminal state is 409 INVOICE_STATE_INVALID.",
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string", description: "The issued invoice's id." },
        debtorAddress: { type: "string", description: "The debtor wallet (0x…) — forwarded as the bearer; must be claim.debtor." },
        decision: { type: "string", enum: ["acknowledge", "reject"], description: "The decision word (ledger-recorded; the disclosed Phase-1 boundary)." },
        debtorSignature: { type: "string", description: "65-byte countersignature over the SAME claim digest (D-INV-1); MUST recover to claim.debtor." },
      },
      required: ["invoiceId", "debtorAddress", "decision", "debtorSignature"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "pay_invoice",
    title: "Pay an invoice (payment intent -> 10-minute Order template)",
    description:
      "Create a payment intent as the DEBTOR: ONE PaymentAttempt (1->N mapping) + an UNSIGNED 10-minute SwapERC20 Order template (expiry = mint + 600 — the settlement-liveness clock, DISTINCT from the claim's dueAt; signer = the debtor, sender = the creditor, nonce = the attempt's FRESH nonce — never reused, R-2). Sign the template with the debtor's key and settle through the EXISTING commit/reveal lanes; the reveal's Swap event receipts the attempt (RECEIPTED) and binds the five-way mapping invoiceId <-> attempt <-> nonce <-> txHash <-> chainId. IDEMPOTENCY (R-1): pass idempotencyKey to make retries return the SAME attempt — a network retry never burns a second nonce; same key + different payload = 409 INVOICE_IDEMPOTENCY_CONFLICT; a key on a FAILED/EXPIRED attempt replays the SAME terminal record and NEVER re-executes (a key never resurrects) — omit the key for a NEW attempt (next attemptSeq + fresh nonce). templateId swap-sponsored is 501 PHASE_GATED in Phase 1.",
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string", description: "The invoice to pay." },
        debtorAddress: { type: "string", description: "The debtor wallet (0x…) — forwarded as the bearer; only the debtor creates payment intents." },
        templateId: { type: "string", enum: ["swap-direct", "swap-convert", "swap-sponsored"], description: "swap-direct: pay in the invoice currency. swap-convert: pay in paymentCurrency (the desk quotes the conversion, maxHops 1). swap-sponsored: Phase 2 (501 now)." },
        paymentCurrency: { type: "string", description: "swap-convert only — the currency the debtor actually pays (the day-one multi-currency settlement metric reads this)." },
        amount: { type: "string", description: "Optional PARTIAL payment target (round-13 amount law): invoice-currency atomic units, > 0 and <= outstanding at intent creation (else 400 INVOICE_AMOUNT_INVALID); omitted = the full outstanding. The attempt pins this target — replays return the same template (R-1)." },
        idempotencyKey: { type: "string", description: "Optional Idempotency-Key (per-invoice scope): retries with the SAME key return the SAME attempt. Omit for a NEW attempt." },
      },
      required: ["invoiceId", "debtorAddress", "templateId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "dispute_invoice",
    title: "Dispute an invoice (partial disputes allowed)",
    description:
      "The DEBTOR countersigns the claim digest to open a dispute: disputedAmount (<= outstanding — partial disputes allowed; a new dispute SUPERSEDES the open one — replace, never sum) and optional reason (<= 512 chars, free text — NOT a negotiation transcript; that protocol is Phase 2) are ledger-recorded — the disclosed Phase-1 ledger-trust boundary. A dispute is a FLAG on the remainder, NOT a payment blocker: payments still settle against the undisputed remainder and the late fee accrues on outstanding - disputed. Closure is DERIVED, never posted: a credit note covering the disputed amount (or full settlement) appends a RESOLVE event automatically.",
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string", description: "The invoice to dispute." },
        debtorAddress: { type: "string", description: "The debtor wallet (0x…) — forwarded as the bearer." },
        disputedAmount: { type: "string", description: "Atomic units (uint256 decimal string); <= outstanding; SUPERSEDES any open dispute." },
        reason: { type: "string", description: "Optional free text (<= 512 chars); NOT a negotiation transcript (Phase 2)." },
        debtorSignature: { type: "string", description: "65-byte countersignature over the claim digest (D-INV-1); MUST recover to claim.debtor." },
      },
      required: ["invoiceId", "debtorAddress", "disputedAmount", "debtorSignature"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "get_receivable",
    title: "Read one receivable (pure fold — status never stored)",
    description:
      "The fold view of ONE invoice (issuer or debtor read): faceAmount, outstanding, paidToDate, creditedToDate, openDisputedAmount, overdue, lateFeeAccrued, surplus, status, and the full append-only event list — the audit trail is first-class. STATUS IS NEVER STORED: it is a pure fold over the events, recomputed at read time (property-tested: no unreachable states). Money arithmetic is integer atomic-unit math; lateFeeAccrued is the locked NON-COMPOUNDING read-time accrual on outstanding - disputed — a computed number for reporting, NEVER a balance. Pair with issue_invoice/acknowledge_invoice/pay_invoice for the full lifecycle; listReceivables (GET /v1/receivables) is the paginated book.",
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string", description: "The invoice to read." },
        readerAddress: { type: "string", description: "The reader wallet (0x…) — must be the invoice's issuer or debtor (two-party reads)." },
      },
      required: ["invoiceId", "readerAddress"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
];

/* ------------------------------------------------------------------ */
/* Resources + prompts                                                 */
/* ------------------------------------------------------------------ */

const RESOURCES = [
  {
    uri: "skia://supported-tokens",
    name: "Supported tokens",
    description: "Live supported-token list + deployed mock contracts on the active settlement network.",
    mimeType: "application/json",
  },
  {
    uri: "skia://deployment-registry",
    name: "Deployment registry (live x-testnet block)",
    description:
      "Active settlement network (EIP-155 chainId, RPC, explorer), contracts, five-role wallets, deterministic CREATE2 topology, ERC-4337 stack, seven-chain canonical matrix (xlayer-testnet=1952), real-vs-simulated disclosure, custody warning.",
    mimeType: "application/json",
  },
];

async function readResource(origin: string, uri: string) {
  const info = await fetchLayerInfo(origin);
  if (!info) {
    throw new UpstreamError(503, {
      code: "REGISTRY_UNAVAILABLE",
      message: "layer-info unavailable — settlement registry could not be loaded.",
    });
  }
  if (uri === "skia://supported-tokens") {
    const mocks = Object.entries(info.xTestnet?.contracts ?? {})
      .filter(([k]) => k !== "SwapERC20")
      .map(([symbol, v]) => ({ symbol, address: v.address, decimals: v.decimals ?? null, note: v.note }));
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              specTokens: info.supportedTokens,
              deployedMocksOnActiveNetwork: mocks,
              activeSettlementNetwork: info.xTestnet?.settlementNetwork ?? null,
              note: "Only USDC and DAI have deployed mock contracts; other spec tokens quote but cannot settle on-chain until deployed.",
            },
            null,
            2
          ),
        },
      ],
    };
  }
  if (uri === "skia://deployment-registry") {
    const xt = info.xTestnet;
    if (!xt) throw new UpstreamError(503, { code: "REGISTRY_UNAVAILABLE", message: "x-testnet block unavailable." });
    return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(xt, null, 2) }] };
  }
  throw new UpstreamError(404, { code: "RESOURCE_NOT_FOUND", message: `Unknown resource: ${uri}` });
}

function guidedSwapPrompt(args: Record<string, string | undefined>) {
  const taker = args.takerAddress ?? "<taker address 0x…>";
  const chain = args.chainId ?? "arbitrum (or an EIP-155 number — 421614 resolves here)";
  const tokenIn = args.tokenIn ?? "USDC";
  const tokenOut = args.tokenOut ?? "DAI";
  const amountIn = args.amountIn ?? "100";
  const text = [
    "# Skia guided swap (frontrun-resistant, commit/reveal)",
    "",
    `Taker: ${taker}`,
    `Chain: ${chain} — the chain-backed app label follows the ACTIVE settlement network; verify the real EIP-155 settlementChainId via skia_layer_info (the label namespace carries mainnet ids; settlement is testnet).`,
    `Terms: sell ${amountIn} ${tokenIn} for ${tokenOut}.`,
    "",
    "## Steps",
    `1. skia_get_quote { chainId, tokenIn: "${tokenIn}", tokenOut: "${tokenOut}", amountIn: "${amountIn}", takerAddress: "${taker}" } — binds the signed order to the taker AT SIGNATURE TIME (frontrun-resistant). Note expiry + settlementChainId.`,
    `2. skia_commit { quoteId, takerAddress: "${taker}" } — the server derives the commitment hash; safe to retry (deduplicated per quoteId).`,
    `3. skia_reveal { commitId, takerAddress: "${taker}" } — SINGLE-SHOT. Settles via real SwapERC20 (onChain: true, receipt-verified txHash) on the backed chain; DB-simulated elsewhere. NEVER re-reveal after a lost response — use skia_order_status.`,
    "   (Simpler: skia_swap { quoteId, takerAddress } runs steps 2–3 and is retry-safe via cached receipts.)",
    `4. skia_order_status { address: "${taker}" } — verify the settled order + txHash; check skia_portfolio for balances.`,
    "",
    "## Honest constraints",
    "- Taker must be a registered server-custodial testnet wallet for on-chain settlement; smart (ERC-4337) wallets settle gasless via SkiaPaymaster — but paymaster deposits are UNFUNDED right now (INSUFFICIENT_PAYMASTER_DEPOSIT until ops completes the funding run).",
    "- Reveal is NOT idempotent: replay safety comes from the on-chain order nonce.",
    "- TESTNET: mock tokens have zero USD value; usdValue fields are display-only.",
    "- The taker's sell-token balance must cover the order (faucet via the wallet API if needed).",
  ].join("\n");
  return {
    description: "Step-by-step frontrun-resistant swap through Skia's commit/reveal settlement.",
    messages: [{ role: "user" as const, content: { type: "text" as const, text } }],
  };
}

const PROMPTS = [
  {
    name: "skia-guided-swap",
    title: "Guided Skia swap",
    description: "Step-by-step walkthrough for executing a frontrun-resistant stable swap through commit/reveal.",
    arguments: [
      { name: "takerAddress", description: "The taker wallet address (0x…).", required: true },
      { name: "chainId", description: "App-chain label or EIP-155 number.", required: false },
      { name: "tokenIn", description: "Token to sell (symbol or address).", required: false },
      { name: "tokenOut", description: "Token to buy (symbol or address).", required: false },
      { name: "amountIn", description: "Decimal string amount to sell.", required: false },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* JSON-RPC dispatch (MCP Streamable HTTP, stateless)                  */
/* ------------------------------------------------------------------ */

function rpcError(id: unknown, code: number, message: string, data?: unknown) {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

async function dispatch(origin: string, msg: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const { id, method, params } = msg as { id?: unknown; method?: string; params?: Record<string, unknown> };
  const isNotification = id === undefined || id === null;
  try {
    switch (method) {
      case "initialize": {
        const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : LATEST_PROTOCOL_VERSION;
        const version = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: version,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: { name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION },
            instructions:
              "Skia multi-chain stable settlement over MCP. Typical flow: skia_layer_info (discover the active settlement chain + real EIP-155 id) → skia_get_quote (taker-bound signed order) → skia_commit → skia_reveal (SINGLE-SHOT) — or skia_swap for the retry-safe one-shot. chainId accepts app labels OR EIP-155 numbers; outputs carry settlementChainId (the value inside the EIP-712 domain). Reveal is NOT idempotent: after a lost response check skia_order_status, never re-reveal. INVOICE FAMILY (v0.2.0 — work order step 4): issue_invoice → acknowledge_invoice (the debtor countersigns the SAME claim digest — the credit moment) → pay_invoice (10-minute Order template; settle via the existing commit/reveal lanes) → get_receivable (pure-fold status, never stored); dispute_invoice opens a partial dispute that never blocks payment. Invoice tools proxy the live /v1 REST surface — same substrate, no forked settlement logic.",
          },
        };
      }
      case "notifications/initialized":
      case "notifications/cancelled":
        return null; // notification — no response body
      case "ping":
        return { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
      case "tools/call": {
        const name = typeof params?.name === "string" ? params.name : "";
        const args = (params?.arguments ?? {}) as Record<string, unknown>;
        let result: Record<string, unknown>;
        switch (name) {
          case "skia_layer_info":
            result = await toolLayerInfo(origin);
            break;
          case "skia_get_quote":
            result = await toolGetQuote(origin, args);
            break;
          case "skia_commitment_hash":
            result = await toolCommitmentHash(origin, args);
            break;
          case "skia_commit":
            result = await toolCommit(origin, args);
            break;
          case "skia_reveal":
            result = await toolReveal(origin, args);
            break;
          case "skia_swap":
            result = await orchestrateSwap(origin, args, false);
            break;
          case "skia_sponsored_swap":
            result = await orchestrateSwap(origin, args, true);
            break;
          case "skia_portfolio":
            result = await toolPortfolio(origin, args);
            break;
          case "skia_tier_status":
            result = await toolTierStatus(origin, args);
            break;
          case "skia_order_status":
            result = await toolOrderStatus(origin, args);
            break;
          case "skia_registry":
            result = await toolRegistry(origin, args);
            break;
          /* invoice family (work order step 4) — the five locked names */
          case "issue_invoice":
            result = await toolIssueInvoice(origin, args);
            break;
          case "acknowledge_invoice":
            result = await toolAcknowledgeInvoice(origin, args);
            break;
          case "pay_invoice":
            result = await toolPayInvoice(origin, args);
            break;
          case "dispute_invoice":
            result = await toolDisputeInvoice(origin, args);
            break;
          case "get_receivable":
            result = await toolGetReceivable(origin, args);
            break;
          default:
            return rpcError(id, -32602, `Unknown tool: ${name}`);
        }
        return { jsonrpc: "2.0", id, result };
      }
      case "resources/list":
        return { jsonrpc: "2.0", id, result: { resources: RESOURCES } };
      case "resources/read": {
        const uri = typeof params?.uri === "string" ? params.uri : "";
        const contents = await readResource(origin, uri);
        return { jsonrpc: "2.0", id, result: contents };
      }
      case "prompts/list":
        return { jsonrpc: "2.0", id, result: { prompts: PROMPTS } };
      case "prompts/get": {
        const name = typeof params?.name === "string" ? params.name : "";
        if (name !== "skia-guided-swap") return rpcError(id, -32602, `Unknown prompt: ${name}`);
        const args = (params?.arguments ?? {}) as Record<string, string | undefined>;
        return { jsonrpc: "2.0", id, result: guidedSwapPrompt(args) };
      }
      default:
        return isNotification ? null : rpcError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    if (isNotification) return null;
    if (err instanceof UpstreamError) {
      return rpcError(id, -32000, err.body?.code ?? `HTTP_${err.status}`, {
        httpStatus: err.status,
        message: err.body?.message ?? err.message,
        ...(err.body?.retryable !== undefined ? { retryable: err.body.retryable } : {}),
      });
    }
    return rpcError(id, -32603, err instanceof Error ? err.message : "Internal error");
  }
}

export async function POST(req: NextRequest) {
  let msg: Record<string, unknown> | null = null;
  try {
    msg = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(rpcError(null, -32700, "Parse error"), { status: 400 });
  }
  if (Array.isArray(msg)) {
    return NextResponse.json(rpcError(null, -32600, "JSON-RPC batching is not supported by this server."), { status: 400 });
  }
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return NextResponse.json(rpcError(null, -32600, "Invalid Request: expected a JSON-RPC 2.0 message."), { status: 400 });
  }
  const result = await dispatch(req.nextUrl.origin, msg);
  if (!result) return new NextResponse(null, { status: 202 });
  return NextResponse.json(result);
}

export async function GET() {
  // Stateless server: no SSE stream to subscribe to (allowed by spec → 405).
  return NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code: -32000, message: "SSE streaming not offered; POST JSON-RPC messages to this endpoint." } },
    { status: 405 }
  );
}

export async function DELETE() {
  // Stateless server: no session to terminate.
  return new NextResponse(null, { status: 405 });
}
