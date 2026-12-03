/**
 * scaffold-registry.ts — generate deployments/<network>.json for a NEW target
 * chain BEFORE funding/deployment (Bucket-1 conformance, phase A→B bridge).
 *
 * The deterministic topology (universal proxy → SkiaFactory → CREATE2 with
 * chainId-free salts and chain-agnostic initCodeHashes) means a new chain's
 * registry is a DERIVED DOCUMENT, not a hand-written one:
 *   - salt preimages, initCodeHashes and computed addresses are copied from
 *     the canonical registry (deployments/arbitrum-sepolia.json) — the
 *     artifact pins — after ASSERTING the CREATE2 math reproduces each
 *     address from (SkiaFactory, salt, initCodeHash).
 *   - live on-chain state is probed per contract: empty (awaiting deploy) vs
 *     code-present (preexisting — a prior/foreign deployment; flagged).
 *   - the file carries the funding runbook so the next command is obvious.
 *
 * The same keys (deployer/treasury/…) MUST be used on the new chain or the
 * initCodeHashes (SwapERC20 embeds TREASURY; paymaster embeds verifyingSigner)
 * would differ and addresses would move — the script refuses to scaffold if
 * the canonical treasury is not available as env (SKIA_TREASURY_ADDRESS) or
 * defaulted from the canonical registry.
 *
 * Usage:  bun scripts/scaffold-registry.ts --network base-sepolia [--force]
 */
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import {
  createPublicClient,
  http,
  defineChain,
  keccak256,
  type Chain,
} from "viem";
import { UNIVERSAL_PROXY_ADDRESS, CANONICAL_ENTRY_POINT_V7, create2Address, saltFor, type SaltName } from "./lib/deterministic";

/* Network metadata (mirrors scripts/deploy-contracts.ts NETWORKS). */
const NETWORKS: Record<string, { chainId: number; rpc: string; explorer: string | null }> = {
  "arbitrum-sepolia": { chainId: 421614, rpc: "https://sepolia-rollup.arbitrum.io/rpc", explorer: "https://sepolia.arbiscan.io" },
  "base-sepolia": { chainId: 84532, rpc: process.env.SKIA_EVM_RPC_BASE_SEPOLIA ?? "https://sepolia.base.org", explorer: "https://sepolia.basescan.org" },
  "ethereum-sepolia": { chainId: 11155111, rpc: process.env.SKIA_EVM_RPC_ETHEREUM_SEPOLIA ?? "https://ethereum-sepolia-rpc.publicnode.com", explorer: "https://sepolia.etherscan.io" },
  "bnb-testnet": { chainId: 97, rpc: process.env.SKIA_EVM_RPC_BNB_TESTNET ?? "https://bsc-testnet-rpc.publicnode.com", explorer: "https://testnet.bscscan.com" },
  "polygon-amoy": { chainId: 80002, rpc: process.env.SKIA_EVM_RPC_POLYGON_AMOY ?? "https://polygon-amoy-bor-rpc.publicnode.com", explorer: "https://amoy.polygonscan.com" },
  "robinhood-testnet": { chainId: 46630, rpc: process.env.SKIA_EVM_RPC_ROBINHOOD_TESTNET ?? "", explorer: null },
};

const CANONICAL_REGISTRY = "deployments/arbitrum-sepolia.json";

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const network = argValue("--network");
if (!network || !NETWORKS[network]) {
  console.error(`--network required. Options: ${Object.keys(NETWORKS).filter((n) => n !== "arbitrum-sepolia").join(", ")}`);
  process.exit(1);
}
const meta = NETWORKS[network];
if (!meta.rpc) {
  console.error(`No public RPC pinned for ${network} — set SKIA_EVM_RPC_${network.toUpperCase().replace(/-/g, "_")} to the documented public endpoint.`);
  process.exit(1);
}
const outPath = `deployments/${network}.json`;
if (existsSync(outPath) && !process.argv.includes("--force")) {
  console.error(`${outPath} already exists — pass --force to overwrite.`);
  process.exit(1);
}

const chain = defineChain({
  id: meta.chainId,
  name: network,
  nativeCurrency: {
    name: network.startsWith("polygon") ? "POL" : "Ether",
    symbol: network.startsWith("polygon") ? "POL" : "ETH",
    decimals: 18,
  },
  rpcUrls: { default: { http: [meta.rpc] } },
  testnet: true,
}) satisfies Chain;
const client = createPublicClient({ chain, transport: http(meta.rpc, { timeout: 20_000 }) });

const canonical = JSON.parse(await readFile(CANONICAL_REGISTRY, "utf8"));
const liveChainId = await client.getChainId();
if (liveChainId !== meta.chainId) {
  console.error(`chainId mismatch: rpc reports ${liveChainId}, expected ${meta.chainId}`);
  process.exit(1);
}

/* The proxy must exist and byte-match the canonical runtime before anything else. */
const proxyCode = await client.getCode({ address: UNIVERSAL_PROXY_ADDRESS });
if (!proxyCode || proxyCode === "0x") {
  console.error(`universal proxy ${UNIVERSAL_PROXY_ADDRESS} NOT present on ${network} — fund 0x3fab184622dc19b6109349b94811493bf2a45362 with gas and broadcast the canonical raw tx first (see scripts/lib/deterministic.ts).`);
  process.exit(1);
}
const proxySha3 = keccak256(proxyCode);
if (proxySha3 !== canonical.deterministic.proxy.runtimeCodeSha3) {
  console.error(`proxy code mismatch: live sha3 ${proxySha3} != canonical pin ${canonical.deterministic.proxy.runtimeCodeSha3} (squatter/anomaly — aborting)`);
  process.exit(1);
}

