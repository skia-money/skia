/**
 * funding-probe.ts — operator wallet funding verification (READ-ONLY).
 *
 * Bucket-1 gate: the operator funds the canonical DEPLOYER wallet
 * (0x08d864ee93c9C98f00d935f80401e738dc39758A — pinned in every registry as
 * `operationalWallets.deployer`) per chain. This probe verifies what actually
 * landed, live, with zero keys: chainId pin, latest block, native balances of
 * the four-role addresses, universal-proxy code pin, and the auxiliary CDP
 * account the operator reported.
 *
 * NOTHING here signs or spends. It writes one summary file:
 *   deployments/funding-status.json
 *
 * Usage:
 *   bun scripts/funding-probe.ts                 # all networks with a known RPC
 *   bun scripts/funding-probe.ts --network base-sepolia
 *
 * Exit: 0 always (informational), 2 when NO network was reachable.
 */
import { readFile, writeFile } from "node:fs/promises";
import { createPublicClient, http, defineChain, keccak256, formatEther, type Chain } from "viem";

const OPERATOR_DEPLOYER = "0x08d864ee93c9C98f00d935f80401e738dc39758A"; // canonical deployer (all registries)
// Operator CDP wallet (Coinbase Developer Platform account "Skia") — full 20-byte
// address shared Nov 2, 2026. Holds the Base Sepolia funding lane. AUXILIARY ONLY:
// probed for visibility, but funding gates stay keyed on the canonical deployer
// (0x08d8…758A) until the operator sweeps funds over OR exports the CDP key.
const CDP_ACCOUNT = "0xB0b10D781F64498eB7E6A35dfE47a08d951F2622";
/** Per-network auxiliary wallets to probe alongside the registry four-role set. */
const AUX_WALLETS: Record<string, Array<{ role: string; address: string }>> = {
  "base-sepolia": [{ role: "operatorCdp", address: CDP_ACCOUNT }],
};

const UNIVERSAL_PROXY = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
const UNIVERSAL_PROXY_SHA3 = "0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989";

interface NetSpec {
  key: string;
  chainId: number;
  rpc: string | null;
  explorer: string | null;
  rpcEnv: string;
  note?: string;
}

const NETWORKS: NetSpec[] = [
  { key: "arbitrum-sepolia", chainId: 421614, rpc: "https://sepolia-rollup.arbitrum.io/rpc", explorer: "https://sepolia.arbiscan.io", rpcEnv: "SKIA_EVM_RPC_ARBITRUM_SEPOLIA" },
  { key: "base-sepolia", chainId: 84532, rpc: "https://sepolia.base.org", explorer: "https://sepolia.basescan.org", rpcEnv: "SKIA_EVM_RPC_BASE_SEPOLIA", note: "CDP account holds TRADING balances (700 USD / 300 USDC / 500 USDT, operator-reported Nov 2) — NOT testnet native. Gas path: CDP faucet drips Base Sepolia ETH — request it directly to the canonical deployer 0x08d8…758A (one move, skips the CDP-wallet hop)." },
  { key: "ethereum-sepolia", chainId: 11155111, rpc: "https://ethereum-sepolia-rpc.publicnode.com", explorer: "https://sepolia.etherscan.io", rpcEnv: "SKIA_EVM_RPC_ETHEREUM_SEPOLIA" },
  { key: "bnb-testnet", chainId: 97, rpc: "https://bsc-testnet-rpc.publicnode.com", explorer: "https://testnet.bscscan.com", rpcEnv: "SKIA_EVM_RPC_BNB_TESTNET" },
  { key: "polygon-amoy", chainId: 80002, rpc: "https://polygon-amoy-bor-rpc.publicnode.com", explorer: "https://amoy.polygonscan.com", rpcEnv: "SKIA_EVM_RPC_POLYGON_AMOY", note: "Promoted to the testnet scope Nov 9, 2026 (was Bucket 2). Gas: faucet.polygon.technology (Amoy POL) — no mainnet-activity gate reported." },
  {
    key: "robinhood-testnet",
    chainId: 46630,
    rpc: process.env.SKIA_EVM_RPC_ROBINHOOD_TESTNET ?? null,
    explorer: null,
    rpcEnv: "SKIA_EVM_RPC_ROBINHOOD_TESTNET",
    note: "Operator reports faucet delivery: 0.01 testnet ETH + stock tokens to the deployer address (Nov 1, 2026). Unverifiable until the documented RPC is reachable from this environment.",
  },
];

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

interface RegistryLike {
  operationalWallets?: Record<string, string>;
  deployer?: string;
  fundingRunbook?: Record<string, string>;
}

