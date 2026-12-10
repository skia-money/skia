/**
 * chain/network.ts — the ACTIVE settlement network for the Skia testnet milestone.
 *
 * Source of truth: deployments/<network>.json (written by scripts/deploy-contracts.ts,
 * verified by scripts/verify-deployment.ts). The adapter never hardcodes addresses.
 *
 * Chain model (post CONTRACT-5 cutover, 2026-11-13):
 *   - App chains: 10 labels — 7 LIVE (ethereum | arbitrum | base | robinhood |
 *     mantle | ink | xlayer, each bound to a live canonical testnet) + 3 DORMANT
 *     (taiko | bsc | polygon — no deployment, not tested, not Phase 1).
 *   - BACKED_CHAIN is the single app chain whose settlement and balances are
 *     backed by the ACTIVE (singular) deployed contract set; every other label
 *     settles DB-simulated with honest labels.
 *   - The active NETWORK (local-anvil in dev, arbitrum-sepolia once funded)
 *     carries the deployed SwapERC20 + mock tokens. Its REAL numeric chain id
 *     (31337 / 421614) is what EIP-712 domains are built from — signatures must
 *     verify on the chain that actually settles, not on the app label.
 *   - All other app chains remain DB-simulated (honest labels in the UI).
 *
 * Env:
 *   SKIA_EVM_NETWORK      active network key (default "local-anvil")
 *   SKIA_EVM_RPC_<KEY>    RPC override, e.g. SKIA_EVM_RPC_ARBITRUM_SEPOLIA
 *   SKIA_BACKED_CHAIN     app chain backed by the active network (default "arbitrum")
 *   SKIA_DEPLOYER_KEY | SKIA_RELAYER_KEY | SKIA_TREASURY_KEY | SKIA_SPONSOR_KEY
 *                         four-role operational keys (Task 17 topology)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { defineChain, type Chain } from "viem";
import { arbitrumSepolia, baseSepolia, bscTestnet, polygonAmoy, sepolia } from "viem/chains";
import { ChainError } from "@/lib/server/chain/errors";
import { ChainId } from "@/lib/wallet-types";

/**
 * Canonical-set networks (multi-chain testnet milestone).
 * The ACTIVE network stays singular (SKIA_EVM_NETWORK) — one registry, one
 * settlement chain at a time. Additional keys make the port surface config-only.
 * The seven canonical-set chains (v0.2.0 "Pentad" cutover, 2026-11-10):
 *   ethereum-sepolia, base-sepolia, arbitrum-sepolia, robinhood-testnet,
 *   mantle-sepolia, ink-sepolia, xlayer-testnet — byte-identical addresses.
 *   unichain-sepolia joined 2026-12-03 (Poros MVP1): canonical set byte-verified
 *   on chain 1301 against the arbitrum-sepolia reference (parity probe, all nine
 *   addresses IDENTICAL).
 */
export type NetworkKey =
  | "local-anvil"
  | "arbitrum-sepolia"
  | "base-sepolia"
  | "ethereum-sepolia"
  | "polygon-amoy"
  | "bnb-testnet"
  | "robinhood-testnet"
  | "mantle-sepolia"
  | "ink-sepolia"
  | "xlayer-testnet"
  | "unichain-sepolia";

interface DeploymentRegistry {
  network: string;
  chainId: number;
  rpc: string;
  explorer: string | null;
  deployedAt: string;
  compiler: string;
  deploymentPath?: string;
  deployer: string;
  contracts: Record<
    string,
    { address: string; txHash: string; blockNumber: number; constructorArgs: unknown[] }
  >;
  /** Five-role operational topology — ADDRESSES ONLY (keys live in .env). */
  operationalWallets?: OperationalWallets;
  /** Deterministic deployment topology (universal proxy → factory → CREATE2). */
  deterministic?: DeterministicInfo;
  /** ERC-4337 account stack (Step 3): canonical EP + forked factory/paymaster. */
  erc4337?: Erc4337Registry;
  /** Desk-side sponsorship budget policy (hardening Task 23; documentation of
   *  the live defaults in src/lib/server/sponsor-budget.ts). */
  sponsorBudget?: SponsorBudgetPolicy;
  notes: string;
}

/** Sponsorship-budget automation policy (registry `sponsorBudget` block). */
export interface SponsorBudgetPolicy {
  perWalletPerDayEth: string;
  paymasterMinFloatEth: string;
  paymasterRefillTargetEth: string;
  sponsorRefillMaxPerDayEth: string;
  automation: string;
  ledger: string;
  invariants?: string;
  addedAt?: string;
  task?: string;
}

