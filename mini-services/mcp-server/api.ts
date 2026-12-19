/**
 * api.ts — Skia Agentic Quote API client + tool handlers for skia-mcp v0.2.0.
 *
 * Design rules (inherited from the review chain):
 *  - THIN, HONEST PROXY: every handler maps 1:1 onto the live Next.js API
 *    (src/app/api/*). Nothing is invented; anything the API does not provide
 *    is labeled, not faked.
 *  - AMOUNTS ARE STRINGS. uint256 fields stay base-unit strings end to end.
 *  - AUTH: testnet bearer = address-as-identity (simulated ethSigAuth; the API
 *    message says exactly that). The server authenticates AS the agent's
 *    walletAddress/agentId. This is a TESTNET posture and is labeled as such.
 *  - STATE: the server persists its own commit registry (data/state.json) so
 *    commit is idempotent and crash-resume works via skia_order_status.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SERVER_INFO } from "./schema.ts";
// The MCP check_order tool is BACKED BY THE SDK dryRun helper (one pass with the
// MCP regen per docs/ops/kimi-round3-triage.md §3 — "skia_check_order tool
// backed by the SDK dryRun"). Relative import keeps the mini-service
// self-contained while the implementation lives in ONE place:
// packages/skia-sdk/src/dry-run.ts (viem resolves from the repo root).
import { dryRunOrder, DRY_RUN_CHAIN_LABELS } from "../../packages/skia-sdk/src/dry-run.ts";
import type { AirSwapOrder } from "../../packages/skia-sdk/src/types.ts";

const SKIA_API_BASE = process.env.SKIA_API_BASE ?? "http://127.0.0.1:3000/api";
const DATA_DIR = path.join(import.meta.dir, "data");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const LAYER_INFO_TTL_MS = 60_000;
const HTTP_TIMEOUT_MS = 30_000;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/** Quote-plane resolver: EIP-155 id -> app-chain label the API accepts. */
const CHAIN_RESOLVER: Record<number, string> = {
  1: "ethereum",
  42161: "arbitrum",
  8453: "base",
  167000: "taiko",
  56: "bsc",
  137: "polygon",
};

/** Structured, agent-readable tool error (surfaced as isError content). */
export class SkiaToolError extends Error {
  constructor(
    readonly code: string,
    readonly message: string,
    readonly retryable: boolean,
    readonly guidance: string,
    readonly httpStatus: number = 0,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// State store (commit idempotency + crash-resume)
// ---------------------------------------------------------------------------

interface CommitRecord {
  commitId: string;
  quoteId: string | null;
  senderWallet: string;
  chainLabel: string;
  chainIdNumeric: number;
  commitmentHash: string;
  commitNonce: string;
  revealDeadline: string;
  status: "committed" | "revealed" | "expired";
  createdAt: string;
  order: Record<string, unknown>; // exact 11-field AirSwapOrder for /reveal
  orderId?: string;
  txHash?: string;
}

interface WalletRecord {
  address: string;
  walletType: "eoa" | "smart";
  label?: string;
  createdAt: string;
}

interface McpState {
  commits: Record<string, CommitRecord>;
  dedupe: Record<string, string>;
  wallets: Record<string, WalletRecord>;
}

let stateCache: McpState | null = null;

function loadState(): McpState {
  if (stateCache) return stateCache;
  try {
    stateCache = JSON.parse(readFileSync(STATE_FILE, "utf8")) as McpState;
  } catch {
    stateCache = { commits: {}, dedupe: {}, wallets: {} };
  }
  return stateCache!;
}

function persistState(): void {
  if (!stateCache) return;
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STATE_FILE}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(stateCache, null, 2));
    renameSync(tmp, STATE_FILE);
  } catch (err) {
    console.error("[skia-mcp] state persist failed:", err);
  }
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Quote-plane label -> EIP-155 numeric id (null when off-plane). */
function numericForLabel(label: string): number | null {
  const entry = Object.entries(CHAIN_RESOLVER).find(([, l]) => l === label);
  return entry ? Number(entry[0]) : null;
}

// ---------------------------------------------------------------------------
// HTTP client
// ---------------------------------------------------------------------------

interface SkiaResponse<T = unknown> {
  status: number;
  ok: boolean;
  headers: Headers;
  body: T | null;
  raw: string;
}