async function loadRegistry(network: string): Promise<RegistryLike | null> {
  try {
    return JSON.parse(await readFile(`deployments/${network}.json`, "utf8")) as RegistryLike;
  } catch {
    return null;
  }
}

function chainFor(spec: NetSpec): Chain {
  return defineChain({
    id: spec.chainId,
    name: spec.key,
    nativeCurrency: { name: "Ether", symbol: spec.key.startsWith("bnb") ? "BNB" : "ETH", decimals: 18 },
    rpcUrls: { default: { http: [spec.rpc as string] } },
    testnet: true,
  });
}

interface NetResult {
  network: string;
  chainId: number;
  reachable: boolean;
  status: "FUNDED" | "PARTIAL" | "PENDING" | "UNREACHABLE" | "SKIPPED_NO_RPC";
  latestBlock: number | null;
  chainIdLive: number | null;
  balances: Record<string, { address: string; native: string; role: string }>;
  universalProxyPinOk: boolean | null;
  explorer: string | null;
  note?: string;
}

async function probeNetwork(spec: NetSpec): Promise<NetResult> {
  const reg = await loadRegistry(spec.key);
  const roles: Array<[string, string]> = [];
  const ow = reg?.operationalWallets;
  if (ow) {
    for (const [role, addr] of Object.entries(ow)) {
      if (typeof addr === "string" && addr.startsWith("0x") && addr.length === 42) {
        roles.push([role, addr]);
      }
    }
  } else {
    roles.push(["deployer", OPERATOR_DEPLOYER]);
  }
  for (const aux of AUX_WALLETS[spec.key] ?? []) {
    roles.push([aux.role, aux.address]);
  }

  const base: NetResult = {
    network: spec.key,
    chainId: spec.chainId,
    reachable: false,
    status: "UNREACHABLE",
    latestBlock: null,
    chainIdLive: null,
    balances: Object.fromEntries(roles.map(([r, a]) => [r, { address: a, native: "0", role: r }])),
    universalProxyPinOk: null,
    explorer: spec.explorer,
    ...(spec.note ? { note: spec.note } : {}),
  };
  const rawBalances = new Map<string, bigint>(roles.map(([r]) => [r, 0n]));

  const rpc = process.env[spec.rpcEnv] ?? spec.rpc;
  if (!rpc) {
    return { ...base, status: "SKIPPED_NO_RPC", note: `${spec.note ?? ""} Set ${spec.rpcEnv} to probe.`.trim() };
  }

  const client = createPublicClient({ chain: chainFor(spec), transport: http(rpc, { timeout: 15_000 }) });
  try {
    const [chainIdLive, blk] = await Promise.all([
      client.getChainId(),
      client.getBlock({ blockTag: "latest" }),
    ]);
    base.reachable = true;
    base.chainIdLive = chainIdLive;
    base.latestBlock = Number(blk.number);

    for (const [role, entry] of Object.entries(base.balances)) {
      const bal = await client.getBalance({ address: entry.address as `0x${string}` });
      rawBalances.set(role, bal);
      entry.native = formatEther(bal);
      entry.role = role;
    }

    const code = await client.getCode({ address: UNIVERSAL_PROXY });
    base.universalProxyPinOk = !!code && code !== "0x" && keccak256(code) === UNIVERSAL_PROXY_SHA3;

    const deployerWei = rawBalances.get("deployer") ?? 0n;
    base.status = deployerWei >= 5_000_000_000_000_000n ? "FUNDED" : deployerWei > 0n ? "PARTIAL" : "PENDING";
    return base;
  } catch (e) {
    return { ...base, status: "UNREACHABLE", note: `${spec.note ?? ""} RPC error: ${(e as Error).message.slice(0, 160)}`.trim() };
  }
}