/** ERC-4337 account-stack facts (registry `erc4337` block, Task 19/Step 3). */
export interface Erc4337Registry {
  entryPoint: {
    address: string;
    kind: string;
    verifiedBehavior?: string;
  };
  accountFactory: {
    name: string;
    address: string;
    saltPreimage: string;
    fork: string;
    accountAddressFormula: string;
  };
  paymaster: {
    name: string;
    address: string;
    saltPreimage: string;
    fork: string;
    verifyingSigner: string;
    funder: string;
  };
  note?: string;
}

/** Universal-proxy → SkiaFactory → CREATE2 topology (Task 18). */
export interface DeterministicInfo {
  proxy: {
    address: string;
    kind: string;
    preexisting: boolean;
    runtimeCodeSha3: string;
    signer: string;
    nonce: number;
    fundingTxHash?: string;
    broadcastTxHash?: string;
  };
  factory: {
    name: string;
    address: string;
    salt: string;
    saltPreimage: string;
    initCodeHash: string;
    computedAddress: string;
    txHash: string | null;
    blockNumber: number | null;
    constructorArgs: unknown[];
    owner: string;
    preexisting: boolean;
  };
  saltPreimages?: Record<string, string>;
  note?: string;
}

export interface OperationalWallets {
  deployer: string;
  relayer: string;
  treasury: string;
  sponsor: string;
  /** Off-chain sponsorship ticket signer (never needs gas). */
  paymasterSigner?: string;
  /** Active SwapERC20 feeWallet (set via setFeeWallet; recorded for transparency). */
  feeRecipient?: string;
  setFeeWalletTxHash?: string;
  /** How feeWallet was wired (constructor arg in the deterministic deployment). */
  feeWiring?: string;
}

export interface DeployedToken {
  symbol: string;
  address: string;
  decimals: number;
}

export interface NetworkConfig {
  key: NetworkKey;
  chainIdNumeric: number;
  rpcUrl: string;
  explorerUrl: string | null;
  viemChain: Chain;
  swapErc20: string;
  /** Deployed mock tokens by symbol (the on-chain token set for balances + settlement). */
  tokens: Record<string, DeployedToken>;
  /** Four-role operational wallets (addresses; absent in legacy registries). */
  operationalWallets?: OperationalWallets;
  /** Deterministic deployment topology (absent in legacy registries). */
  deterministic?: DeterministicInfo;
  /** ERC-4337 account stack (absent in legacy registries). */
  erc4337?: Erc4337Registry;
  deployedAt: string;
}

const NETWORKS_DIR = path.join(process.cwd(), "deployments");

/**
 * Per-network gas policy for the 4337 stack (userOp gasFees word).
 * The old 0.01 gwei constant was Arbitrum-tuned; each chain has a different
 * fee market (measured Bucket-1 phase-A observations in the comments):
 *   - arbitrum-sepolia: calm L2, tiny priority (the original tuning).
 *   - base-sepolia:     OP-stack, baseFee ~0.005 gwei observed.
 *   - ethereum-sepolia: real L1 auction — priority must be ~1 gwei to land.
 *   - bnb-testnet:      header baseFee reads 0; validators enforce a gasPrice
 *                       floor (~1–10 gwei) — keep maxFee well above it. [Bucket 2
 *                       since Nov 2, 2026 — key kept config-only.]
 *   - polygon-amoy:     Bor PoS — baseFee runs at gwei-tens scale; fallback 30
 *                       gwei, priority 1 gwei (promoted to testnet scope Nov 9).
 *   - robinhood-testnet: Nitro-based (expected Arbitrum-like); tune after the
 *                       first live probe on the documented RPC.
 *   - mantle-sepolia:    OP-stack-family L2; low baseFee observed — mirror the
 *                       base-sepolia posture until the first live userOp.
 *   - ink-sepolia:       OP-stack (gelato RPC); mirror base-sepolia.
 *   - xlayer-testnet:    OKB-gas L2; conservative fallback until first userOp.
 * maxFee = baseFee*2 + priority with the fallback baseFee when the block
 * header omits baseFeePerGas.
 */
export interface NetworkGasPolicy {
  maxPriorityWei: bigint;
  fallbackBaseFeeWei: bigint;
}