async function skiaFetch<T>(
  pathName: string,
  init?: { method?: string; body?: unknown; bearer?: string; timeoutMs?: number }
): Promise<SkiaResponse<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init?.timeoutMs ?? HTTP_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (init?.bearer) headers.Authorization = `Bearer ${init.bearer}`;
    const res = await fetch(`${SKIA_API_BASE}${pathName}`, {
      method: init?.method ?? "GET",
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    const raw = await res.text();
    let body: T | null = null;
    try {
      body = raw ? (JSON.parse(raw) as T) : null;
    } catch {
      body = null;
    }
    return { status: res.status, ok: res.ok, headers: res.headers, body, raw };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new SkiaToolError(
      "UPSTREAM_UNREACHABLE",
      `Skia API unreachable at ${SKIA_API_BASE}${pathName}: ${msg}`,
      true,
      "The Skia API is temporarily unreachable. Retry after a short backoff.",
      0
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Map a non-2xx API error body (QuoteError taxonomy) into SkiaToolError. */
async function expectOk<T>(res: SkiaResponse<T>, fallbackGuidance: string): Promise<T> {
  if (res.ok && res.body !== null) return res.body;
  const err = (res.body ?? {}) as { code?: string; message?: string; retryable?: boolean; details?: Record<string, unknown> };
  const code = err.code ?? (res.status === 0 ? "UPSTREAM_UNREACHABLE" : `HTTP_${res.status}`);
  const message = err.message ?? res.raw.slice(0, 400) ?? "Upstream error with no body.";
  throw new SkiaToolError(
    code,
    message,
    err.retryable ?? (res.status === 429 || res.status === 503),
    fallbackGuidance,
    res.status,
    err.details
  );
}

// ---------------------------------------------------------------------------
// Layer-info cache + chain resolution
// ---------------------------------------------------------------------------

interface LayerInfoPayload {
  layers: { name: string; "x-deployment-layer": string; "x-monetization-model": string; rateLimitPolicy: string }[];
  supportedChains: { name: string; chainIdNumeric: number }[];
  supportedTokens: string[];
  xTestnet?: {
    settlementNetwork?: { key: string; chainIdNumeric: number; rpc: string; explorer: string | null; deployedAt: string; registrySource: string };
    canonicalSet?: {
      release: string;
      canonicalAddresses: { factory: string; swapErc20: string; paymaster: string | null };
      chains: { key: string; chainId: number; nativeSymbol: string; explorer: string | null; swapErc20: string; paymaster: string | null; registryTxHashesCaptured: boolean }[];
    };
    erc4337?: { entryPoint: { address: string; kind: string }; paymaster: { address: string } };
    real?: string[];
    simulated?: string[];
    custodyWarning?: string;
  };
  signedBuilderMessage: {
    message: string;
    signature: string;
    verificationHint: { builderWallet: string; nostrPubkey: string; ipfsCid: string; torOnionHash: string; validUntil: string };
  };
}

let layerInfoCache: { at: number; data: LayerInfoPayload } | null = null;

export async function getLayerInfo(force = false): Promise<LayerInfoPayload> {
  if (!force && layerInfoCache && Date.now() - layerInfoCache.at < LAYER_INFO_TTL_MS) {
    return layerInfoCache.data;
  }
  const res = await skiaFetch<LayerInfoPayload>("/layer-info");
  const data = await expectOk(res, "Layer metadata is unavailable; retry shortly.");
  layerInfoCache = { at: Date.now(), data };
  return data;
}

/** Resolve an EIP-155 quote-plane id to the API's chain label (validated live). */
async function resolveChainLabel(chainId: unknown): Promise<{ label: string; numeric: number }> {
  if (typeof chainId !== "number" || !Number.isInteger(chainId)) {
    throw new SkiaToolError(
      "INVALID_CHAIN_ID",
      `chainId must be an EIP-155 integer from skia_layer_info.supportedChains (got ${JSON.stringify(chainId)}).`,
      false,
      "Call skia_layer_info and use a chainIdNumeric value from supportedChains — e.g. 8453 (Base), 42161 (Arbitrum), 1 (Ethereum). Testnet deployment ids (11155111, 84532, 421614, 46630, 5003, 763373, 1952) belong to the DEPLOYMENT plane and are not quote inputs.",
      400
    );
  }
  const label = CHAIN_RESOLVER[chainId];
  if (!label) {
    const info = await getLayerInfo();
    const valid = info.supportedChains.map((c) => c.chainIdNumeric);
    throw new SkiaToolError(
      "UNSUPPORTED_CHAIN",
      `chainId ${chainId} is not on the quote plane.`,
      false,
      `Valid quote-plane chainIds (live): ${valid.join(", ")}. The seven testnet deployment ids live in skia_layer_info.testnetDeployments.`,
      400,
      { supportedChainIds: valid }
    );
  }
  // Live cross-check: the resolver must agree with what the API currently serves.
  const info = await getLayerInfo();
  const live = info.supportedChains.find((c) => c.chainIdNumeric === chainId);
  if (!live) {
    throw new SkiaToolError(
      "CHAIN_NO_LONGER_SUPPORTED",
      `chainId ${chainId} (${label}) is no longer listed by the live API.`,
      false,
      `Live supportedChains: ${info.supportedChains.map((c) => c.chainIdNumeric).join(", ")}. Re-read skia_layer_info.`,
      400
    );
  }
  return { label, numeric: chainId };
}

function decimalString(value: unknown, field: string): string {
  const v = typeof value === "string" ? value.trim() : "";
  // SP-05 identical-predicate law: STRING-EXACT mirror of the server's
  // isValidDecimalAmount (src/lib/server/quote-math.ts) — a positive decimal
  // string, digits only, at most one dot, 1–77 integer digits, 1–36 fraction
  // digits, at least one nonzero digit. This surface now refuses exactly what
  // the API and SDK refuse (the old regex also passed "0"/"00.000" and
  // arbitrary-length integers — refused downstream) and the trimmed string is
  // forwarded BYTE-EXACT — no float normalization anywhere.
  if (!/^\d{1,77}(\.\d{1,36})?$/.test(v) || !/[1-9]/.test(v)) {
    throw new SkiaToolError(
      "INVALID_AMOUNT",
      `${field} must be a positive decimal STRING such as "100" or "0.0001" — never a JSON number, never exponent/bare-dot forms (float coercion corrupts token amounts).`,
      false,
      `Pass ${field} as a string: "100", "100.5", "0.0001".`,
      400
    );
  }
  return v;
}

function addressString(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(value.trim())) {
    throw new SkiaToolError("INVALID_ADDRESS", `${field} must be a 0x-prefixed 20-byte address.`, false, `Pass a valid EVM address for ${field}.`, 400);
  }
  return value.trim();
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

type ToolArgs = Record<string, unknown>;
type ToolResult = Record<string, unknown>;

const builderSchemeNote =
  "sha256-attestation (NOT ECDSA): signature = hex(sha256('skia-attestation:' + validUntil)) || hex(sha256('sig:' + validUntil)).slice(0, 66). builderWallet identifies the attesting operator (the relayer). Cryptographic operator-identity signatures (SIWE) land with API v1.7.0 — until then treat this as a transport-level attestation pinned by the deployment registry.";

/* ------------------------------ layer_info ------------------------------ */

async function toolLayerInfo(): Promise<ToolResult> {
  const info = await getLayerInfo(true);
  const xt = info.xTestnet;
  return {
    layers: info.layers.map((l) => ({
      name: l.name,
      deploymentLayer: l["x-deployment-layer"],
      monetizationModel: l["x-monetization-model"],
      rateLimitPolicy: l.rateLimitPolicy,
    })),
    supportedChains: info.supportedChains.map((c) => ({ chainId: c.chainIdNumeric, name: c.name })),
    settlementNetwork: xt?.settlementNetwork
      ? {
          key: xt.settlementNetwork.key,
          chainId: xt.settlementNetwork.chainIdNumeric,
          rpc: xt.settlementNetwork.rpc,
          explorer: xt.settlementNetwork.explorer,
          note: "The chain that actually settles quotes in the current runtime posture (see honesty labels).",
        }
      : null,
    testnetDeployments: xt?.canonicalSet?.chains ?? null,
    canonicalAddresses: xt?.canonicalSet?.canonicalAddresses ?? null,
    canonicalSetRelease: xt?.canonicalSet?.release ?? null,
    supportedTokens: info.supportedTokens,
    signedBuilderMessage: {
      message: info.signedBuilderMessage.message,
      signature: info.signedBuilderMessage.signature,
      verificationHint: { ...info.signedBuilderMessage.verificationHint, scheme: builderSchemeNote },
    },
    honesty: {
      real: xt?.real ?? [],
      simulated: xt?.simulated ?? [],
      custodyWarning: xt?.custodyWarning ?? "TESTNET — tokens have no value.",
    },
  };
}

/* ------------------------------- get_quote ------------------------------ */

async function toolGetQuote(args: ToolArgs): Promise<ToolResult> {
  const chain = await resolveChainLabel(args.chainId);
  const tokenIn = typeof args.tokenIn === "string" ? args.tokenIn.trim() : "";
  const tokenOut = typeof args.tokenOut === "string" ? args.tokenOut.trim() : "";
  const amountIn = decimalString(args.amountIn, "amountIn");
  const layer = args.layer === "edge" ? "edge" : "sovereign";
  const autoPay = args.autoPay === true;
  const walletAddress = args.walletAddress !== undefined && args.walletAddress !== null ? addressString(args.walletAddress, "walletAddress") : null;

  if (layer === "edge" && !walletAddress) {
    throw new SkiaToolError(
      "WALLET_REQUIRED_FOR_EDGE",
      "Edge-layer quotes are x402-correlated to the authenticated signer: walletAddress is required.",
      false,
      "Pass walletAddress (from skia_onboard), or use layer:'sovereign' (free).",
      400
    );
  }

  const request = { chainId: chain.label, tokenIn, tokenOut, amountIn };

  if (layer === "edge" && !autoPay) {
    // Surface the x402 paywall as structured data instead of auto-paying.
    const res = await skiaFetch<{ details?: { x402?: Record<string, unknown> } } & Record<string, unknown>>("/quote", {
      method: "POST",
      body: request,
      bearer: walletAddress!,
    });
    if (res.status === 402) {
      const x402 = res.body?.details?.x402 ?? null;
      throw new SkiaToolError(
        "PAYMENT_REQUIRED",
        "Edge-layer quotes require x402 payment (SIMULATED on testnet).",
        true,
        "Re-call with autoPay:true to let this server settle the payment and retry once (testnet: zero real value), or use layer:'sovereign' (free).",
        402,
        x402 ? { x402 } : undefined
      );
    }
    const body = await expectOk<Record<string, unknown>>(res, "Edge quote failed; see code.");
    return mapQuote(body, chain, layer, null);
  }

  if (layer === "edge" && autoPay) {
    // x402 loop: 402 -> confirm paymentId -> retry once. (Simulated settlement.)
    let res = await skiaFetch<Record<string, unknown>>("/quote", { method: "POST", body: request, bearer: walletAddress! });
    if (res.status === 402) {
      const x402 = (res.body as { details?: { x402?: { paymentId?: string } } } | null)?.details?.x402;
      const paymentId = x402?.paymentId;
      if (!paymentId) {
        throw new SkiaToolError("PAYMENT_REQUEST_MALFORMED", "402 response carried no x402.paymentId.", false, "Use layer:'sovereign' (free) and report this.", 502);
      }
      await expectOk(await skiaFetch("/payment/verify", { method: "POST", body: { paymentId }, bearer: walletAddress! }), "x402 payment verification failed.");
      res = await skiaFetch<Record<string, unknown>>("/quote", { method: "POST", body: request, bearer: walletAddress! });
    }
    const body = await expectOk<Record<string, unknown>>(res, "Edge quote failed after payment; see code.");
    const payment = (body as { payment?: Record<string, unknown> }).payment ?? null;
    return mapQuote(body, chain, layer, payment);
  }

  // Sovereign: free GET.
  const qs = new URLSearchParams({ chainId: chain.label, tokenIn, tokenOut, amountIn });
  const res = await skiaFetch<Record<string, unknown>>(`/quote?${qs.toString()}`, { bearer: walletAddress ?? undefined });
  const body = await expectOk<Record<string, unknown>>(res, "Quote unavailable; check tokens via skia_layer_info, or retry shortly.");
  return mapQuote(body, chain, layer, null);
}

function mapQuote(body: Record<string, unknown>, chain: { label: string; numeric: number }, layer: string, payment: Record<string, unknown> | null): ToolResult {
  const intent = body.unsignedIntent as Record<string, string | number> | undefined;
  if (!intent) {
    throw new SkiaToolError("QUOTE_MALFORMED", "Quote response carried no unsignedIntent (signed order).", false, "Report this — the API contract changed.", 502);
  }
  const settlementChainId = layerInfoCache?.data.xTestnet?.settlementNetwork?.chainIdNumeric ?? null;
  const senderWallet = String(intent.senderWallet);
  return {
    quoteId: body.quoteId,
    chainId: chain.numeric,
    chainLabel: chain.label,
    settlementChainId,
    tokenIn: body.tokenIn,
    tokenOut: body.tokenOut,
    amountIn: body.amountIn,
    amountOut: body.amountOut,
    rate: body.rate,
    dynamicFeeApplied: body.dynamicFeeApplied,
    tier: body.tier,
    expiry: body.expiry,
    layer,
    signedOrder: {
      nonce: intent.nonce,
      expiry: intent.expiry,
      signerWallet: intent.signerWallet,
      signerToken: intent.signerToken,
      signerAmount: intent.signerAmount,
      protocolFee: intent.protocolFee,
      senderWallet,
      senderToken: intent.senderToken,
      senderAmount: intent.senderAmount,
      signature: intent.makerSignature,
      signatureType: intent.signatureType,
    },
    permissionless: senderWallet.toLowerCase() === ZERO_ADDRESS,
    frontrunResistance: permissionlessNote(senderWallet),
    payment,
  };
}

function permissionlessNote(senderWallet: string): string {
  return senderWallet.toLowerCase() === ZERO_ADDRESS
    ? "PERMISSIONLESS order (senderWallet 0x0): any taker may reveal it. For taker-bound frontrun resistance, re-quote with walletAddress."
    : "Order is BOUND to the taker (senderWallet) at signature time — quote-sniping and relay frontrunning are excluded; the reveal tx itself still lands in a public mempool but cannot be substituted.";
}

/* -------------------------------- commit -------------------------------- */

async function toolCommit(args: ToolArgs): Promise<ToolResult> {
  const quote = args.quote as Record<string, unknown> | undefined;
  if (!quote || typeof quote !== "object") {
    throw new SkiaToolError("INVALID_QUOTE", "quote is required — pass the FULL skia_get_quote output object.", false, "Re-run skia_get_quote and pass its result unchanged.", 400);
  }
  const quoteId = typeof quote.quoteId === "string" ? quote.quoteId : null;
  const expiry = typeof quote.expiry === "string" ? quote.expiry : null;
  const chainNumeric = typeof quote.chainId === "number" ? quote.chainId : null;
  const order = quote.signedOrder as Record<string, string | number> | undefined;
  if (!order || !expiry || !chainNumeric) {
    throw new SkiaToolError("QUOTE_MALFORMED", "quote is missing quoteId/expiry/signedOrder — pass the unmodified skia_get_quote output.", false, "Re-run skia_get_quote.", 400);
  }
  const senderWallet = addressString(order.senderWallet, "quote.signedOrder.senderWallet");
  if (senderWallet.toLowerCase() === ZERO_ADDRESS) {
    throw new SkiaToolError(
      "PERMISSIONLESS_ORDER_NOT_COMMITTABLE",
      "This quote is permissionless (senderWallet 0x0) — a commit must name the taker, and the reveal authenticates as the taker.",
      false,
      "Re-run skia_get_quote with walletAddress set to the taker (skia_onboard provides one).",
      400
    );
  }
  const chainLabel = CHAIN_RESOLVER[chainNumeric];
  if (!chainLabel) throw new SkiaToolError("INVALID_CHAIN_ID", `quote.chainId ${chainNumeric} is not a known quote-plane id.`, false, "Re-run skia_get_quote.", 400);

  const commitNonce = typeof args.commitNonce === "string" && args.commitNonce.trim() ? args.commitNonce.trim() : null;
  const idempotencyKey = typeof args.idempotencyKey === "string" && args.idempotencyKey.trim() ? args.idempotencyKey.trim() : null;
  const dedupeKey = idempotencyKey ?? sha256(`${quoteId}|${senderWallet.toLowerCase()}|${commitNonce ?? ""}|${expiry}`);

  const state = loadState();
  const existingId = state.dedupe[dedupeKey];
  if (existingId) {
    const existing = state.commits[existingId];
    if (existing) {
      return {
        commitId: existing.commitId,
        status: "committed",
        revealDeadline: existing.revealDeadline,
        commitmentHash: existing.commitmentHash,
        commitNonce: existing.commitNonce,
        expiresInSec: Math.max(0, Math.floor((new Date(existing.revealDeadline).getTime() - Date.now()) / 1000)),
        idempotentReplay: true,
        retrySafety: "Idempotent replay: the ORIGINAL commitId is returned. Reveal it once via skia_reveal before revealDeadline.",
      };
    }
  }

  // 1) Derive the commitment hash server-side (keccak over the EVM preimage).
  const hashRes = await skiaFetch<{ commitmentHash: string; commitNonce: string }>("/commitment-hash", {
    method: "POST",
    body: {
      signerWallet: order.signerWallet,
      signerToken: order.signerToken,
      signerAmount: order.signerAmount,
      senderWallet: order.senderWallet,
      senderToken: order.senderToken,
      senderAmount: order.senderAmount,
      commitmentExpiry: expiry,
      commitNonce: commitNonce ?? undefined,
      chainId: chainLabel,
    },
  });
  const hashBody = await expectOk(hashRes, "Commitment-hash derivation failed; verify the quote fields.");
  const commitmentHash = hashBody.commitmentHash;
  const normalizedNonce = hashBody.commitNonce;

  // 2) Commit (bearer = taker).
  const commitRes = await skiaFetch<{ commitId: string; status: string; revealDeadline: string }>("/commit", {
    method: "POST",
    bearer: senderWallet,
    body: {
      commitmentHash,
      commitNonce: normalizedNonce,
      signerWallet: order.signerWallet,
      signerToken: order.signerToken,
      signerAmount: order.signerAmount,
      senderWallet: order.senderWallet,
      senderToken: order.senderToken,
      senderAmount: order.senderAmount,
      commitmentExpiry: expiry,
      chainId: chainLabel,
      quoteId: quoteId ?? undefined,
    },
  });
  const commitBody = await expectOk(commitRes, "Commit rejected — inspect code (QUOTE_EXPIRED -> re-quote; QUOTE_MISMATCH -> re-quote).");
  const commitId = commitBody.commitId;

  // 3) Persist the exact reveal order (bytes the API issued — canonical addresses).
  const revealOrder = {
    nonce: order.nonce,
    expiry: order.expiry,
    signerWallet: order.signerWallet,
    signerToken: order.signerToken,
    signerAmount: order.signerAmount,
    protocolFee: order.protocolFee,
    senderWallet: order.senderWallet,
    senderToken: order.senderToken,
    senderAmount: order.senderAmount,
    signature: order.signature,
    signatureType: order.signatureType,
  };
  state.dedupe[dedupeKey] = commitId;
  state.commits[commitId] = {
    commitId,
    quoteId,
    senderWallet,
    chainLabel,
    chainIdNumeric: chainNumeric,
    commitmentHash,
    commitNonce: normalizedNonce,
    revealDeadline: commitBody.revealDeadline,
    status: "committed",
    createdAt: new Date().toISOString(),
    order: revealOrder,
  };
  persistState();

  return {
    commitId,
    status: "committed",
    revealDeadline: commitBody.revealDeadline,
    commitmentHash,
    commitNonce: normalizedNonce,
    expiresInSec: Math.max(0, Math.floor((new Date(commitBody.revealDeadline).getTime() - Date.now()) / 1000)),
    idempotentReplay: false,
    retrySafety: "Idempotent at THIS server (same quote+commitNonce -> same commitId). skia_reveal remains SINGLE-SHOT — the commitment settles at most once.",
  };
}

/* -------------------------------- reveal -------------------------------- */

async function toolReveal(args: ToolArgs): Promise<ToolResult> {
  const commitId = typeof args.commitId === "string" ? args.commitId.trim() : "";
  if (!commitId) throw new SkiaToolError("INVALID_COMMIT", "commitId is required (from skia_commit).", false, "Run skia_commit first.", 400);
  const state = loadState();
  const record = state.commits[commitId];
  if (!record) {
    throw new SkiaToolError(
      "COMMIT_NOT_HELD",
      `This server holds no commitment "${commitId}". Reveals only run for commitments made through this server (it must reproduce the exact signed order and nonce).`,
      false,
      "Use skia_order_status with the original orderId, or re-run quote -> commit here.",
      404
    );
  }
  if (record.status === "revealed") {
    throw new SkiaToolError(
      "ALREADY_REVEALED",
      `Commitment ${commitId} is already revealed${record.txHash ? ` (tx ${record.txHash})` : ""}. Each commitment settles AT MOST ONCE — this guard fired before anything could double-execute.`,
      false,
      "Do NOT re-reveal. skia_order_status with this commitId returns the settlement facts.",
      400,
      { orderId: record.orderId ?? null, txHash: record.txHash ?? null }
    );
  }
  const deadline = new Date(record.revealDeadline).getTime();
  if (deadline < Date.now()) {
    record.status = "expired";
    persistState();
    throw new SkiaToolError(
      "COMMIT_EXPIRED",
      `Reveal window closed at ${record.revealDeadline}. The commitment expired unused.`,
      true,
      "Re-quote (skia_get_quote) and commit again. Never reuse the expired commitId.",
      410
    );
  }

  const res = await skiaFetch<Record<string, unknown>>("/reveal", {
    method: "POST",
    bearer: record.senderWallet,
    body: { commitId, order: record.order },
  });
  if (!res.ok) {
    const err = (res.body ?? {}) as { code?: string; message?: string; retryable?: boolean };
    if (err.code === "ALREADY_REVEALED") {
      // API-side guard won (e.g. state file rebuilt after a crash): reconcile.
      record.status = "revealed";
      persistState();
      throw new SkiaToolError(err.code ?? "ALREADY_REVEALED", err.message ?? "Already revealed.", false, "Poll skia_order_status with this commitId for the settlement facts.", res.status);
    }
    if (err.code === "COMMIT_EXPIRED") {
      record.status = "expired";
      persistState();
    }
    throw new SkiaToolError(
      err.code ?? `HTTP_${res.status}`,
      err.message ?? "Reveal failed.",
      err.retryable ?? false,
      err.code === "COMMIT_EXPIRED"
        ? "The window closed. Re-quote and re-commit; never reuse this commitId."
        : err.code === "INSUFFICIENT_BALANCE"
          ? "Top up via skia_onboard faucet or reduce amountIn, then re-quote."
          : "Inspect the error code; for transport uncertainty poll skia_order_status before any retry.",
      res.status
    );
  }
  const body = res.body as {
    orderId: string;
    txHash: string;
    status: string;
    onChain: boolean;
    blockNumber?: number;
    explorerUrl?: string | null;
    entryPoint?: "swap" | "swapAnySender";
    settlement: { chainId: string; soldToken: string; soldAmount: string; boughtToken: string; boughtAmount: string };
  };

  record.status = "revealed";
  record.orderId = body.orderId;
  record.txHash = body.txHash;
  persistState();

  // Gas-lane honesty: the settlement API executes from the taker's custodial
  // wallet — smart wallets settle as paymaster-sponsored UserOperations, EOAs
  // sign directly. The wallet type is known for wallets onboarded here; an
  // unknown type stays conservative and says so.
  const localWallet = state.wallets[record.senderWallet.toLowerCase()];
  const gasLane = !body.onChain ? "simulated" : localWallet?.walletType === "smart" ? "erc-4337-paymaster" : "eoa";

  return {
    orderId: body.orderId,
    txHash: body.txHash,
    status: body.status,
    onChain: body.onChain,
    blockNumber: body.blockNumber ?? null,
    explorerUrl: body.explorerUrl ?? null,
    entryPoint: body.entryPoint ?? null,
    gasLane,
    gasLaneBasis: localWallet
      ? "wallet type known (onboarded via this server)"
      : `wallet type unknown — reported ${body.onChain ? "conservatively as 'eoa'" : "as 'simulated'"}`,
    settlement: body.settlement,
    settlementChainId: record.chainIdNumeric,
    retrySafety: "Settled once. A repeated reveal would fail ALREADY_REVEALED (guard verified live); on-chain re-execution reverts via the taker-keyed settlement.",
  };
}

/* --------------------------------- swap --------------------------------- */

async function toolSwap(args: ToolArgs): Promise<ToolResult> {
  const walletAddress = addressString(args.walletAddress, "walletAddress");
  const timeline: { step: string; at: string; ok: boolean; detail?: string }[] = [];
  const mark = (step: string, ok: boolean, detail?: string) => timeline.push({ step, at: new Date().toISOString(), ok, ...(detail ? { detail } : {}) });

  const attempt = async (): Promise<ToolResult> => {
    const quote = await toolGetQuote({ ...args, walletAddress, layer: args.layer, autoPay: args.autoPay === true });
    mark("quote", true, `quoteId ${quote.quoteId}`);
    const commit = await toolCommit({ quote });
    mark("commit", true, `commitId ${commit.commitId}`);
    const reveal = await toolReveal({ commitId: commit.commitId as string });
    mark("reveal", true, `orderId ${reveal.orderId} onChain=${reveal.onChain}`);
    return {
      status: "settled",
      quoteId: quote.quoteId,
      commitId: commit.commitId,
      orderId: reveal.orderId,
      txHash: reveal.txHash,
      onChain: reveal.onChain,
      blockNumber: reveal.blockNumber,
      explorerUrl: reveal.explorerUrl,
      entryPoint: reveal.entryPoint,
      gasLane: reveal.gasLane,
      settlement: reveal.settlement,
      timeline,
    };
  };

  try {
    return await attempt();
  } catch (err) {
    const expired = err instanceof SkiaToolError && (err.code === "COMMIT_EXPIRED" || err.code === "QUOTE_EXPIRED");
    if (!expired) throw err;
    // At most ONE automatic full re-quote (deadline management), then surface.
    mark("quote", false, `${err.code} — one automatic re-quote`);
    try {
      return await attempt();
    } catch (err2) {
      if (err2 instanceof SkiaToolError) mark("reveal", false, `${err2.code}: ${err2.message}`);
      throw err2;
    }
  }
}

/* ------------------------------- portfolio ------------------------------ */

async function toolPortfolio(args: ToolArgs): Promise<ToolResult> {
  const walletAddress = addressString(args.walletAddress, "walletAddress");
  const res = await skiaFetch<Record<string, unknown>>(`/wallets/${walletAddress}`);
  const summary = await expectOk<Record<string, unknown>>(res, "Wallet not found — provision one with skia_onboard.");
  const chainFilter = typeof args.chainId === "number" ? args.chainId : null;

  const balancesRaw = (summary.balances ?? []) as { chain: string; token: string; amount: string; usdValue: string; tokenAddress: string; source?: string }[];
  const balances = balancesRaw
    .map((b) => ({
      chain: b.chain,
      chainId: numericForLabel(b.chain),
      token: b.token,
      amount: b.amount,
      usdValueReference: b.usdValue,
      tokenAddress: b.tokenAddress,
      source: b.source ?? "simulated",
    }))
    .filter((b) => chainFilter === null || b.chainId === chainFilter);

  const tier = summary.tier as { currentTier?: string; volume24h?: string } | undefined;
  const smart = summary.smartAccount as Record<string, unknown> | undefined;
  return {
    walletAddress,
    balances,
    totalUsdReference: summary.totalUsd,
    valuationBasis:
      "TESTNET MOCK TOKENS at fixed reference rates (USDC 1.0, DAI 0.9995, …) — bookkeeping only, ZERO real value. There are no dollars on this testnet.",
    custody: summary.custody,
    custodyWarning:
      "TESTNET CUSTODIAL — the server holds this wallet's testnet key (dev storage). Never send mainnet assets to this address.",
    walletType: summary.walletType ?? "eoa",
    smartAccount: smart
      ? {
          kind: smart.kind,
          deployed: smart.deployed,
          entryPoint: smart.entryPoint,
          accountFactory: smart.accountFactory,
          paymaster: smart.paymaster,
          accountSalt: smart.accountSalt,
          sessionKeys: smart.sessionKeys ?? [],
        }
      : null,
    tier: tier ? { currentTier: tier.currentTier, volume24h: tier.volume24h } : null,
    settlementNetwork: summary.settlementNetwork ?? null,
  };
}

/* ------------------------------ tier_status ----------------------------- */

async function toolTierStatus(args: ToolArgs): Promise<ToolResult> {
  const agentId = addressString(args.agentId, "agentId");
  const res = await skiaFetch<Record<string, unknown>>(`/tier/${agentId}`, { bearer: agentId });
  const status = await expectOk<Record<string, unknown>>(res, "Tier lookup failed — the agent must exist (trade once, or check the address).");
  const operatorWallet = layerInfoCache?.data.signedBuilderMessage.verificationHint.builderWallet ?? null;
  return {
    agentId: status.agentId,
    currentTier: status.currentTier,
    paidQuotes24h: status.paidQuotes24h,
    volume24h: status.volume24h,
    fraudScore: status.fraudScore,
    latencyScoreMs: status.latencyScoreMs,
    nextThreshold: status.nextThreshold
      ? {
          tier: (status.nextThreshold as { tier: string }).tier,
          threshold: String((status.nextThreshold as { threshold: unknown }).threshold),
          rebateRate: (status.nextThreshold as { rebateRate: string }).rebateRate,
        }
      : null,
    progressPct: status.progressPct,
    attestation: {
      basis:
        "OPERATOR-ATTESTED off-chain bookkeeping (SQLite-backed) — not an on-chain fact. v0.2.0 trust surface: verify via the audit trail and on-chain settlements rather than trusting this object.",
      auditTrail: `GET ${SKIA_API_BASE}/tier/${agentId}/history — tier transitions with auditId, oldTier, newTier, metricsSnapshot, effectiveAt.`,
      crossCheck:
        "Settled volume is independently derivable: every skia_reveal/skia_swap result carries (soldAmount, boughtToken) keyed to a txHash on the settlement network.",
      operatorWallet,
    },
  };
}

/* ----------------------------- order_status ----------------------------- */

async function toolOrderStatus(args: ToolArgs): Promise<ToolResult> {
  const commitId = typeof args.commitId === "string" && args.commitId.trim() ? args.commitId.trim() : null;
  const orderId = typeof args.orderId === "string" && args.orderId.trim() ? args.orderId.trim() : null;
  if (!commitId && !orderId) {
    throw new SkiaToolError("INVALID_INPUT", "Provide commitId and/or orderId.", false, "commitId -> commitment state (always resolvable here); orderId + walletAddress -> settled trade.", 400);
  }
  const state = loadState();
  if (commitId) {
    const record = state.commits[commitId];
    if (!record) {
      return { id: commitId, kind: "commit", status: "not_found", nextAction: "This server holds no such commitId (state rebuilt or foreign commit). Re-run quote -> commit here." };
    }
    const deadlinePassed = new Date(record.revealDeadline).getTime() < Date.now();
    if (record.status === "committed" && deadlinePassed) {
      record.status = "expired";
      persistState();
    }
    return {
      id: commitId,
      kind: "commit",
      status: record.status,
      revealDeadline: record.revealDeadline,
      chainId: record.chainIdNumeric,
      txHash: record.txHash ?? null,
      orderId: record.orderId ?? null,
      nextAction:
        record.status === "committed"
          ? "Reveal via skia_reveal BEFORE revealDeadline."
          : record.status === "revealed"
            ? "Settled — no action. Settlement facts follow."
            : "Expired — re-quote and re-commit.",
      ...(record.status === "revealed" ? { settlementKnown: true } : {}),
    };
  }
  // orderId path — resolve the taker from the explicit arg or from a commit
  // this server itself made. NEVER guess a wallet (no arbitrary fallback).
  const local = Object.values(state.commits).find((c) => c.orderId === orderId);
  const wallet = (typeof args.walletAddress === "string" && args.walletAddress.trim() ? args.walletAddress.trim() : null) ?? local?.senderWallet ?? null;
  if (!wallet) {
    throw new SkiaToolError(
      "WALLET_ADDRESS_REQUIRED",
      "orderId lookups need the taker's walletAddress (this orderId did not originate from this server).",
      false,
      "Pass walletAddress (the senderWallet used at quote time).",
      400
    );
  }
  const res = await skiaFetch<{ trades: { id: string; txHash: string; chainId: string; soldToken: string; soldAmount: string; boughtToken: string; boughtAmount: string; onChain?: boolean; explorerUrl?: string | null; timestamp: string; layer: string }[] }>(
    `/wallets/${wallet}/orders`
  );
  const body = await expectOk(res, "Order history lookup failed.");
  const trade = body.trades.find((t) => t.id === orderId);
  if (!trade) {
    return { id: orderId, kind: "order", status: "not_found", nextAction: `No settled order ${orderId} for ${wallet}. If the flow crashed before reveal, use the commitId with skia_order_status.` };
  }
  return {
    id: orderId,
    kind: "order",
    status: "settled",
    txHash: trade.txHash,
    onChain: trade.onChain ?? false,
    explorerUrl: trade.explorerUrl ?? null,
    chainId: numericForLabel(trade.chainId),
    settlement: { soldToken: trade.soldToken, soldAmount: trade.soldAmount, boughtToken: trade.boughtToken, boughtAmount: trade.boughtAmount },
    nextAction: "Settled — no action.",
  };
}

/* -------------------------------- onboard ------------------------------- */

async function toolOnboard(args: ToolArgs): Promise<ToolResult> {
  const walletType = args.walletType === "eoa" ? "eoa" : "smart";
  const label = typeof args.label === "string" && args.label.trim() ? args.label.trim().slice(0, 64) : undefined;
  const doFaucet = args.faucet !== false;

  const pathName = walletType === "smart" ? "/wallets/smart" : "/wallets";
  const res = await skiaFetch<Record<string, unknown>>(pathName, { method: "POST", body: label ? { label } : {} });
  const summary = await expectOk<Record<string, unknown>>(
    res,
    walletType === "smart"
      ? "Smart-wallet provisioning failed (4337 stack unavailable in this posture?) — retry, or use walletType:'eoa'."
      : "Wallet creation failed — retry."
  );
  const address = String(summary.address);
  const state = loadState();
  state.wallets[address.toLowerCase()] = { address, walletType, label, createdAt: new Date().toISOString() };
  persistState();

  let faucet: Record<string, unknown> | null = null;
  let faucetError: string | null = null;
  if (doFaucet) {
    const fRes = await skiaFetch<Record<string, unknown>>(`/wallets/${address}/faucet`, { method: "POST", body: {} });
    if (fRes.ok && fRes.body) {
      faucet = { mode: fRes.body.mode, fauceted: fRes.body.fauceted, amounts: fRes.body.amounts };
    } else {
      const err = (fRes.body ?? {}) as { code?: string; message?: string };
      faucetError = `${err.code ?? `HTTP_${fRes.status}`}: ${err.message ?? "faucet tap failed"}`;
    }
  }

  const erc4337Raw = summary.erc4337 as Record<string, string> | undefined;
  return {
    address,
    walletType,
    custody: summary.custody ?? "server-custodial",
    testnetWarning:
      "TESTNET CUSTODIAL — the server holds this wallet's testnet key (dev storage). Tokens are mocks with zero real value. NEVER send mainnet assets to this address.",
    counterfactualAddress: summary.counterfactualAddress ?? null,
    accountSalt: summary.accountSalt ?? null,
    erc4337: erc4337Raw
      ? {
          entryPoint: erc4337Raw.entryPoint,
          entryPointKind: erc4337Raw.entryPointKind,
          accountFactory: erc4337Raw.accountFactory,
          paymaster: erc4337Raw.paymaster,
          addressFormula: erc4337Raw.addressFormula,
          gasNote: "Gas is paid by SkiaPaymaster: the account deploys lazily with the first sponsored UserOperation; the taker never needs native tokens.",
        }
      : null,
    faucet,
    faucetError,
    balances: summary.balances ?? [],
    settlementNetwork: summary.settlementNetwork ?? null,
    chainBootstrapError: summary.chainBootstrapError ?? null,
    nextSteps: [
      `Pre-flight: skia_portfolio {walletAddress: "${address}"}.`,
      "Quote: skia_get_quote {chainId, tokenIn, tokenOut, amountIn, walletAddress}.",
      "One-shot: skia_swap — or stepwise skia_commit -> skia_reveal (reveal is single-shot).",
    ],
  };
}

/* ----------------------------- check_order ------------------------------ */

/**
 * skia_check_order — contract-level preflight backed by the SDK dryRun helper.
 * Pure eth_call against the deployed SwapERC20; never touches the Skia API and
 * never moves value. Takes the DEPLOYMENT-plane chainId (the settlement
 * contract's chain), not the quote-plane id.
 */
async function toolCheckOrder(args: ToolArgs): Promise<ToolResult> {
  const chainId = typeof args.settlementChainId === "number" ? args.settlementChainId : NaN;
  if (!Number.isInteger(chainId) || !(chainId in DRY_RUN_CHAIN_LABELS)) {
    throw new SkiaToolError(
      "INVALID_CHAIN_ID",
      `settlementChainId must be the EIP-155 id of a canonical TESTNET deployment (got ${JSON.stringify(args.settlementChainId)}).`,
      false,
      "Deployment-plane ids: 11155111 ethereum-sepolia, 84532 base-sepolia, 421614 arbitrum-sepolia, 46630 robinhood-testnet, 5003 mantle-sepolia, 763373 ink-sepolia, 1952 xlayer-testnet — the same id the EIP-712 domain in the signature was built from.",
      400
    );
  }

  const raw = args.signedOrder as Record<string, unknown> | undefined;
  if (!raw || typeof raw !== "object") {
    throw new SkiaToolError("INVALID_ORDER", "signedOrder is required — the full 11-field signed order.", false, "Pass the signedOrder object (same shape as skia_get_quote's signedOrder).", 400);
  }
  const uint = (v: unknown, field: string): string => {
    if (typeof v !== "string" || !/^\d+$/.test(v.trim())) {
      throw new SkiaToolError(
        "INVALID_AMOUNT",
        `signedOrder.${field} must be a base-unit uint STRING ("100000000", never "100" tokens, never a JSON number).`,
        false,
        `Convert to base units with the token's decimals, then pass the integer string for ${field}.`,
        400
      );
    }
    return v.trim();
  };
  const sig = typeof raw.signature === "string" && /^0x[0-9a-fA-F]+$/.test(raw.signature.trim()) ? raw.signature.trim() : null;
  if (!sig || (sig.length - 2) / 2 !== 65) {
    throw new SkiaToolError(
      "INVALID_SIGNATURE",
      `signedOrder.signature must be a 65-byte (130 hex chars) 0x-prefixed r||s||v EIP-712 signature${sig ? " (got wrong length)" : ""}.`,
      false,
      "signatureType 0 = EIP-712 over the NESTED OrderERC20 encodeType; see docs/settlement-interface-reference.md §3.",
      400
    );
  }
  if (raw.signatureType !== 0) {
    throw new SkiaToolError("UNSUPPORTED_SIGNATURE_TYPE", "Only signatureType 0 (EIP-712) is supported.", false, "Re-source the order with an EIP-712 signature.", 400);
  }

  const order: AirSwapOrder = {
    nonce: uint(raw.nonce, "nonce"),
    expiry: uint(raw.expiry, "expiry"),
    signerWallet: addressString(raw.signerWallet, "signedOrder.signerWallet"),
    signerToken: addressString(raw.signerToken, "signedOrder.signerToken"),
    signerAmount: uint(raw.signerAmount, "signerAmount"),
    protocolFee: uint(raw.protocolFee, "protocolFee"),
    senderWallet: addressString(raw.senderWallet, "signedOrder.senderWallet"),
    senderToken: addressString(raw.senderToken, "signedOrder.senderToken"),
    senderAmount: uint(raw.senderAmount, "senderAmount"),
    signature: sig,
    signatureType: 0,
  };
  const entryPoint = args.entryPoint === "swapAnySender" ? ("swapAnySender" as const) : ("swap" as const);
  const callerAddress = args.callerAddress !== undefined && args.callerAddress !== null ? addressString(args.callerAddress, "callerAddress") : undefined;

  const result = await dryRunOrder({ chainId, order, entryPoint, callerAddress });
  return result as unknown as ToolResult;
}

/* ------------------------------- registry -------------------------------- */

/**
 * Numeric alias map for the skia_registry chainId input (the ONE tool whose
 * docs contract accepts both app-chain LABELS and EIP-155 numbers — see
 * docs/mcp-schema-v0.1.3.json skia_registry.inputSchema). Both planes are
 * accepted, exactly per the ALIAS DISCIPLINE (R4-26): mainnet-namespace ids
 * (quote plane) AND the seven testnet DEPLOYMENT ids resolve to the same
 * app-chain label; the REST surface stays label-only (registry/route.ts).
 */
const REGISTRY_CHAIN_ALIAS: Record<number, string> = {
  1: "ethereum",
  42161: "arbitrum",
  8453: "base",
  5000: "mantle",
  57073: "ink",
  196: "xlayer",
  46630: "robinhood",
  167000: "taiko",
  56: "bsc",
  137: "polygon",
  // DEPLOYMENT plane (settlementChainIdNumeric) — same labels.
  11155111: "ethereum",
  421614: "arbitrum",
  84532: "base",
  5003: "mantle",
  763373: "ink",
  1952: "xlayer",
};

const REGISTRY_LABELS = new Set(["ethereum", "arbitrum", "base", "robinhood", "mantle", "ink", "xlayer", "taiko", "bsc", "polygon"]);

async function toolRegistry(args: ToolArgs): Promise<ToolResult> {
  const params = new URLSearchParams();
  if (args.chainId !== undefined && args.chainId !== null) {
    let label: string | null = null;
    if (typeof args.chainId === "number" && Number.isInteger(args.chainId)) {
      label = REGISTRY_CHAIN_ALIAS[args.chainId] ?? null;
      if (!label) {
        throw new SkiaToolError(
          "UNSUPPORTED_CHAIN",
          `chainId ${args.chainId} is not a registry-known chain id.`,
          false,
          "Pass an app-chain label (ethereum, arbitrum, base, robinhood, mantle, ink, xlayer, taiko, bsc, polygon) or an EIP-155 id from the skia_registry input schema. Dormant chains answer with an empty result — reads never gate, never throw.",
          400
        );
      }
    } else if (typeof args.chainId === "string" && REGISTRY_LABELS.has(args.chainId)) {
      label = args.chainId;
    } else {
      throw new SkiaToolError(
        "INVALID_PARAM",
        `chainId must be an app-chain label or a numeric id from the input schema (got ${JSON.stringify(args.chainId)}).`,
        false,
        "Valid labels: ethereum, arbitrum, base, robinhood, mantle, ink, xlayer, taiko, bsc, polygon.",
        400
      );
    }
    params.set("chainId", label);
  }
  if (typeof args.symbol === "string" && args.symbol.trim().length > 0) params.set("symbol", args.symbol.trim());
  if (typeof args.exposure === "string" && args.exposure !== "") params.set("exposure", args.exposure);
  if (typeof args.capitalState === "string" && args.capitalState !== "") params.set("capitalState", args.capitalState);
  if (typeof args.includeGated === "boolean") params.set("includeGated", String(args.includeGated));
  if (typeof args.includeDeprecated === "boolean") params.set("includeDeprecated", String(args.includeDeprecated));

  const res = await skiaFetch<Record<string, unknown>>(`/registry${params.toString() ? `?${params.toString()}` : ""}`);
  const payload = await expectOk<Record<string, unknown>>(res, "Registry read failed — retry shortly; reads never gate.");
  return payload;
}

// ---------------------------------------------------------------------------
// INVOICE FAMILY (work order step 4, 2026-11-30) — thin honest proxies over
// the LIVE /v1 REST surface (the seven spec paths, docs/mvp-spec-v0.4.7.yaml).
// The five names are LOCKED in docs/release-notes-v0.4.7.md §6.4. Same rules
// as the quote plane: every handler maps 1:1 onto the live API; amounts are
// strings; bearer = address-as-identity (testnet posture, labeled).
// ---------------------------------------------------------------------------

const SKIA_API_ORIGIN = process.env.SKIA_API_ORIGIN ?? SKIA_API_BASE.replace(/\/api\/?$/, "");

/** /v1-namespace fetch (SKIA_API_BASE keys on /api; the invoice surface is /v1). */
async function skiaFetchV1<T>(
  pathName: string,
  init?: { method?: string; body?: unknown; bearer?: string; headers?: Record<string, string> }
): Promise<SkiaResponse<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json", ...(init?.headers ?? {}) };
    if (init?.bearer) headers.Authorization = `Bearer ${init.bearer}`;
    const res = await fetch(`${SKIA_API_ORIGIN}${pathName}`, {
      method: init?.method ?? "GET",
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    const raw = await res.text();
    let body: T | null = null;
    try {
      body = raw ? (JSON.parse(raw) as T) : null;
    } catch {
      body = null;
    }
    return { status: res.status, ok: res.ok, headers: res.headers, body, raw };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new SkiaToolError(
      "UPSTREAM_UNREACHABLE",
      `Skia API unreachable at ${SKIA_API_ORIGIN}${pathName}: ${msg}`,
      true,
      "The Skia API is temporarily unreachable. Retry after a short backoff.",
      0
    );
  } finally {
    clearTimeout(timer);
  }
}

const INVOICE_ID_RE = /^[A-Za-z0-9_#:.\-]{1,64}$/;
const SIG_RE = /^0x[a-fA-F0-9]{130}$/;
const ADDR_RE = /^0x[a-fA-F0-9]{40}$/;
const UINT_RE = /^(0|[1-9][0-9]*)$/;

function requireInvoiceId(args: ToolArgs): string {
  const v = args.invoiceId;
  if (typeof v !== "string" || !INVOICE_ID_RE.test(v)) {
    throw new SkiaToolError("INVALID_PARAM", `invoiceId must be a 1-64 char string (got ${JSON.stringify(v)}).`, false, "Pass the invoiceId exactly as issue_invoice returned it.", 400);
  }
  return v;
}

function requireBearer(args: ToolArgs, field: string, who: string): string {
  const v = args[field];
  if (typeof v !== "string" || !ADDR_RE.test(v)) {
    throw new SkiaToolError("INVALID_PARAM", `${field} must be a 0x-prefixed 20-byte address — the tool authenticates AS the ${who}.`, false, `Pass the ${who}'s wallet address as ${field}.`, 400);
  }
  return v;
}

function requireSig(args: ToolArgs, field: string, what: string): string {
  const v = args[field];
  if (typeof v !== "string" || !SIG_RE.test(v)) {
    throw new SkiaToolError("INVALID_PARAM", `${field} must be a 65-byte r||s||v hex signature (${what}).`, false, what, 400);
  }
  return v;
}

const INVOICE_GUIDE = {
  issue: "The issuer signs the 13-member InvoiceClaim offline (EIP-712, D-INV-1: name 'Skia InvoiceClaim', version '1', chainId = settleChainId, verifyingContract = the pinned SwapERC20); the signature MUST recover to claim.issuer.",
  ack: "The debtor countersigns the SAME claim digest the issuer signed (NO second EIP-712 type — the countersignature IS the ack).",
  dispute: "The debtor countersigns the claim digest; disputedAmount/reason are ledger-recorded (the disclosed Phase-1 ledger-trust boundary).",
  creditNote: "The ISSUER signs the CreditNotice — the ONLY second EIP-712 type (CreditNotice(bytes32 claimHash,string creditId,uint256 amount,uint64 issuedAt,string memo), same D-INV-1 domain).",
};

async function toolIssueInvoice(args: ToolArgs): Promise<ToolResult> {
  const issuer = requireBearer(args, "issuerAddress", "issuer");
  if (typeof args.claim !== "object" || args.claim === null) {
    throw new SkiaToolError("INVALID_PARAM", "claim is required (the 13-member InvoiceClaim).", false, INVOICE_GUIDE.issue, 400);
  }
  const issuerSignature = requireSig(args, "issuerSignature", "EIP-712 over the claim digest (D-INV-1)");
  // R-4 (step 5): optional issuer-declared counterparty jurisdiction codes,
  // passed through to the /v1 gate (the proxy never forks the law).
  let counterpartyJurisdictions: string[] | undefined;
  if (args.counterpartyJurisdictions !== undefined) {
    if (!Array.isArray(args.counterpartyJurisdictions) || args.counterpartyJurisdictions.some((c) => typeof c !== "string")) {
      throw new SkiaToolError("INVALID_PARAM", "counterpartyJurisdictions must be an array of ISO-3166 alpha-2 strings when present.", false, "Declare the counterparties' (issuer + debtor) jurisdiction codes; required by the R-4 gate on restricted currencies.", 400);
    }
    counterpartyJurisdictions = args.counterpartyJurisdictions as string[];
  }
  const res = await skiaFetchV1<Record<string, unknown>>("/v1/invoices", {
    method: "POST",
    bearer: issuer,
    body: { claim: args.claim, issuerSignature, ...(counterpartyJurisdictions ? { counterpartyJurisdictions } : {}) },
  });
  const out = await expectOk<Record<string, unknown>>(res, "Issue failed — check the claim terms (dueAt > issuedAt, amount atomic units, settleChainId = the active chain).");
  return {
    ...out,
    _nextSteps:
      "Send the claim to the debtor: acknowledge_invoice (decision acknowledge = the credit moment — fold to ACKNOWLEDGED), then pay_invoice mints the 10-minute Order template for settlement over commit/reveal.",
  };
}

async function toolAcknowledgeInvoice(args: ToolArgs): Promise<ToolResult> {
  const invoiceId = requireInvoiceId(args);
  const debtor = requireBearer(args, "debtorAddress", "debtor");
  if (args.decision !== "acknowledge" && args.decision !== "reject") {
    throw new SkiaToolError("INVALID_PARAM", `decision must be "acknowledge" or "reject" (got ${JSON.stringify(args.decision)}).`, false, "The decision word is ledger-recorded — the disclosed Phase-1 ledger-trust boundary.", 400);
  }
  const debtorSignature = requireSig(args, "debtorSignature", INVOICE_GUIDE.ack);
  const res = await skiaFetchV1<Record<string, unknown>>(`/v1/invoices/${encodeURIComponent(invoiceId)}/ack`, {
    method: "POST",
    bearer: debtor,
    body: { decision: args.decision, debtorSignature },
  });
  return expectOk<Record<string, unknown>>(res, "Ack failed — the countersignature must recover to claim.debtor over the issued claim digest.");
}

async function toolPayInvoice(args: ToolArgs): Promise<ToolResult> {
  const invoiceId = requireInvoiceId(args);
  const debtor = requireBearer(args, "debtorAddress", "debtor");
  if (args.templateId !== "swap-direct" && args.templateId !== "swap-convert" && args.templateId !== "swap-sponsored") {
    throw new SkiaToolError("INVALID_PARAM", `templateId must be swap-direct | swap-convert | swap-sponsored (got ${JSON.stringify(args.templateId)}).`, false, "swap-sponsored answers 501 PHASE_GATED in Phase 1.", 400);
  }
  const body: Record<string, unknown> = { templateId: args.templateId };
  if (typeof args.paymentCurrency === "string" && args.paymentCurrency) body.paymentCurrency = args.paymentCurrency;
  if (typeof args.amount === "string" && args.amount && /^(0|[1-9][0-9]*)$/.test(args.amount)) body.amount = args.amount;
  const headers: Record<string, string> = {};
  if (typeof args.idempotencyKey === "string" && args.idempotencyKey) headers["idempotency-key"] = args.idempotencyKey;
  const res = await skiaFetchV1<Record<string, unknown>>(`/v1/invoices/${encodeURIComponent(invoiceId)}/payments`, {
    method: "POST",
    bearer: debtor,
    body,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  });
  const out = await expectOk<Record<string, unknown>>(res, "Intent failed — terminal invoices take no intents; a terminal-key replay returns the SAME record (a key never resurrects).");
  return {
    ...out,
    _nextSteps:
      "Sign orderTemplate with the debtor's key (SwapERC20 v4 EIP-712 order domain), then POST /api/commit with the order fields + attemptId, then POST /api/reveal with {commitId, attemptId, order} — the existing lanes complete the attempt and bind the five-way mapping.",
  };
}

async function toolDisputeInvoice(args: ToolArgs): Promise<ToolResult> {
  const invoiceId = requireInvoiceId(args);
  const debtor = requireBearer(args, "debtorAddress", "debtor");
  if (typeof args.disputedAmount !== "string" || !UINT_RE.test(args.disputedAmount)) {
    throw new SkiaToolError("INVALID_PARAM", `disputedAmount must be a uint256 atomic-units decimal string (got ${JSON.stringify(args.disputedAmount)}).`, false, "Partial disputes allowed; <= outstanding; SUPERSEDES (never sums).", 400);
  }
  if (typeof args.reason === "string" && args.reason.length > 512) {
    throw new SkiaToolError("INVALID_PARAM", "reason must be <= 512 chars (free text — NOT a negotiation transcript).", false, "The transcript protocol is Phase 2.", 400);
  }
  const debtorSignature = requireSig(args, "debtorSignature", INVOICE_GUIDE.dispute);
  const body: Record<string, unknown> = { disputedAmount: args.disputedAmount, debtorSignature };
  if (typeof args.reason === "string" && args.reason) body.reason = args.reason;
  const res = await skiaFetchV1<Record<string, unknown>>(`/v1/invoices/${encodeURIComponent(invoiceId)}/dispute`, {
    method: "POST",
    bearer: debtor,
    body,
  });
  return expectOk<Record<string, unknown>>(res, "Dispute failed — the countersignature must recover to claim.debtor; disputedAmount <= outstanding.");
}

async function toolGetReceivable(args: ToolArgs): Promise<ToolResult> {
  const invoiceId = requireInvoiceId(args);
  const reader = requireBearer(args, "readerAddress", "reader (issuer or debtor)");
  const res = await skiaFetchV1<Record<string, unknown>>(`/v1/invoices/${encodeURIComponent(invoiceId)}/receivable`, {
    method: "GET",
    bearer: reader,
  });
  const out = await expectOk<Record<string, unknown>>(res, "Read failed — receivables are two-party reads (issuer or debtor).");
  return {
    ...out,
    _caveats: [
      "status is a PURE FOLD over the append-only event list — never stored, recomputed at read time.",
      "lateFeeAccrued is the locked NON-COMPOUNDING read-time accrual on outstanding - disputed — a computed number for reporting, NEVER a balance.",
    ],
  };
}

// ---------------------------------------------------------------------------
// Dispatch + resources
// ---------------------------------------------------------------------------

export const TOOL_HANDLERS: Record<string, (args: ToolArgs) => Promise<ToolResult>> = {
  skia_layer_info: () => toolLayerInfo(),
  skia_get_quote: toolGetQuote,
  skia_commit: toolCommit,
  skia_reveal: toolReveal,
  skia_swap: toolSwap,
  skia_portfolio: toolPortfolio,
  skia_tier_status: toolTierStatus,
  skia_order_status: toolOrderStatus,
  skia_onboard: toolOnboard,
  skia_check_order: toolCheckOrder,
  skia_registry: toolRegistry,
  // invoice family (work order step 4) — the five locked names
  issue_invoice: toolIssueInvoice,
  acknowledge_invoice: toolAcknowledgeInvoice,
  pay_invoice: toolPayInvoice,
  dispute_invoice: toolDisputeInvoice,
  get_receivable: toolGetReceivable,
};

export async function readResource(uri: string): Promise<{ uri: string; mimeType: string; text: string } | null> {
  const info = await getLayerInfo();
  const xt = info.xTestnet;
  switch (uri) {
    case "skia://layer-info":
      return { uri, mimeType: "application/json", text: JSON.stringify(await toolLayerInfo(), null, 2) };
    case "skia://supported-tokens":
      return {
        uri,
        mimeType: "application/json",
        text: JSON.stringify(
          {
            supportedTokens: info.supportedTokens,
            quotePlaneChains: info.supportedChains,
            note: "Tokens are testnet mocks with an open faucet(); zero value.",
          },
          null,
          2
        ),
      };
    case "skia://deployment-registry":
      return {
        uri,
        mimeType: "application/json",
        text: JSON.stringify(
          {
            release: xt?.canonicalSet?.release ?? null,
            canonicalAddresses: xt?.canonicalSet?.canonicalAddresses ?? null,
            chains: xt?.canonicalSet?.chains ?? [],
            settlementNetwork: xt?.settlementNetwork ?? null,
            deterministicDeployment: null,
            erc4337: xt?.erc4337 ? { entryPoint: xt.erc4337.entryPoint, paymaster: xt.erc4337.paymaster } : null,
            note: "One address set for ALL chains (universal proxy -> SkiaFactory -> CREATE2, fixed salts). Source of truth: deployments/<network>.json.",
          },
          null,
          2
        ),
      };
    case "skia://honesty":
      return {
        uri,
        mimeType: "application/json",
        text: JSON.stringify(
          { real: xt?.real ?? [], simulated: xt?.simulated ?? [], custodyWarning: xt?.custodyWarning ?? null },
          null,
          2
        ),
      };
    default:
      return null;
  }
}

export { SERVER_INFO };
