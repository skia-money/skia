/**
 * Skia — shared contract between frontend and backend.
 * Derived from the Skia Agentic Quote API OpenAPI 3.1.0 spec v1.6.3.
 * (Dual-stack: Cleartext Edge paid layer + Sovereign Tor Core free layer.)
 */

/**
 * App-chain keys (CONTRACT-5 cutover, operator decision 2026-11-13):
 *   LIVE (10)    — ethereum | arbitrum | base | robinhood | mantle | ink | xlayer |
 *                  monad | unichain (unichain joined 2026-12-03, Poros MVP1:
 *                  canonical set byte-verified on chain 1301) | unichain-mainnet
 *                  (joined 2026-12-28, the SP-07 cutover: the FIRST label whose
 *                  canonical deployment is a MAINNET set — chain 130 both sides)
 *                  — testnet-bound labels settle on their testnets; the mainnet
 *                  label settles on 130 itself
 *                  (SKIA_BACKED_CHAIN / NETWORK_BACKED_CHAIN decides which one
 *                  the ACTIVE settlement network backs; the rest settle DB-simulated
 *                  with honest labels, and unichain quotes additionally carry the
 *                  Poros Uniswap v3 fallback route).
 *   DORMANT (4)  — taiko | bsc | polygon | hyperevm — NO deployment, NOT tested,
 *                  NOT part of Phase 1 at all (operator decision). Keys are kept on
 *                  the wire for backward compatibility only; the `status` field marks
 *                  them everywhere (layer-info, MCP, SDK) and front ends must label them.
 */
export type ChainId =
  | "ethereum"
  | "arbitrum"
  | "base"
  | "robinhood"
  | "mantle"
  | "ink"
  | "xlayer"
  | "monad"
  | "unichain"
  | "unichain-mainnet"
  | "taiko"
  | "bsc"
  | "polygon"
  | "hyperevm";

export type ChainStatus = "live" | "dormant";

/** The zero address — senderWallet value of the PERMISSIONLESS (zero-sender)
 *  order form (R4-9/SV-6b): signed as 0x0, committed as-signed with the
 *  commitment binding commitId → authenticated bearer, settled via
 *  swapAnySender() from the binding bearer's key. */
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export interface ChainMeta {
  name: string;
  /** PRODUCTION (mainnet) id the app-chain label derives from. NOT the
   *  settlement chain id — settlement runs on TESTNETS in Phase 1. NEVER build
   *  signature domains or explorer links from this value.
   *  NOTE (v0.4.5, probe-verified 2026-11-19): the Robinhood Chain MAINNET
   *  exists — id 4663 (eth_chainId 0x1237, rpc.mainnet.chain.robinhood.com).
   *  robinhood still carries its TESTNET id (46630) here because the settlement
   *  + alias lane remains testnet pre-mainnet-integration (R4-26); flipping the
   *  emitted value to 4663 is a queued, operator-owned payload correction.
   *  Use WalletSummary.settlementNetwork.chainIdNumeric as the SSOT. */
  chainIdNumeric: number;
  explorer: string;
  /** "live" = a canonical testnet deployment exists (8 chains since v0.4.5 —
   *  monad joined via deployment reproduction; monad registry file pending desk commit).
   *  "dormant" = NO deployment, no testing, no Phase-1 role (taiko/bsc/polygon/hyperevm). */
  status: ChainStatus;
  /** REAL EIP-155 id of the canonical TESTNET deployment behind the label,
   *  null for dormant keys. Mirror of SKIA_CANONICAL_NETWORKS; the LIVE value
   *  always comes from WalletSummary.settlementNetwork.chainIdNumeric (C10). */
  settlementChainIdNumeric: number | null;
}

