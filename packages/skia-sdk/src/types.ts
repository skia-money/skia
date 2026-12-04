/**
 * types.ts — wire-accurate types for the Skia settlement API.
 *
 * Derived from the LIVE server contracts (src/lib/wallet-types.ts + every route
 * handler), not from speculative skeletons. Where the skeleton and the server
 * disagreed, the server won:
 *   - chainId is the app-chain STRING key ("arbitrum"), never a numeric EIP-155 id
 *     (the skeleton's numeric union with `195` for X Layer was wrong — X Layer
 *     testnet is 1952, and it is not an app-chain key at all).
 *   - the reveal order carries `signature` (the maker signature), status is "executed".
 *   - the commitment hash is keccak256 over abi.encodePacked semantics.
 *
 * External-review round 2 (types.ts + errors.ts were not visible to the first
 * reviewer): app-chain labels vs REAL settlement ids are now explicitly
 * separated (SKIA_CHAINS.settlementChainIdNumeric); the stablecoin set is
 * two-tier (accepted vs canonical-deployed); `unsignedIntent` is renamed
 * MakerIntent in the type system (it carries the maker's SIGNATURE);
 * RevealResponse.txHash is nullable with a settlementMode (simulated
 * settlements must never surface an explorer hash).
 */

/** App-chain keys accepted by the API (`isChainId` / the server CHAINS map).
 *  CONTRACT-5 cutover (2026-11-13): 7 LIVE keys bound to canonical testnet
 *  deployments + 3 DORMANT keys (taiko/bsc/polygon) — no deployment, not
 *  tested, NOT part of Phase 1 (operator decision). Kept on the wire for
 *  backward compatibility; `status` marks them everywhere.
 *  unichain joins the mirror 2026-12-03 (Poros MVP1; server wire v0.4.7 also
 *  carries monad/hyperevm, still out of this mirror — see
 *  docs/ops/sdk-hardening-drift.md). */
export type SkiaChainId =
  | "ethereum"
  | "arbitrum"
  | "base"
  | "robinhood"
  | "mantle"
  | "ink"
  | "xlayer"
  | "unichain"
  | "taiko"
  | "bsc"
  | "polygon";

export type SkiaChainStatus = "live" | "dormant";

export interface SkiaChainMeta {
  name: string;
  /** PRODUCTION (mainnet) id the app-chain label derives from — wire mirror of
   *  the server CHAINS map. This is NOT the settlement chain id: settlement runs
   *  on TESTNETS in Phase 1. Do NOT build signature domains or explorer links
   *  from this value (external review round 2).
   *  EXCEPTION: robinhood — no Robinhood Chain mainnet exists yet, so the label
   *  carries its live TESTNET id (46630), the only authoritative id today. */
  chainIdNumeric: number;
  explorer: string;
  /** "live" = a canonical testnet deployment exists behind the key (7 keys).
   *  "dormant" = NO deployment, no testing, no Phase-1 role (taiko/bsc/polygon).
   *  The SDK refuses to quote dormant keys (see SkiaClient.assertQuoteInput). */
  status: SkiaChainStatus;
  /** REAL EIP-155 id of the canonical TESTNET deployment that settles behind
   *  this app-chain key (mirrors SKIA_CANONICAL_NETWORKS; the LIVE value always
   *  comes from WalletSummary.settlementNetwork.chainIdNumeric).
   *  null = the key is DORMANT (taiko/bsc/polygon — no deployment, not Phase 1). */
  settlementChainIdNumeric: number | null;
}