export const NETWORK_GAS_POLICY: Record<NetworkKey, NetworkGasPolicy> = {
  "local-anvil": { maxPriorityWei: 10_000_000n, fallbackBaseFeeWei: 100_000_000n },
  "arbitrum-sepolia": { maxPriorityWei: 10_000_000n, fallbackBaseFeeWei: 100_000_000n },
  "base-sepolia": { maxPriorityWei: 1_000_000n, fallbackBaseFeeWei: 5_000_000n },
  "ethereum-sepolia": { maxPriorityWei: 1_000_000_000n, fallbackBaseFeeWei: 1_000_000_000n },
  "bnb-testnet": { maxPriorityWei: 1_000_000_000n, fallbackBaseFeeWei: 9_000_000_000n },
  "polygon-amoy": { maxPriorityWei: 1_000_000_000n, fallbackBaseFeeWei: 30_000_000_000n },
  "robinhood-testnet": { maxPriorityWei: 10_000_000n, fallbackBaseFeeWei: 100_000_000n },
  "mantle-sepolia": { maxPriorityWei: 1_000_000n, fallbackBaseFeeWei: 5_000_000n },
  "ink-sepolia": { maxPriorityWei: 1_000_000n, fallbackBaseFeeWei: 5_000_000n },
  "xlayer-testnet": { maxPriorityWei: 1_000_000n, fallbackBaseFeeWei: 50_000_000n },
  // OP-stack L2; mirror the base-sepolia posture until the first live userOp.
  "unichain-sepolia": { maxPriorityWei: 1_000_000n, fallbackBaseFeeWei: 5_000_000n },
};

/** Default app-chain backing per network (drives honest UI labels).
 *  CONTRACT-5 cutover (2026-11-13): every canonical testnet now backs its own
 *  app-chain label. Only ONE network is ACTIVE at a time (SKIA_EVM_NETWORK);
 *  whichever it is, its label settles on-chain and every OTHER label — live or
 *  dormant — settles DB-simulated with honest labels. Dormant labels
 *  (taiko/bsc/polygon) have NO network backing them, ever, in Phase 1. */
export const NETWORK_BACKED_CHAIN: Record<NetworkKey, ChainId | null> = {
  "local-anvil": "arbitrum",
  "arbitrum-sepolia": "arbitrum",
  "base-sepolia": "base",
  "ethereum-sepolia": "ethereum",
  "bnb-testnet": "bsc", // dormant label — network key kept config-only, zero Phase-1 role
  "polygon-amoy": "polygon", // dormant label — same posture as bnb-testnet
  "robinhood-testnet": "robinhood", // CONTRACT-5: label wired to the live 46630 deployment
  "mantle-sepolia": "mantle", // CONTRACT-5: label wired to the live 5003 deployment
  "ink-sepolia": "ink", // CONTRACT-5: label wired to the live 763373 deployment
  "xlayer-testnet": "xlayer", // CONTRACT-5: label wired to the live 1952 deployment
  "unichain-sepolia": "unichain", // Poros MVP1 (2026-12-03): label wired to the live 1301 deployment
};

/** The single app chain backed by the active network (label follows the network). */
export const BACKED_CHAIN: ChainId =
  (process.env.SKIA_BACKED_CHAIN as ChainId | undefined) ??
  NETWORK_BACKED_CHAIN[(process.env.SKIA_EVM_NETWORK as NetworkKey | undefined) ?? "local-anvil"] ??
  "arbitrum";

export function isChainBacked(chainId: ChainId): boolean {
  return chainId === BACKED_CHAIN;
}

function loadRegistry(network: NetworkKey): DeploymentRegistry {
  const file = path.join(NETWORKS_DIR, `${network}.json`);
  // Fail LOUDLY and TYPED when the active network's address source of truth
  // is absent from the running bundle (standalone output + process.chdir:
  // deployments/ must be traced into .next/standalone, see next.config.ts
  // outputFileTracingIncludes). Registry-backed surfaces refuse 503 with a
  // registry-declared code — never a raw fs ENOENT reaching a bare 500.
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (err) {
    throw new ChainError(
      503,
      "DEPLOYMENT_REGISTRY_MISSING",
      `Deployment registry for the active network "${network}" is missing or unreadable at ${file} (${
        err instanceof Error ? err.message : String(err)
      }). The server cannot resolve contract addresses for registry-backed surfaces — operator fix: ship deployments/ in the running bundle (next.config outputFileTracingIncludes) or point SKIA_EVM_NETWORK at a provisioned network. Not client-retryable.`,
      false
    );
  }
  let registry: DeploymentRegistry;
  try {
    registry = JSON.parse(raw) as DeploymentRegistry;
  } catch {
    throw new ChainError(
      503,
      "DEPLOYMENT_REGISTRY_MISSING",
      `Deployment registry at ${file} is not valid JSON — refusing rather than guessing at contract addresses. Operator fix: restore the registry file and redeploy.`,
      false
    );
  }
  if (registry.network !== network) {
    throw new Error(`Deployment registry mismatch: ${file} declares network "${registry.network}"`);
  }
  return registry;
}