export const CHAINS: Record<ChainId, ChainMeta> = {
  ethereum: { name: "Ethereum", chainIdNumeric: 1, explorer: "etherscan", status: "live", settlementChainIdNumeric: 11155111 },
  arbitrum: { name: "Arbitrum", chainIdNumeric: 42161, explorer: "arbiscan", status: "live", settlementChainIdNumeric: 421614 },
  base: { name: "Base", chainIdNumeric: 8453, explorer: "basescan", status: "live", settlementChainIdNumeric: 84532 },
  robinhood: { name: "Robinhood Chain", chainIdNumeric: 46630, explorer: "robinhood-explorer", status: "live", settlementChainIdNumeric: 46630 },
  mantle: { name: "Mantle", chainIdNumeric: 5000, explorer: "mantlescan", status: "live", settlementChainIdNumeric: 5003 },
  ink: { name: "Ink", chainIdNumeric: 57073, explorer: "inkscan", status: "live", settlementChainIdNumeric: 763373 },
  xlayer: { name: "X Layer", chainIdNumeric: 196, explorer: "oklink", status: "live", settlementChainIdNumeric: 1952 },
  // monad (v0.4.5, contract-truth pass): canonical set REPRODUCED 2026-11-19 from the
  // recovered salts/initcodes (8th live chain; full battery green). Mainnet id 143 and
  // testnet 10143 both probe-verified (eth_chainId). Registry row + deployments/monad-testnet.json
  // land from the desk with real tx hashes (v0.4.6) — until then registry reads answer thin/empty.
  monad: { name: "Monad", chainIdNumeric: 143, explorer: "monad-explorer", status: "live", settlementChainIdNumeric: 10143 },
  // unichain (Poros MVP1, 2026-12-03): 9th live chain. Canonical 7-contract set
  // byte-verified on Unichain Sepolia (1301) against the arbitrum-sepolia
  // reference (see deployments/unichain-sepolia.json + docs/ops/poros-fallback-
  // change-list.md). Quotes on unichain route relayer-first with the Poros
  // Uniswap v3 adapter as the fallback lane (routeSource on the response).
  unichain: { name: "Unichain", chainIdNumeric: 130, explorer: "uniscan", status: "live", settlementChainIdNumeric: 1301 },
  // unichain-mainnet (SP-07 cutover, 2026-12-28 — docs/ops/unichain-mainnet-config.md
  // §9 steps 1+3, §11): 10th live label. The F4 contract set is LIVE on chain 130 at
  // the predicted CREATE2 addresses (broadcast 2026-12-28; independent verify receipt
  // 25/25 core gates, sha256 e9f661e8…; the registry lands from the operator machine
  // as deployments/unichain-mainnet.json). settlementChainIdNumeric = 130: this label
  // is MAINNET-both-sides. Backed by NO active network yet (NETWORK_BACKED_CHAIN has
  // no row — quotes on this label settle DB-simulated with honest labels until an
  // operator decision points SKIA_BACKED_CHAIN / SKIA_EVM_NETWORK at it). Gate B
  // stays OFF: the adapter lane is QUOTABLE (CHAIN_CONFIGS, same commit), never
  // executable by this change.
  "unichain-mainnet": { name: "Unichain Mainnet", chainIdNumeric: 130, explorer: "uniscan", status: "live", settlementChainIdNumeric: 130 },
  // DORMANT — no deployment, no testing, not Phase 1 (operator decision 2026-11-13).
  taiko: { name: "Taiko", chainIdNumeric: 167000, explorer: "taikoscan", status: "dormant", settlementChainIdNumeric: null },
  bsc: { name: "BNB Chain", chainIdNumeric: 56, explorer: "bscscan", status: "dormant", settlementChainIdNumeric: null },
  polygon: { name: "Polygon", chainIdNumeric: 137, explorer: "polygonscan", status: "dormant", settlementChainIdNumeric: null },
  // hyperevm (v0.4.5): STAGED, not deployed — dormant by registry semantics. Mainnet id 999
  // probe-verified (rpc.hyperliquid.xyz/evm); testnet 998 desk-verified, pre-furnished
  // (EntryPoint v0.7 + all three CREATE2 proxies); deployment pre-verified in simulation.
  // Flips to live when the fire sequence lands (0.005-0.05 HYPE, operator faucet claim).
  hyperevm: { name: "HyperEVM", chainIdNumeric: 999, explorer: "hyperliquid-explorer", status: "dormant", settlementChainIdNumeric: null },
};