async function main() {
  const only = argValue("--network");
  const specs = only ? NETWORKS.filter((n) => n.key === only) : NETWORKS;
  if (specs.length === 0) {
    console.error(`unknown network "${only}". Options: ${NETWORKS.map((n) => n.key).join(", ")}`);
    process.exit(1);
  }

  console.log(`=== SKIA OPERATOR FUNDING PROBE — ${new Date().toISOString()} (read-only, no keys) ===`);
  console.log(`canonical DEPLOYER: ${OPERATOR_DEPLOYER} (pinned in all registries)\n`);

  const results: NetResult[] = [];
  for (const spec of specs) {
    const r = await probeNetwork(spec);
    results.push(r);
    const mark =
      r.status === "FUNDED" ? "✓ FUNDED" :
      r.status === "PARTIAL" ? "◦ PARTIAL" :
      r.status === "PENDING" ? "… PENDING" :
      r.status === "SKIPPED_NO_RPC" ? "– NO RPC" : "✗ UNREACHABLE";
    console.log(`[${mark}] ${r.network} (chainId ${r.chainId}) — block ${r.latestBlock ?? "?"}${r.chainIdLive && r.chainIdLive !== r.chainId ? `  ⚠ live chainId ${r.chainIdLive} != pin` : ""}`);
    for (const [role, b] of Object.entries(r.balances)) {
      console.log(`    ${role.padEnd(9)} ${b.address}  ${b.native} native`);
    }
    if (r.universalProxyPinOk !== null) {
      console.log(`    universal proxy pin: ${r.universalProxyPinOk ? "OK (deterministic topology hostable)" : "MISSING/MISMATCH"}`);
    }
    if (r.note) console.log(`    note: ${r.note}`);
    console.log("");
  }

  console.log(`CDP account ${CDP_ACCOUNT}: full address on record (Nov 2, 2026) — probed as an auxiliary lane where designated (base-sepolia).`);
  console.log(`  Funding gates stay keyed on the canonical deployer until a sweep or key export lands funds at 0x08d8…758A.\n`);

  const summary = {
    probedAt: new Date().toISOString(),
    operatorDeployer: OPERATOR_DEPLOYER,
    cdpAccount: CDP_ACCOUNT,
    cdpAccountStatus: "PROBED_FULL_ADDRESS",
    cdpAccountRole: "auxiliary Base Sepolia funding lane (Coinbase Developer Platform account 'Skia', owner 'Peter Duhon Sandbox')",
    cdpBalancesOperatorReported: {
      reportedAt: "2026-11-02",
      usd: "700",
      usdc: "300",
      usdt: "500",
      note: "Trading balances, NOT testnet native — explains the 0-ETH probe on Base Sepolia. CDP faucet is the Base Sepolia gas path, requested directly to the canonical deployer.",
    },
    strategy: {
      recordedAt: "2026-11-02",
      updatedAt: "2026-11-09",
      // Executive calls, operator messages Nov 2 + Nov 9, 2026 (worklog Tasks 24/26):
      coreFour: ["arbitrum", "robinhood", "base", "ethereum"],
      testnetScope: ["arbitrum-sepolia", "ethereum-sepolia", "base-sepolia", "polygon-amoy", "robinhood-testnet"],
      polygonPromotion: "Nov 9, 2026 — operator promoted Polygon to the TESTNET deployment scope (was Bucket 2); production sequencing unchanged (Base first)",
      bucket2: ["bsc/bnb", "monad", "hyperevm", "tempo"],
      bucket2Sequencing: "bnb scratch for now; bsc/bnb first when revisited, then a later phase picks the others; docs-only (zero PRs) until the testnet matrix ships",
      mainnetAddressPolicy: "fresh deployer/treasury/relayer/sponsor addresses generated in a documented key ceremony at mainnet launch; testnet keys never carry value",
      baseSepoliaFundingLane: "CDP holds trading balances (USD/USDC/USDT), not testnet gas — request Base Sepolia ETH from the CDP faucet DIRECTLY to canonical deployer 0x08d8…758A, then place SKIA_DEPLOYER_KEY in .env to gate contracts:deploy",
      productTarget: "operator target Dec 2, 2026 — production M2M/machine-ready; end-user MVP (TMA) as the stretch",
      operatingModel: "frontend/UI-UX (Claude, via GitHub) · backend + smart contracts (Devin) · SDK + API YAML (Kimi/z.ai) · integration + ops + verification (this sandbox)",
    },
    bnbGate: "OBSOLETE — BSC/BNB moved to Bucket 2 (executive call, Nov 2, 2026); no testnet BNB is required for the core-four milestone.",
    robinhoodFaucet: "Operator reports: 0.01 testnet ETH + stock tokens delivered to the deployer address on Robinhood Chain Testnet (Nov 1, 2026) — unverifiable until RPC reachable (SKIA_EVM_RPC_ROBINHOOD_TESTNET).",
    networks: results,
  };
  await writeFile("deployments/funding-status.json", JSON.stringify(summary, null, 2) + "\n");
  console.log("summary → deployments/funding-status.json");

  const reachable = results.filter((r) => r.reachable).length;
  if (reachable === 0 && results.some((r) => r.status !== "SKIPPED_NO_RPC")) process.exit(2);
  process.exit(0);
}

main().catch((e) => {
  console.error("probe crashed:", e);
  process.exit(1);
});