export const SKIA_CHAINS: Record<SkiaChainId, SkiaChainMeta> = {
  ethereum: { name: "Ethereum", chainIdNumeric: 1, explorer: "etherscan", status: "live", settlementChainIdNumeric: 11155111 },
  arbitrum: { name: "Arbitrum", chainIdNumeric: 42161, explorer: "arbiscan", status: "live", settlementChainIdNumeric: 421614 },
  base: { name: "Base", chainIdNumeric: 8453, explorer: "basescan", status: "live", settlementChainIdNumeric: 84532 },
  robinhood: { name: "Robinhood Chain", chainIdNumeric: 46630, explorer: "robinhood-explorer", status: "live", settlementChainIdNumeric: 46630 },
  mantle: { name: "Mantle", chainIdNumeric: 5000, explorer: "mantlescan", status: "live", settlementChainIdNumeric: 5003 },
  ink: { name: "Ink", chainIdNumeric: 57073, explorer: "inkscan", status: "live", settlementChainIdNumeric: 763373 },
  xlayer: { name: "X Layer", chainIdNumeric: 196, explorer: "oklink", status: "live", settlementChainIdNumeric: 1952 },
  // unichain (Poros MVP1, 2026-12-03): canonical set byte-verified on 1301.
  unichain: { name: "Unichain", chainIdNumeric: 130, explorer: "uniscan", status: "live", settlementChainIdNumeric: 1301 },
  // DORMANT — no deployment, no testing, not Phase 1 (operator decision 2026-11-13).
  taiko: { name: "Taiko", chainIdNumeric: 167000, explorer: "taikoscan", status: "dormant", settlementChainIdNumeric: null },
  bsc: { name: "BNB Chain", chainIdNumeric: 56, explorer: "bscscan", status: "dormant", settlementChainIdNumeric: null },
  polygon: { name: "Polygon", chainIdNumeric: 137, explorer: "polygonscan", status: "dormant", settlementChainIdNumeric: null },
};

/** Keys with a live canonical testnet deployment behind them (7). */
export const SKIA_LIVE_CHAINS = Object.entries(SKIA_CHAINS)
  .filter(([, meta]) => meta.status === "live")
  .map(([key]) => key) as SkiaChainId[];

/** Dormant keys (taiko/bsc/polygon) — no deployment, not tested, not Phase 1. */
export const SKIA_DORMANT_CHAINS = Object.entries(SKIA_CHAINS)
  .filter(([, meta]) => meta.status === "dormant")
  .map(([key]) => key) as SkiaChainId[];

/** true when the key is dormant: NO canonical deployment, not Phase 1.
 *  The client refuses quotes on these — an agent should never route here. */
export function isDormantChain(chainId: string): boolean {
  return (SKIA_DORMANT_CHAINS as string[]).includes(chainId);
}

/**
 * The settlement (testnet) chain id behind an app-chain key, or null for a
 * dormant key. For SIGNING and EXPLORER LINKS prefer the LIVE value from
 * WalletSummary.settlementNetwork.chainIdNumeric — this mirror is the
 * fallback, not the SSOT.
 */
export function settlementNumericIdFor(chainId: SkiaChainId): number | null {
  return SKIA_CHAINS[chainId]?.settlementChainIdNumeric ?? null;
}

export const SKIA_TOKENS = ["LUSD", "PYUSD", "USDS", "USDC", "USDT", "GHO", "DAI"] as const;
export type SkiaTokenSymbol = (typeof SKIA_TOKENS)[number];

/* ------------------------------------------------------------------
 * Stablecoin registry — TWO TIERS, do not conflate them (expanded
 * stablecoin set confirmed by the owner, 2026-11-13):
 *
 *   accepted  — the settlement API accepts the symbol in quotes/commits.
 *               All seven symbols above are accepted.
 *   canonical — a mock contract for the symbol is DEPLOYED in the canonical
 *               testnet registry (MockUSDC / MockDAI — and only those two).
 *               Non-canonical symbols resolve to synthetic addresses on the
 *               simulated surface and hold NO on-chain balance anywhere.
 *
 * Front ends and spend guards must treat the canonical tier as the only
 * settlement-real assets during Phase 1 (see PaymentGuard.allowedAssets).
 * ------------------------------------------------------------------ */
export const SKIA_CANONICAL_TOKENS = ["USDC", "DAI"] as const;
export type CanonicalTokenSymbol = (typeof SKIA_CANONICAL_TOKENS)[number];

/** Registry contract names for the canonical (deployed) tokens. */
export const CANONICAL_TOKEN_REGISTRY: Record<
  CanonicalTokenSymbol,
  { registryName: "MockUSDC" | "MockDAI" }
> = {
  USDC: { registryName: "MockUSDC" },
  DAI: { registryName: "MockDAI" },
};

/** true when the symbol has a deployed mock in the canonical testnet registry. */
export function isCanonicalTestnetToken(symbol: string): symbol is CanonicalTokenSymbol {
  return (SKIA_CANONICAL_TOKENS as readonly string[]).includes(symbol.toUpperCase());
}