export const CHAIN_IDS = Object.keys(CHAINS) as ChainId[];
export const LIVE_CHAIN_IDS = CHAIN_IDS.filter((c) => CHAINS[c].status === "live");
export const DORMANT_CHAIN_IDS = CHAIN_IDS.filter((c) => CHAINS[c].status === "dormant");
export function isChainDormant(chainId: ChainId): boolean {
  return CHAINS[chainId]?.status === "dormant";
}

export const SUPPORTED_TOKENS = ["LUSD", "PYUSD", "USDS", "USDC", "USDT", "GHO", "DAI"] as const;
export type TokenSymbol = (typeof SUPPORTED_TOKENS)[number];

/** Decimals per token (simulation; matches mainnet values). */
export const TOKEN_DECIMALS: Record<TokenSymbol, number> = {
  USDC: 6,
  USDT: 6,
  PYUSD: 6,
  DAI: 18,
  LUSD: 18,
  USDS: 18,
  GHO: 18,
};

/** x-agent-tiers from the spec. Rebates are feature-flagged off (planned v1.8.0). */
export const AGENT_TIERS = [
  { name: "Bronze", threshold: 100, rebateRate: "0.5%" },
  { name: "Silver", threshold: 1000, rebateRate: "1%" },
  { name: "Gold", threshold: 10000, rebateRate: "2%" },
] as const;
export type TierName = "Bronze" | "Silver" | "Gold" | "None";

export const X402_PRICES = {
  quote: "100", // 0.0001 USDC in 6-decimals base units (example from spec)
  execution: "1000", // 0.001 USDC
} as const;

/** Stablecoin reference rates with tiny simulated spreads. All ~1.00.
 *  DISPLAY/VALUATION ONLY (usdValue, tier volume, portfolio, reveal notional)
 *  — quote pricing does NOT use this table: the desk quotes stables AT PAR
 *  inside the quoting envelope (see quote-math.ts, desk model v2). */
export const TOKEN_REFERENCE_RATE: Record<TokenSymbol, number> = {
  USDC: 1.0,
  USDT: 0.9998,
  DAI: 0.9995,
  USDS: 1.0001,
  GHO: 0.9997,
  LUSD: 0.9989,
  PYUSD: 1.0002,
};

/** ---------------- Layer info (GET /api/layer-info) ---------------- */

export interface XTestnetContract {
  address: string;
  decimals?: number;
  note: string;
}

/** One row of the canonical 7-chain deployment matrix (v0.2.0 "Pentad"). */
export interface CanonicalChainEntry {
  key: string;
  chainId: number;
  nativeSymbol: string;
  explorer: string | null;
  deployedAt: string;
  swapErc20: string;
  paymaster: string | null;
  registryTxHashesCaptured: boolean;
}

/** The full canonical deployment matrix — derived from deployments/*.json. */
export interface CanonicalSetInfo {
  release: string;
  note: string;
  canonicalAddresses: { factory: string; swapErc20: string; paymaster: string | null };
  chains: CanonicalChainEntry[];
}

/** Live testnet deployment facts (mirrors info.x-testnet in the MVP spec). */
export interface XTestnetOperationalWallets {
  deployer: string;
  relayer: string;
  treasury: string;
  sponsor: string;
  paymasterSigner?: string;
  feeRecipient?: string;
  setFeeWalletTxHash?: string;
  note?: string;
}