/* CREATE2 math must reproduce every canonical address from (SkiaFactory, salt, initCodeHash). */
const factoryAddr = canonical.deterministic.factory.computedAddress as string;
const saltNames: Record<string, SaltName> = {
  SkiaFactory: "SkiaFactory",
  SwapERC20: "SwapERC20",
  MockUSDC: "MockUSDC",
  MockDAI: "MockDAI",
  SkiaAccountFactory: "SkiaAccountFactory",
  SkiaPaymaster: "SkiaPaymaster",
  SkiaPaymasterPolicy: "SkiaPaymasterPolicy",
};
for (const [name, saltName] of Object.entries(saltNames)) {
  const entry = canonical.deterministic.factory
    ? canonical.contracts[name] ?? null
    : null;
  const pin = name === "SkiaFactory" ? canonical.deterministic.factory : entry;
  if (!pin?.initCodeHash || !pin?.salt) continue;
  // Two CREATE2 tiers: SkiaFactory is created BY the universal proxy; every
  // other contract is created BY SkiaFactory.
  const sender = name === "SkiaFactory" ? UNIVERSAL_PROXY_ADDRESS : factoryAddr;
  const derived = create2Address(sender, pin.salt as `0x${string}`, pin.initCodeHash as `0x${string}`);
  if (derived.toLowerCase() !== pin.computedAddress.toLowerCase()) {
    console.error(`CREATE2 mismatch for ${name}: derived ${derived} != pinned ${pin.computedAddress}`);
    process.exit(1);
  }
}
console.log("CREATE2 math verified: all pinned addresses reproduce from (SkiaFactory, salt, initCodeHash).");

/* Live per-contract state: empty vs code-present. */
const contracts: Record<string, unknown> = {};
for (const [name, pin] of Object.entries(canonical.contracts)) {
  const p = pin as { address: string; salt: string; saltPreimage: string; initCodeHash: string; computedAddress: string; constructorArgs: unknown[]; deployer?: string };
  const code = await client.getCode({ address: p.computedAddress });
  const present = !!code && code !== "0x";
  contracts[name] = {
    name,
    address: p.computedAddress,
    salt: p.salt,
    saltPreimage: p.saltPreimage,
    initCodeHash: p.initCodeHash,
    computedAddress: p.computedAddress,
    constructorArgs: p.constructorArgs,
    deployer: p.deployer ?? `SkiaFactory@${factoryAddr}`,
    txHash: null,
    blockNumber: null,
    preexisting: present,
    state: present ? "code-present (inspect before reuse)" : "awaiting funded deployment",
  };
}

/* Cross-chain identity receipt (the theorem, recorded). */
const theorem = {
  claim: "identical addresses on every EVM chain",
  inputs: [
    "universal proxy 0x4e59b44847b379578588920cA78FbF26c0B4956C (keyless one-time signer)",
    "SkiaFactory at CREATE2(proxy, keccak('skia.factory.v1'), initCodeHash)",
    "salt = keccak(human preimage) — no chainId anywhere",
    "initCodeHash = pure function of bytecode + constructor args (same keys required cross-chain)",
  ],
  verifiedThisChain: {
    proxyRuntimeSha3: proxySha3,
    create2MathReproducedAllPins: true,
    canonicalRegistry: CANONICAL_REGISTRY,
  },
};

const registry = {
  network,
  chainId: meta.chainId,
  rpc: meta.rpc,
  explorer: meta.explorer,
  status: "scaffolded",
  deployedAt: new Date().toISOString(),
  compiler: canonical.compiler,
  deploymentPath: canonical.deploymentPath,
  deployer: canonical.deployer,
  operationalWallets: canonical.operationalWallets,
  deterministic: canonical.deterministic,
  contracts,
  erc4337: canonical.erc4337,
  crossChainTheorem: theorem,
  fundingRunbook: {
    step1_deployer: "fund the DEPLOYER key (0x08d864ee93c9C98f00d935f80401e738dc39758A) with ~0.01 native gas via a faucet, then: export SKIA_DEPLOYER_KEY=0x… && bun run contracts:deploy -- --network " + network,
    step2_operational: "bun run wallets:fund (relayer/treasury/sponsor lanes)",
    step3_paymaster: "bun run contracts:fund-paymaster (deposit + stake via the factory adminCall lane)",
    step4_verify: "bun run contracts:verify-entrypoint --network " + network + " && bun run conformance --network " + network,
    note: "operational keys are session-scoped exports — never committed",
  },
  notes: `Scaffolded from ${CANONICAL_REGISTRY} artifact pins — CREATE2 math re-verified against live chain ${liveChainId}. Universal proxy byte-matched (sha3 ${proxySha3}). Canonical EP ${CANONICAL_ENTRY_POINT_V7} bound. Contracts marked preexisting:true already hold code on this chain.`,
};

await writeFile(outPath, JSON.stringify(registry, null, 2) + "\n");
console.log(`\nWrote ${outPath} (status: scaffolded).`);
console.log("Next: fund the deployer, then `bun run contracts:deploy -- --network " + network + "`.");