export type TierName = "Bronze" | "Silver" | "Gold" | "None";

/** ---------------- Layer info ---------------- */

export interface LayerInfo {
  layers: {
    name: string;
    "x-deployment-layer": string;
    "x-monetization-model": string;
    rateLimitPolicy: string;
  }[];
  supportedChains: {
    name: string;
    chainIdNumeric: number;
    /** CONTRACT-5/C10 additive fields (server 2026-11-13+) — undefined on older deployments. */
    status?: SkiaChainStatus;
    settlementChainIdNumeric?: number | null;
  }[];
  supportedTokens: string[];
  signedBuilderMessage: {
    message: string;
    signature: string;
    verificationHint: {
      builderWallet: string;
      /** CONTRACT-7 (round-2 posture flag): nostr/ipfs/tor advertise censorship
       *  resistance on a PUBLIC endpoint, contradicting the operator's decision
       *  not to advertise it. Flagged server-side for removal/gating behind an
       *  authenticated ops surface; clients should not display them. */
      nostrPubkey: string;
      ipfsCid: string;
      torOnionHash: string;
      validUntil: string;
    };
  };
  /** Testnet extension (v0.2.0 canonical set) — optional on older deployments. */
  xTestnet?: {
    active?: boolean;
    milestone?: string;
    settlementNetwork?: { key: string; chainIdNumeric: number; [k: string]: unknown };
    canonicalSet?: {
      release?: string;
      canonicalAddresses?: Record<string, string>;
      chains?: { key: string; chainId: number; swapErc20?: string; paymaster?: string; [k: string]: unknown }[];
    };
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/** ---------------- Quote ---------------- */

export interface QuoteParams {
  chainId: SkiaChainId;
  tokenIn: string; // symbol or resolved address
  tokenOut: string;
  amountIn: string; // positive decimal string
  expiry?: string; // ISO date-time
}

/**
 * The SIGNED maker order the quote carries — verifiable, self-settleable.
 * Maker = Skia relayer.
 *
 * Round-2 rename: the wire field and the old type name say "unsignedIntent",
 * but this object CARRIES THE MAKER'S SIGNATURE (makerSignature) — the name
 * was a lie. The wire field stays `unsignedIntent` for contract stability
 * (the MCP server already renamed its outputs to `signedOrder`; renaming the
 * HTTP field is filed as a contract update). Client-side the type is honest.
 */
export interface MakerIntent {
  signerWallet: string; // maker = Skia relayer
  signerToken: string; // tokenOut, RESOLVED token address
  signerAmount: string; // uint256 base units of tokenOut
  senderWallet: string; // taker, or zero-address = permissionless maker order
  senderToken: string; // tokenIn, RESOLVED token address
  senderAmount: string; // uint256 base units of tokenIn
  protocolFee: string; // uint256
  nonce: string; // uint256 AirSwap order nonce (distinct from commitNonce)
  expiry: string; // uint256 unix seconds
  makerSignature: string; // 65-byte EIP-712 (SwapERC20 v4 domain)
  signatureType: number; // 0 = EIP-712
}

/** @deprecated legacy name (the wire field is `unsignedIntent`) — use MakerIntent. */
export type UnsignedIntent = MakerIntent;

export interface QuoteResponse {
  quoteId: string;
  chainId: SkiaChainId;
  tokenIn: string;
  tokenOut: string;
  amountIn: string; // decimal string
  amountOut: string; // decimal string
  rate: string;
  dynamicFeeApplied: string; // e.g. "12.35 bps"
  tier: TierName;
  expiry: string; // ISO date-time
  /** Wire name is the server's legacy `unsignedIntent` — the object IS the
   *  maker's signed intent (MakerIntent). Treat THIS as the authority; the
   *  top-level fields below are convenience mirrors kept for wire parity
   *  (flagged for retirement in a contract update — duplicating hashed fields
   *  in two places invites drift). */
  unsignedIntent: MakerIntent;
  /** Settlement fields mirrored from the AirSwap SwapERC20 struct (resolved address forms). */
  signerWallet: string;
  signerToken: string;
  signerAmount: string;
  senderToken: string;
  senderAmount: string;
  protocolFee: string;
  layer: "sovereign" | "edge";
  /** QUOTE-TIME honesty signal (v0.4.5, R4-17): "on-chain" = settles through a
   *  REAL SwapERC20 transaction; "simulated" = DB-simulated. Optional — servers
   *  on specs < v0.4.5 omit it; derive from `onChain` at reveal when absent. */
  settlementMode?: "on-chain" | "simulated";
}

export interface EdgeQuoteResult {
  quote: QuoteResponse;
  payment?: PaymentVerification;
}

/** ---------------- Commit / Reveal ---------------- */

export interface CommitRequest {
  commitmentHash: string; // keccak256(abi.encodePacked(...)) — EVM-real
  commitNonce: string; // client-generated bytes32 anti-replay value
  signerWallet: string;
  signerToken: string;
  signerAmount: string; // uint256
  senderWallet: string;
  senderToken: string;
  senderAmount: string; // uint256
  /** unix-seconds STRING (canonical, round-2 fix). The hash canonicalizes to
   *  uint256 seconds either way (expiryToUint256 on both ends — parity
   *  proven), but a hashed field with two accepted wire formats invites
   *  mismatches; the SDK sends exactly one format now. ISO is still accepted
   *  server-side during the transition. */
  commitmentExpiry: string;
  chainId?: SkiaChainId;
  quoteId?: string;
}

export interface CommitResponse {
  commitId: string;
  status: string; // "committed"
  revealDeadline: string; // ISO date-time
}

/** CommitResponse plus the local artifacts needed to reveal (and audit) later. */
export interface CommitResult extends CommitResponse {
  order: AirSwapOrder; // exactly what to pass to reveal()
  commitmentHash: string;
  commitNonce: string;
  quoteId: string | null;
  /** Client clock stamp (ISO) when the commit succeeded — recovery window anchor. */
  committedAt?: string;
}

/** True when this response was reconstructed from order history after an
 * ALREADY_REVEALED (crash-recovery path) rather than received from a live
 * reveal. Set CLIENT-SIDE only; the server never sends it. */
export interface RecoveredMarker {
  recovered?: boolean;
}

/** The exact 9-field AirSwap SwapERC20 struct + 2 auxiliary fields. DO NOT RENAME. */
export interface AirSwapOrder {
  nonce: string; // uint256
  expiry: string; // uint256 unix seconds
  signerWallet: string; // maker
  signerToken: string; // taker's buyToken (resolved address)
  signerAmount: string; // uint256
  protocolFee: string; // uint256
  senderWallet: string; // taker, msg.sender at settlement
  senderToken: string; // taker's sellToken (resolved address)
  senderAmount: string; // uint256
  signature: string; // EIP-712 maker signature from signerWallet
  signatureType: number; // 0 = EIP-712
}

export interface RevealRequest {
  commitId: string;
  order: AirSwapOrder;
}

/** How a swap actually settled. Derived client-side when the server omits it. */
export type SettlementMode = "on-chain" | "simulated";

export interface RevealResponse extends RecoveredMarker {
  orderId: string;
  /** Receipt-confirmed transaction hash when settled on-chain; **null** for a
   *  DB-simulated settlement (external review round 2: the old contract typed
   *  a required string while the server wires a synthetic hash — a swap could
   *  "succeed" with a hash that exists nowhere). Front ends MUST show the
   *  simulated flag and MUST NOT link a simulated result to an explorer. */
  txHash: string | null;
  status: "executed";
  order: AirSwapOrder;
  settlement: {
    chainId: SkiaChainId;
    soldToken: string;
    soldAmount: string; // decimal string
    boughtToken: string;
    boughtAmount: string; // decimal string
  };
  /** true = settled via a REAL SwapERC20 transaction; false = DB-simulated settlement. */
  onChain: boolean;
  /** "on-chain" | "simulated" — the SDK normalizes this from onChain when the
   *  server omits it (field itself is a proposed additive server addition). */
  settlementMode?: SettlementMode;
  blockNumber?: number | null;
  explorerUrl?: string | null;
  entryPoint?: "swap" | "swapAnySender";
}

/** The settlement mode of a reveal/trade response (server field or derived from onChain). */
export function settlementModeOf(r: { onChain?: boolean; settlementMode?: SettlementMode }): SettlementMode {
  return r.settlementMode ?? (r.onChain ? "on-chain" : "simulated");
}

/** true when the settlement did NOT touch a chain (DB-simulated). */
export function isSimulatedSettlement(r: { onChain?: boolean; settlementMode?: SettlementMode }): boolean {
  return settlementModeOf(r) === "simulated";
}

/** ---------------- Edge-layer payment ----------------
 *
 * NAMING HONESTY (external review round): the field name `x402Version` is the
 * server's legacy wire name, but this is NOT the standard x402 protocol — it is
 * a custom pay-and-resubmit flow (402 + X-Payment-Request header, settlement
 * out of band, nothing attached to the retry). See payment.ts and
 * docs/ops/contract-updates-v0.3.1-sdk-feedback.md (CONTRACT-3) for the delta
 * and the standardization decision.
 */

export interface SkiaPaymentRequest {
  x402Version: 1; // legacy wire field (server naming); NOT x402 the standard
  scheme: "erc20";
  network: string; // e.g. "base"
  payTo: string; // server revenue wallet
  asset: { tokenAddress: string; symbol: string; decimals: number };
  amount: string; // base units
  paymentId: string;
  purpose: string; // "quote" | "execution"
  memo: string;
  /** unix seconds — a payment request without an expiry is replayable across
   *  requests forever. Populated once the server adopts CONTRACT-3a; the
   *  PaymentGuard refuses expired requests whenever the field is present. */
  expiresAt?: number;
  /** Binding to the exact HTTP request the payment pays for (CONTRACT-3b):
   *  closes the cross-request replay gap flagged in external review round 2
   *  ("nothing tying the payment to a specific request"). Present only after
   *  server adoption; validated when present. */
  requestBinding?: { method: string; path: string; bodyHash: string };
}

/** @deprecated legacy alias — kept for wire-naming continuity with the server (`X402PaymentRequest`). */
export type X402PaymentRequest = SkiaPaymentRequest;

/** Spending guard for ANY auto-pay path. See PaymentGuard in payment.ts. */
export interface PaymentGuardSpec {
  /** Max base units per single payment (string uint256). */
  maxAmountPerPayment?: string;
  /** Max cumulative base units across all payments on this client instance. */
  maxTotalSpend?: string;
  /** Max number of payments on this client instance. */
  maxPayments?: number;
  /** Allow-list of asset symbols (case-insensitive), e.g. ["USDC"]. */
  allowedAssets?: string[];
  /** Allow-list of recipient addresses (case-insensitive), e.g. the SERVER_REVENUE_WALLET. */
  allowedPayTo?: string[];
  /** Allow-list of network keys, e.g. ["base"]. */
  allowedNetworks?: string[];
  /** Allow-list of purposes, e.g. ["quote"]. */
  allowedPurposes?: string[];
}

export interface PaymentVerification {
  paymentId: string;
  payer: string;
  amount: string;
  currency: { tokenAddress: string; symbol: string };
  status: "pending" | "confirmed" | "failed";
  timestamp: string;
  validatedAgainstSupportedTokens: boolean;
}

/** ---------------- Portfolio / Orders / Tier ---------------- */

export interface BalanceEntry {
  chain: SkiaChainId;
  token: SkiaTokenSymbol;
  amount: string; // decimal string
  usdValue: string;
  tokenAddress: string;
  source?: "on-chain" | "simulated";
}

export interface WalletSummary {
  address: string;
  label: string | null;
  createdAt: string;
  balances: BalanceEntry[];
  totalUsd: string;
  tier: TierStatus;
  /** server-custodial = the ONLY production path in Phase 1.
   *  simulated = testnet simulation surface.
   *  external = TYPED for wire completeness but NOT verified end-to-end in
   *  Phase 1 — self-custody claims ("you keep your keys") must wait until the
   *  external path passes an E2E gate (external review round 2). */
  custody?: "server-custodial" | "simulated" | "external";
  walletType?: "eoa" | "smart";
  smartAccount?: {
    kind: "erc-4337";
    deployed: boolean;
    entryPoint: string;
    accountFactory: string;
    paymaster: string;
    accountSalt: string;
    sessionKeys: {
      id: string;
      address: string;
      expiry: string;
      dailyLimit: string;
      revoked: boolean;
    }[];
  };
  settlementNetwork?: SettlementNetworkInfo;
}

export interface CreateWalletResponse extends WalletSummary {
  chainBootstrapError?: string | null;
  settlementNetworkDescription?: string;
}

export interface SettlementNetworkInfo {
  key: string; // e.g. "arbitrum-sepolia"
  chainIdNumeric: number; // REAL chain id the EIP-712 domain is built from
  backedChain: SkiaChainId;
  explorerUrl: string | null;
  swapErc20: string;
  tokens: { symbol: string; address: string; decimals: number }[];
  reachable: boolean;
}

export interface FaucetResult {
  mode: "on-chain" | "simulated";
  fauceted: string[];
  amounts: Record<string, string>;
  gasTopUp?: { toppedUp: boolean; txHash?: string; grantWei: string } | null;
  [key: string]: unknown;
}

export interface TradeRecord {
  id: string;
  /** null for a DB-simulated settlement (mirrors RevealResponse.txHash). */
  txHash: string | null;
  chainId: SkiaChainId;
  soldToken: string;
  soldAmount: string;
  boughtToken: string;
  boughtAmount: string;
  layer: "sovereign" | "edge";
  status: "executed";
  timestamp: string;
  onChain?: boolean;
  explorerUrl?: string | null;
}

export interface TierStatus {
  agentId: string;
  currentTier: TierName;
  paidQuotes24h: number;
  volume24h: string;
  fraudScore: number;
  latencyScoreMs: number;
  nextThreshold: { tier: string; threshold: number; rebateRate: string } | null;
  progressPct: number;
}

/** ---------------- Errors (server taxonomy) ---------------- */

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  retryable: boolean;
}

/** ---------------- Commitment hash helper ---------------- */

export interface CommitmentParts {
  signerWallet: string;
  signerToken: string;
  signerAmount: string;
  senderWallet: string;
  senderToken: string;
  senderAmount: string;
  commitNonce: string;
  commitmentExpiry: string;
}

export interface ServerCommitmentHashResult {
  commitmentHash: string;
  commitNonce: string;
  algorithm: string;
}

/** ---------------- Canonical network matrix (7-chain, live-verified) ----------------
 *
 * The SSOT lives in docs/ops/gameplan-v0.3.0-phase1-hardening.md. This is the
 * SDK mirror: each canonical TESTNET deployment that Phase 1 settles on, and
 * the app-chain key the HTTP API accepts for it.
 *
 * CONTRACT-5 cutover (2026-11-13): ALL SEVEN deployments now have an
 * appChainKey (robinhood/mantle/ink/xlayer wired server-side). The 3 dormant
 * keys (taiko/bsc/polygon) have NO deployment and NO matrix row — the SDK
 * refuses them client-side. `getNetworkCoverage()` remains the CI check that
 * the live server still agrees with this matrix.
 */

export interface CanonicalNetwork {
  /** Canonical deployment key (deployment registry + layer-info). */
  deploymentKey: string;
  /** REAL numeric EIP-155 id of the live testnet. */
  chainIdNumeric: number;
  /** App-chain key accepted by the HTTP API (all 7 wired post CONTRACT-5). */
  appChainKey: SkiaChainId;
}

export const SKIA_CANONICAL_NETWORKS: readonly CanonicalNetwork[] = [
  { deploymentKey: "ethereum-sepolia", chainIdNumeric: 11155111, appChainKey: "ethereum" },
  { deploymentKey: "arbitrum-sepolia", chainIdNumeric: 421614, appChainKey: "arbitrum" },
  { deploymentKey: "base-sepolia", chainIdNumeric: 84532, appChainKey: "base" },
  { deploymentKey: "robinhood-testnet", chainIdNumeric: 46630, appChainKey: "robinhood" },
  { deploymentKey: "mantle-sepolia", chainIdNumeric: 5003, appChainKey: "mantle" },
  { deploymentKey: "ink-sepolia", chainIdNumeric: 763373, appChainKey: "ink" },
  { deploymentKey: "xlayer-testnet", chainIdNumeric: 1952, appChainKey: "xlayer" },
  // Poros MVP1 (2026-12-03): canonical set byte-verified on 1301 against the
  // arbitrum-sepolia reference.
  { deploymentKey: "unichain-sepolia", chainIdNumeric: 1301, appChainKey: "unichain" },
] as const;