export interface XTestnetInfo {
  active: boolean;
  milestone: string;
  settlementNetwork: {
    key: string;
    chainIdNumeric: number;
    rpc: string;
    explorer: string | null;
    deployedAt: string;
    registrySource: string;
  };
  contracts: Record<string, XTestnetContract>;
  operationalWallets?: XTestnetOperationalWallets;
  deterministicDeployment?: {
    universalProxy: string;
    proxyKind: string;
    skiaFactory: string;
    factorySalt: string;
    factorySaltPreimage: string;
    note: string;
  };
  canonicalSet?: CanonicalSetInfo;
  real: string[];
  simulated: string[];
  explorerVerification: { rule: string; whenExplorerNull: string; whenExplorerSet: string };
  custodyWarning: string;
  promotion: string;
  references: string[];
}

export interface LayerInfo {
  layers: {
    name: string;
    "x-deployment-layer": string;
    "x-monetization-model": string;
    rateLimitPolicy: string;
  }[];
  /** C10 + CONTRACT-5: each entry now carries the chain's Phase-1 status and
   *  the REAL settlement (testnet) id behind the label (null = dormant). */
  supportedChains: {
    name: string;
    chainIdNumeric: number;
    status: ChainStatus;
    settlementChainIdNumeric: number | null;
  }[];
  supportedTokens: string[];
  xTestnet?: XTestnetInfo;
  signedBuilderMessage: {
    message: string;
    signature: string;
    verificationHint: {
      builderWallet: string;
      nostrPubkey: string;
      ipfsCid: string;
      torOnionHash: string;
      validUntil: string;
    };
  };
}

/** ---------------- Quote ---------------- */

export interface QuoteRequest {
  chainId: ChainId;
  tokenIn: string;
  tokenOut: string;
  amountIn: string; // decimal string
  expiry?: string; // ISO date-time, optional
}

/** The signed order skeleton the taker commits to and reveals. REAL EIP-712 maker signature. */
export interface UnsignedIntent {
  signerWallet: string; // maker = Skia relayer
  signerToken: string; // token address of tokenOut
  signerAmount: string; // uint256 base units of tokenOut
  senderWallet: string; // taker
  senderToken: string; // token address of tokenIn
  senderAmount: string; // uint256 base units of tokenIn
  protocolFee: string; // uint256
  nonce: string; // uint256, AirSwap order nonce (distinct from commitNonce)
  expiry: string; // uint256 unix seconds
  makerSignature: string; // 65-byte r||s||v EIP-712 (SwapERC20 v4 domain)
  signatureType: number; // 0 = EIP-712
}

/** One probe row of the route-decision evidence pack (additive, 2026-12-04).
 *  Every tier the adapter checks lands here with its outcome AT the anchor
 *  block, so the fallback decision is reproducible and auditable. */
export interface PorosRouteProbe {
  /** Which read the row records: pool discovery or the venue quote call. */
  stage: "discovery" | "quote";
  /** Fee tier probed, TRUE bps. */
  feeTierBps: number;
  /** Pool probed (null when discovery could not resolve one). */
  pool: string | null;
  /** Verified outcome at the anchor block — or "unreachable" when the probe
   *  failed for transport/state reasons and the answer is UNKNOWN. */
  outcome:
    | "liquid"
    | "no_pool"
    | "zero_liquidity"
    | "quoted"
    | "zero_quote"
    | "reverted"
    | "unreachable";
  /** Short reason string for non-clear outcomes (revert data / transport error). */
  detail?: string;
}

/** Poros fallback-route detail (additive, 2026-12-03; evidence fields 2026-12-04).
 *  Present on QuoteResponse only when routeSource names a non-relayer lane;
 *  token addresses are the RESOLVED venue-side contracts so a caller never
 *  guesses which USDC answered. */