function viemChainFor(network: NetworkKey, chainIdNumeric: number, rpcUrl: string): Chain {
  const withRpc = (base: Chain): Chain => ({
    ...base,
    ...(rpcUrl !== base.rpcUrls.default.http[0]
      ? { rpcUrls: { ...base.rpcUrls, default: { http: [rpcUrl] } } }
      : {}),
  });
  switch (network) {
    case "arbitrum-sepolia":
      return withRpc(arbitrumSepolia);
    case "base-sepolia":
      return withRpc(baseSepolia);
    case "ethereum-sepolia":
      return withRpc(sepolia);
    case "bnb-testnet":
      return withRpc(bscTestnet);
    case "polygon-amoy":
      return withRpc(polygonAmoy);
    case "robinhood-testnet":
      return defineChain({
        id: chainIdNumeric,
        name: "Robinhood Chain Testnet",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: { default: { http: [rpcUrl] } },
        testnet: true,
      });
    case "mantle-sepolia":
      return defineChain({
        id: chainIdNumeric,
        name: "Mantle Sepolia",
        nativeCurrency: { name: "Mantle", symbol: "MNT", decimals: 18 },
        rpcUrls: { default: { http: [rpcUrl] } },
        testnet: true,
      });
    case "ink-sepolia":
      return defineChain({
        id: chainIdNumeric,
        name: "Ink Sepolia",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: { default: { http: [rpcUrl] } },
        testnet: true,
      });
    case "xlayer-testnet":
      return defineChain({
        id: chainIdNumeric,
        name: "X Layer Testnet",
        nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
        rpcUrls: { default: { http: [rpcUrl] } },
        testnet: true,
      });
    case "unichain-sepolia":
      return defineChain({
        id: chainIdNumeric,
        name: "Unichain Sepolia",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: { default: { http: [rpcUrl] } },
        testnet: true,
      });
    case "local-anvil":
      return defineChain({
        id: chainIdNumeric,
        name: "Skia Local Anvil",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: { default: { http: [rpcUrl] } },
        testnet: true,
      });
  }
}

function buildConfig(network: NetworkKey): NetworkConfig {
  const registry = loadRegistry(network);
  const rpcUrl =
    process.env[`SKIA_EVM_RPC_${network.toUpperCase().replace(/-/g, "_")}`] ?? registry.rpc;
  console.log(`[network] active=${network} rpcUrl=${rpcUrl}`);
  const swapErc20 = registry.contracts["SwapERC20"]?.address;
  if (!swapErc20) {
    throw new Error(`No SwapERC20 in deployments/${network}.json — run contracts:deploy.`);
  }
  const tokens: Record<string, DeployedToken> = {};
  for (const [name, entry] of Object.entries(registry.contracts)) {
    if (!name.startsWith("Mock")) continue;
    const [label, symbol, decimals] = entry.constructorArgs as [string, string, number];
    tokens[symbol] = { symbol, address: entry.address, decimals };
  }
  return {
    key: network,
    chainIdNumeric: registry.chainId,
    rpcUrl,
    explorerUrl: registry.explorer ?? null,
    viemChain: viemChainFor(network, registry.chainId, rpcUrl),
    swapErc20,
    tokens,
    operationalWallets: registry.operationalWallets,
    deterministic: registry.deterministic,
    erc4337: registry.erc4337,
    deployedAt: registry.deployedAt,
  };
}

let cached: NetworkConfig | null = null;

/** ERC-4337 stack facts (throws when the registry predates Step 3). */
export function erc4337Info(): Erc4337Registry {
  const info = getNetwork().erc4337;
  if (!info) throw new Error(`No erc4337 block in the ${getNetwork().key} registry — run contracts:deploy.`);
  return info;
}

/** Active network config (cached per process). Throws when the registry is missing. */
export function getNetwork(): NetworkConfig {
  if (!cached) {
    const key = (process.env.SKIA_EVM_NETWORK as NetworkKey | undefined) ?? "local-anvil";
    if (!(key in NETWORK_GAS_POLICY)) {
      throw new Error(
        `Unknown SKIA_EVM_NETWORK "${key}" (expected one of: ${Object.keys(NETWORK_GAS_POLICY).join(" | ")}).`
      );
    }
    cached = buildConfig(key);
  }
  return cached;
}

/** EIP-712 settlement domain facts for an app chain, or null when not backed. */
export function settlementDomainFor(
  chainId: ChainId
): { verifyingContract: `0x${string}`; chainIdNumeric: number } | null {
  if (!isChainBacked(chainId)) return null;
  const net = getNetwork();
  return { verifyingContract: net.swapErc20 as `0x${string}`, chainIdNumeric: net.chainIdNumeric };
}

/** Human-readable summary for UI/logging. */
export function describeNetwork(net: NetworkConfig): string {
  const symbols = Object.keys(net.tokens).join("/") || "none";
  return `${net.key} (chainId ${net.chainIdNumeric}, SwapERC20 ${net.swapErc20}, tokens: ${symbols})`;
}