export interface PorosRoute {
  /** Adapter that produced the route ("uniswap-v3" = adapter #1). */
  adapter: string;
  /** Venue chain id the route executes on (EIP-155; 1301 for Unichain Sepolia). */
  venueChainIdNumeric: number;
  /** Resolved token contracts on the venue chain. */
  tokenInAddress: string;
  tokenOutAddress: string;
  /** Pool the route clears through (null = venue-level route without a single pool). */
  poolAddress: string | null;
  /** Pool fee tier in TRUE bps (uniswap-v3: 1 | 5 | 30 | 100 — the 0.01%..1% pools), null when unknown. */
  feeTierBps: number | null;
  /** Where the quoted addresses came from (documentation pins, never invented). */
  sources: string[];
  /** Anchor block (2026-12-04): every probe read was PINNED to it — re-probing
   *  at this block must reproduce the evidence. Absent on pre-2026-12-04 rows. */
  blockNumber?: number;
  /** Advisory (2026-12-07, AC-F304-a precursory): venue head re-read at quote
   *  completion minus the anchor — how far the pin had drifted by the time the
   *  evidence pack was complete. ADVISORY ONLY: nothing server-side gates on
   *  it; the executor (F-304 dual-path settle) consumes it. Absent when the
   *  advisory read failed or came back non-positive. */
  anchorLagBlocks?: number;
  /** true (2026-12-04) = at least one tier probe was "unreachable"
   *  (transport-class): the best-pool comparison was INCOMPLETE even though a
   *  route was found. Absent/false = every probe completed. */
  degraded?: boolean;
  /** Per-tier probe evidence — the fallback-decision evidence pack. */
  probes?: PorosRouteProbe[];
  note: string;
}

export interface QuoteResponse {
  quoteId: string;
  chainId: ChainId;
  tokenIn: string;
  tokenOut: string;
  amountIn: string; // decimal string
  amountOut: string; // decimal string
  rate: string; // effective rate
  dynamicFeeApplied: string; // envelope-derived fee, e.g. "12.35 bps" (realizes the 4–8 bps net spread against jitter)
  tier: TierName;
  expiry: string; // ISO date-time
  /** Signed relayer order. NULL on Poros fallback routes: the venue route is not
   *  a maker offer, and inventing a signature is never an option (AC-F303-01:
   *  "no Skia maker signature produced" for fallback-sourced routes). Always
   *  present and unchanged on relayer-sourced responses. */
  unsignedIntent: UnsignedIntent | null; // signed order — verifiable, self-settleable
  /** Settlement fields mirrored from the AirSwap SwapERC20 struct (address/uint256 forms).
   *  On Poros fallback routes signerWallet is the zero address (no maker) and the
   *  token addresses are the venue-side contracts. */
  signerWallet: string; // maker = Skia relayer (zero address on fallback routes)
  signerToken: string; // token address of tokenOut
  signerAmount: string; // uint256 base units of tokenOut
  senderToken: string; // token address of tokenIn
  senderAmount: string; // uint256 base units of tokenIn
  protocolFee: string; // uint256, bps ("0" on fallback routes)
  layer: "sovereign" | "edge";
  /** QUOTE-TIME honesty signal (R4-17, v0.4.5): will this quote settle through a
   *  REAL SwapERC20 transaction ("on-chain") or DB-simulated ("simulated")?
   *  NULL on Poros fallback routes — the SwapERC20 rail is not the execution
   *  path there; the route block carries the venue facts instead. Same predicate
   *  as reveal (isChainBacked) on relayer routes; front ends MUST surface it and
   *  MUST NOT link a simulated result to an explorer. */
  settlementMode: "on-chain" | "simulated" | null;
  /** POROS (additive, 2026-12-03): which lane filled the quote. "relayer" = the
   *  Skia maker network (signed order above); anything else names the fallback
   *  adapter and the route block carries the venue facts. Absent on legacy
   *  responses — treat missing as "relayer" for backward compatibility. */
  routeSource?: "relayer" | "uniswap-v3";
  /** Present iff routeSource is a fallback adapter. */
  route?: PorosRoute;
}

export interface QuoteError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  retryable: boolean;
}

/** ---------------- Commit / Reveal (MEV-safe execution) ---------------- */

export interface CommitRequest {
  commitmentHash: string; // keccak256(abi.encodePacked(order fields + nonce + expiry)) — EVM-real
  commitNonce: string; // commit-phase anti-replay value (bytes32)
  signerWallet: string;
  signerToken: string;
  signerAmount: string; // uint256
  senderWallet: string;
  senderToken: string;
  senderAmount: string; // uint256
  commitmentExpiry: string; // ISO date-time
  chainId?: ChainId;
  quoteId?: string;
}

export interface CommitResponse {
  commitId: string;
  status: string; // "committed"
  revealDeadline: string; // ISO date-time
}

/** The exact 9-field AirSwap SwapERC20 struct + 2 auxiliary fields. DO NOT RENAME. */
export interface AirSwapOrder {
  nonce: string; // uint256
  expiry: string; // uint256
  signerWallet: string; // maker
  signerToken: string; // taker's buyToken
  signerAmount: string; // uint256
  protocolFee: string; // uint256
  senderWallet: string; // taker, must match msg.sender at settlement
  senderToken: string; // taker's sellToken
  senderAmount: string; // uint256
  signature: string; // EIP-712 maker signature from signerWallet (SwapERC20 v4 domain, REAL)
  signatureType: number; // 0 for EIP-712
}

export interface RevealRequest {
  commitId: string;
  order: AirSwapOrder;
}

export interface RevealResponse {
  orderId: string;
  txHash: string;
  status: "executed";
  order: AirSwapOrder;
  settlement: {
    chainId: ChainId;
    soldToken: string;
    soldAmount: string; // decimal string
    boughtToken: string;
    boughtAmount: string; // decimal string
  };
  /** true = settled via a REAL SwapERC20 transaction (chain adapter); false = DB-simulated settlement. */
  onChain: boolean;
  blockNumber?: number;
  explorerUrl?: string | null;
  /** On-chain entry point used when onChain (swap = bound sender, swapAnySender = open order). */
  entryPoint?: "swap" | "swapAnySender";
}

/** ---------------- Edge payment (legacy wire naming: "x402") ----------------
 *  NAMING HONESTY (PH0-5): this is Skia's OWN pay-and-resubmit protocol —
 *  402 + X-Payment-Request header, out-of-band settlement, bearer-address
 *  correlation. It is NOT the x402 standard. `X402PaymentRequest` /
 *  `x402Version` are the server's legacy WIRE names and stay for
 *  compatibility; the honest type home is packages/skia-sdk/src/payment.ts
 *  (SkiaPaymentRequest) and the delta table in packages/skia-sdk/README.md. */

export interface X402PaymentRequest {
  x402Version: 1;
  scheme: "erc20";
  network: string; // e.g. "base"
  payTo: string; // server revenue wallet
  asset: { tokenAddress: string; symbol: string; decimals: number };
  amount: string; // base units
  paymentId: string;
  purpose: string; // "quote" | "execution"
  memo: string;
}

export interface PaymentVerificationRequest {
  paymentId: string;
  payer?: string;
  amount?: string;
  currency: { tokenAddress: string; symbol: string };
}

export interface PaymentVerification {
  paymentId: string;
  payer: string;
  amount?: string;
  currency: { tokenAddress: string; symbol: string };
  status: "pending" | "confirmed" | "failed";
  timestamp: string;
  validatedAgainstSupportedTokens: boolean;
}

/** ---------------- Tiers / Leaderboard / Rebate / Webhooks ---------------- */

export interface TierStatus {
  agentId: string;
  currentTier: TierName;
  paidQuotes24h: number;
  volume24h: string;
  fraudScore: number; // reserved, always 0 in v1.6.3
  latencyScoreMs: number; // reserved, always 0 in v1.6.3
  nextThreshold: { tier: string; threshold: number; rebateRate: string } | null;
  progressPct: number; // wallet-app convenience addition
}

export interface TierHistoryRecord {
  auditId: string;
  agentId: string;
  oldTier: string;
  newTier: string;
  reason: string;
  metricsSnapshot: Record<string, unknown>;
  effectiveAt: string;
}

export interface Leaderboard {
  period: string;
  topAgents: {
    agentId: string;
    volume: string;
    rebateEarned: string;
    rank: number;
    tier: "Bronze" | "Silver" | "Gold";
    lastClaimed: string | null;
    isYou?: boolean;
  }[];
}

export interface WebhookSubscriptionRequest {
  callbackUrl: string;
  events: string[];
  secretHint?: string;
}

export interface WebhookSubscriptionResponse {
  subscriptionId: string;
  createdAt: string;
  callbackUrl: string;
}

/** ---------------- Wallet-app extensions (not part of the upstream spec) ---------------- */

export interface BalanceEntry {
  chain: ChainId;
  token: TokenSymbol;
  amount: string; // decimal string
  usdValue: string; // decimal string
  tokenAddress: string;
  /** "on-chain" = read from the settlement chain (source of truth); "simulated" = DB-tracked. */
  source?: "on-chain" | "simulated";
}

/** Facts about the ACTIVE settlement network backing one app chain (testnet milestone). */
export interface SettlementNetworkInfo {
  key: string; // e.g. "local-anvil" | "arbitrum-sepolia"
  chainIdNumeric: number; // REAL chain id the EIP-712 domain is built from
  backedChain: ChainId; // the app chain whose settlement/balances are chain-backed
  explorerUrl: string | null;
  swapErc20: string; // deployed settlement contract
  tokens: { symbol: string; address: string; decimals: number }[];
  reachable: boolean; // last read attempt succeeded
}

export interface WalletSummary {
  address: string;
  label: string | null;
  createdAt: string;
  balances: BalanceEntry[];
  totalUsd: string;
  tier: TierStatus;
  /** TESTNET CUSTODIAL — the server holds this wallet's testnet key (dev storage). */
  custody?: "server-custodial" | "simulated" | "external";
  /** "eoa" = classic key wallet; "smart" = ERC-4337 SkiaAccount (Step 3). */
  walletType?: "eoa" | "smart";
  /** Present when walletType === "smart": the 4337 facts for the UI. */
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

export interface TradeRecord {
  id: string;
  txHash: string;
  chainId: ChainId;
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

/** Deterministic fake-but-valid-looking ERC20 addresses per (chain, token). */
export function tokenAddress(chain: ChainId, symbol: TokenSymbol): string {
  const seed = `${chain}:${symbol}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i++) {
    h1 = Math.imul(h1 ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + seed.charCodeAt(i) * (i + 1), 0x85ebca6b) >>> 0;
  }
  const hex = (h1.toString(16) + h2.toString(16)).padStart(16, "0");
  // Expand to 40 hex chars by re-hashing chunks deterministically
  let out = "";
  let state = hex;
  while (out.length < 40) {
    let next = "";
    for (let i = 0; i < state.length; i++) {
      next += ((parseInt(state[i], 16) ^ (state.charCodeAt((i + 3) % state.length) % 16))).toString(16);
    }
    state = next.slice(0, 32).padEnd(32, "5");
    out += state;
  }
  return "0x" + out.slice(0, 40);
}

/** Well-known identities from the spec */
export const RELAYER_WALLET = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"; // Skia relayer (maker) — default dev key: Anvil/Hardhat account #0, TEST ONLY. Runtime address = relayerAddress() (env RELAYER_PRIVATE_KEY overrides).
export const SERVER_REVENUE_WALLET = "0x9C4a7cec0FA6bFf974b6E7f1cbA1d4EeD9217c5A"; // x402 pay-to (edge)
export const API_VERSION_EDGE = "1.6.3";
export const API_VERSION_SOVEREIGN = "1.1.x";
