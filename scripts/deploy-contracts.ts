/**
 * deploy-contracts.ts — Skia DETERMINISTIC deployment pipeline (viem). Step 2, Task 18.
 *
 * Same address on every EVM chain, provable before deployment:
 *
 *   universal proxy (Arachnid deterministic-deployment-proxy)
 *     0x4e59b44847b379578588920cA78FbF26c0B4956C   ← keyless one-time signer,
 *                                                    same address on EVERY chain
 *        └── CREATE2, salt = keccak("skia.factory.v1")
 *              SkiaFactory                          ← same address on every chain
 *                   ├── CREATE2, salt = keccak("skia.swaperc20.v4.v1")  → SwapERC20
 *                   ├── CREATE2, salt = keccak("skia.mockusdc.v1")      → MockUSDC (testnet only)
 *                   └── CREATE2, salt = keccak("skia.mockdai.v1")       → MockDAI  (testnet only)
 *
 * Why a universal proxy: a factory deployed the "normal" way sits at an
 * address that depends on the deployer's nonce — which differs per chain. The
 * Arachnid proxy is deployed by a one-time keyless account (fixed v/r/s), so
 * its address is identical everywhere, and everything downstream of it is a
 * pure function of (factory address, salt, initCodeHash).
 *
 * Verification discipline (no trust, only math):
 *   - the embedded raw proxy tx is re-verified: recovered one-time signer must
 *     equal 0x3fAB184622Dc19b6109349B94811493BF2a45362 and
 *     CREATE(signer, nonce 0) must equal 0x4e59b448…56C (verifyProxyRawTx)
 *   - if the proxy already exists on the target chain, its runtime code must
 *     byte-match the canonical runtime (catches squatters/anomalies)
 *   - every CREATE2 target is computed BEFORE deployment and asserted AFTER
 *     (computed == actual), plus an eth_call to SkiaFactory.computeAddress
 *   - the factory's constructor arg (owner) is the DEPLOYER EOA — same key,
 *     same address on every chain (msg.sender through the keyless proxy is
 *     useless as an owner, hence the explicit arg)
 *
 * SP-07 BROADCAST GATES (2026-12-21, Qwen red-team hard requirements — these
 * are the gates that block the chain-130 broadcast, not nice-to-haves;
 * round-two review additions are marked):
 *   (b) NETWORK-SCOPED SPEC FILTER — MockUSDC/MockDAI are tagged mock-only
 *       and are EXCLUDED on any mainnet-classified network (name carries
 *       "mainnet" or chainId == 130). The SP-01 predicted mainnet set has no
 *       mocks; a mock deployed on 130 would silently break the determinism
 *       story and put testnet faucet tokens beside real funds. Name-based
 *       classification means the future unichain-mainnet NETWORKS entry (the
 *       cutover commit) inherits the gate with ZERO further edits — the
 *       filter cannot be forgotten at cutover. The faucet loop is guarded
 *       too: a filtered mock is skipped with a loud log line, never a crash
 *       on contracts.MockUSDC being undefined (the trap a naive spec filter
 *       would have hit).
 *   (c) SET-LEVEL computed == actual — TWO halves (round-two: fail BEFORE the
 *       first spend, not after-spend-but-before-publish):
 *         PRE-BROADCAST — the complete OFFLINE deployment plan (every
 *           address, salt, initCodeHash, constructor arg, operational
 *           wallet) is computed and asserted against
 *           deployments/<network>.predicted.json BEFORE the first
 *           irreversible transaction; a missing or mismatched manifest means
 *           ZERO deployment transactions.
 *         POST-DEPLOYMENT — the deployed set is re-asserted against the same
 *           manifest BEFORE any faucet or registry write (the original gate,
 *           KEPT as the after-the-fact control).
 *       This is the legC backstop — SkiaAccountFactory v4 has NO on-chain
 *       precedent, so the offline manifest is the only prior for the pin
 *       (Qwen: the per-deploy assertion alone is not enough for a
 *       first-of-its-kind deployment).
 *   (d) UNIVERSAL-PROXY BROADCAST CONFIRMATION — when the Arachnid proxy is
 *       ABSENT on a mainnet network, the fund-one-time-signer-and-broadcast
 *       path is NOT automatic: it requires an explicit --deploy-universal-proxy
 *       flag (or SKIA_ALLOW_UNIVERSAL_PROXY_DEPLOY=1) AND an accepted SP-07
 *       evidence artifact whose P10 record AGREES with the live absence
 *       (round-two: the flag alone is an operational requirement; the
 *       artifact check is the automated gate).
 *   (e) VERIFICATION-EVIDENCE ACCEPTANCE (round-two, mainnet broadcasts) —
 *       the newest tool-results/sp07-mainnet-parity/parity-*.json (or
 *       SKIA_SP07_EVIDENCE_PATH) must carry verdict VERIFIED, verifierVersion
 *       >= 2 (probe v1 evidence is refused), the matching chainId, every
 *       hard-gate dimension verified, and a RESOLVED venue identity
 *       ("verified — …" or "no_proxy_detected — …"; "unknown — …" refuses).
 *       This is the OBSERVATION_COMPLETE vs VENUE_IDENTITY_VERIFIED
 *       distinction enforced at the broadcast boundary: unresolved required
 *       verification dimensions can never authorize a broadcast.
 *
 * TREASURY fee wallet is wired at CONSTRUCTION (constructor arg in initCode):
 * feeWallet = TREASURY from the first block of existence — no setFeeWallet
 * window, no governance dependency for the fee lane. Note the constraint:
 * the TREASURY ADDRESS is part of every chain's initCode, so it must remain
 * the same key on all chains for addresses to match (it does — Task 17 keys).
 *
 * Targets:
 *   --network local-anvil       (default) chainId 31337 @ http://127.0.0.1:8545
 *   --network arbitrum-sepolia  chainId 421614, requires a FUNDED deployer key
 *   --network unichain-mainnet  chainId 130 — SP-07 mainnet entry (landed
 *                               pre-broadcast, runbook step 2; the SP-07
 *                               gates above apply automatically)
 *
 * Env: SKIA_DEPLOYER_KEY (or SKIA_DEPLOYER_PRIVATE_KEY / RELAYER_PRIVATE_KEY),
 *      SKIA_TREASURY_KEY / SKIA_TREASURY_ADDRESS,
 *      SKIA_TESTNET_RPC_URL, SKIA_LOCAL_RPC_URL,
 *      SKIA_SP07_EVIDENCE_PATH (override the probe-evidence artifact the
 *      preflight accepts; default: newest parity-*.json in
 *      tool-results/sp07-mainnet-parity/).
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeDeployData,
  encodeFunctionData,
  http,
  keccak256,
  concatHex,
  toHex,
  type Chain,
} from "viem";
import { arbitrumSepolia, baseSepolia, bscTestnet, polygonAmoy, sepolia } from "viem/chains";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import {
  UNIVERSAL_PROXY_ADDRESS,
  UNIVERSAL_PROXY_SIGNER,
  UNIVERSAL_PROXY_RAW_TX,
  PROXY_GAS_LIMIT,
  PROXY_GAS_PRICE,
  SALT_PREIMAGES,
  CANONICAL_ENTRY_POINT_V7,
  saltFor,
  create2Address,
  verifyProxyRawTx,
  type SaltName,
} from "./lib/deterministic";

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Public Anvil/Hardhat account #0 — the Skia default DEV relayer key. */
const DEV_ANVIL_KEY_0 =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const NETWORKS = {
  "local-anvil": {
    chainId: 31337,
    rpc: process.env.SKIA_LOCAL_RPC_URL ?? "http://127.0.0.1:8545",
    explorer: null as string | null,
    chain: defineChain({
      id: 31337,
      name: "local-anvil",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_LOCAL_RPC_URL ?? "http://127.0.0.1:8545"] } },
    }) satisfies Chain,
  },
  "arbitrum-sepolia": {
    chainId: 421614,
    rpc: process.env.SKIA_TESTNET_RPC_URL ?? process.env.SKIA_EVM_RPC_ARBITRUM_SEPOLIA ?? "https://sepolia-rollup.arbitrum.io/rpc",
    explorer: "https://sepolia.arbiscan.io",
    chain: arbitrumSepolia satisfies Chain,
  },
  // Bucket-1 conformance networks (multi-chain testnet milestone).
  // The deterministic topology (universal proxy → SkiaFactory → CREATE2 with
  // chainId-free salts) makes these ports config-only: same addresses everywhere.
  "base-sepolia": {
    chainId: 84532,
    rpc: process.env.SKIA_EVM_RPC_BASE_SEPOLIA ?? "https://sepolia.base.org",
    explorer: "https://sepolia.basescan.org",
    chain: baseSepolia satisfies Chain,
  },
  "ethereum-sepolia": {
    chainId: 11155111,
    rpc: process.env.SKIA_EVM_RPC_ETHEREUM_SEPOLIA ?? "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: "https://sepolia.etherscan.io",
    chain: sepolia satisfies Chain,
  },
  "bnb-testnet": {
    chainId: 97,
    rpc: process.env.SKIA_EVM_RPC_BNB_TESTNET ?? "https://bsc-testnet-rpc.publicnode.com",
    explorer: "https://testnet.bscscan.com",
    chain: bscTestnet satisfies Chain,
  },
  "polygon-amoy": {
    // Polygon Amoy (Bor PoS testnet) — promoted to the testnet scope Nov 9, 2026.
    // RPC default is a JSON-RPC endpoint (the publicnode Bor RPC). The
    // polygonscan URL below is the block EXPLORER and does NOT serve JSON-RPC —
    // a round-two review caught that drift before it broke an Amoy deploy.
    chainId: 80002,
    rpc: process.env.SKIA_EVM_RPC_POLYGON_AMOY ?? "https://polygon-amoy-bor-rpc.publicnode.com",
    explorer: "https://amoy.polygonscan.com",
    chain: polygonAmoy satisfies Chain,
  },
  "robinhood-testnet": {
    // Robinhood Chain (Arbitrum Nitro-based L2) — documented testnet chainId 46630.
    // RPC must be provided via env until the public endpoint is pinned.
    chainId: 46630,
    rpc: process.env.SKIA_EVM_RPC_ROBINHOOD_TESTNET ?? "",
    explorer: null as string | null,
    chain: defineChain({
      id: 46630,
      name: "Robinhood Chain Testnet",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_EVM_RPC_ROBINHOOD_TESTNET ?? ""] } },
      testnet: true,
    }) satisfies Chain,
  },
  // Asia-market port wave (Nov 2026 cutover era): OP-Stack-family L2 testnets.
  // All three carry the universal deterministic proxy + canonical EP v0.7.
  "ink-sepolia": {
    // Ink — Kraken's L2 (OP Stack). Testnet chainId 763373 (0xba5ed).
    chainId: 763373,
    rpc: process.env.SKIA_EVM_RPC_INK_SEPOLIA ?? "https://rpc-gel-sepolia.inkonchain.com",
    explorer: "https://explorer-sepolia.inkonchain.com",
    chain: defineChain({
      id: 763373,
      name: "Ink Sepolia",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_EVM_RPC_INK_SEPOLIA ?? "https://rpc-gel-sepolia.inkonchain.com"] } },
      testnet: true,
    }) satisfies Chain,
  },
  "xlayer-testnet": {
    // X Layer — OKX's L2 (OP Stack). Testnet chainId 1952 (0x7a0) — the legacy
    // 195 pin is OUTDATED; the live chain answers 0x7a0.
    chainId: 1952,
    rpc: process.env.SKIA_EVM_RPC_XLAYER_TESTNET ?? "https://testrpc.xlayer.tech/terigon",
    explorer: "https://www.okx.com/web3/explorer/xlayer-test",
    chain: defineChain({
      id: 1952,
      name: "X Layer Testnet",
      nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_EVM_RPC_XLAYER_TESTNET ?? "https://testrpc.xlayer.tech/terigon"] } },
      testnet: true,
    }) satisfies Chain,
  },
  "mantle-sepolia": {
    // Mantle — Mantle Sepolia testnet (chainId 5003). The old Goerli 5001 is
    // deprecated. Official RPC rate-limits heavy users; fine for testnet deploys.
    chainId: 5003,
    rpc: process.env.SKIA_EVM_RPC_MANTLE_SEPOLIA ?? "https://rpc.sepolia.mantle.xyz",
    explorer: "https://sepolia.mantlescan.xyz",
    chain: defineChain({
      id: 5003,
      name: "Mantle Sepolia",
      nativeCurrency: { name: "Mantle", symbol: "MNT", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_EVM_RPC_MANTLE_SEPOLIA ?? "https://rpc.sepolia.mantle.xyz"] } },
      testnet: true,
    }) satisfies Chain,
  },
  // SP-07 cutover — the chain-130 MAINNET entry (the code half of the
  // cutover, sanctioned pre-broadcast by
  // docs/workstreams/sp08-mainnet-broadcast-runbook.md step 2). Config-only:
  // every mainnet gate — (b) mock filter, (c) pre-broadcast + post-deploy
  // manifest assertions, (d) universal-proxy confirmation, (e) evidence
  // acceptance — inherits it NAME-BASED ("unichain-mainnet" carries
  // "mainnet"; the chainId == 130 check in isMainnetNetwork defends in
  // depth) with ZERO further edits. RPC defaults to Unichain's public
  // endpoint; SKIA_EVM_RPC_UNICHAIN_MAINNET overrides (the SP-07 parity
  // probe ran against the operator RPC — pin that one for the broadcast).
  "unichain-mainnet": {
    chainId: 130,
    rpc: process.env.SKIA_EVM_RPC_UNICHAIN_MAINNET ?? "https://mainnet.unichain.org",
    explorer: "https://uniscan.xyz",
    chain: defineChain({
      id: 130,
      name: "Unichain",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_EVM_RPC_UNICHAIN_MAINNET ?? "https://mainnet.unichain.org"] } },
    }) satisfies Chain,
  },
} as const;

type NetworkName = keyof typeof NETWORKS;

/** Per-contract deployment specs: artifact + constructor args + salt preimage.
 *  Phase 1 runs first (SkiaPaymasterPolicy among them); the paymaster spec is
 *  built AFTER, since its constructor pins the deployed policy address.
 *  v4 (P0-3): SkiaAccountFactory also pins the CANONICAL RELAYER as the
 *  boot-default session maker — the same relayer address on every canonical
 *  chain keeps the cross-chain CREATE2 determinism story intact.
 *  SP-07 gate (b): testnet-only faucet mocks carry mockOnly — the spec set is
 *  filtered by network class in main(); on a mainnet network the mock specs
 *  never reach deployViaFactory. */
interface DeploySpec {
  name: string;
  artifact: string;
  saltName: SaltName;
  args: unknown[];
  /** Excluded on mainnet-classified networks (SP-07 gate b). */
  mockOnly?: boolean;
}

function contractSpecs(treasury: string, entryPoint: string, paymasterSigner: string, relayer: string): DeploySpec[] {
  return [
    { name: "SwapERC20", artifact: "SwapERC20", saltName: "SwapERC20" as SaltName, args: [treasury] },
    { name: "MockUSDC", artifact: "MockERC20", saltName: "MockUSDC" as SaltName, args: ["Mock USDC — Skia Testnet", "USDC", 6], mockOnly: true },
    { name: "MockDAI", artifact: "MockERC20", saltName: "MockDAI" as SaltName, args: ["Mock DAI — Skia Testnet", "DAI", 18], mockOnly: true },
    // Step 3 (ERC-4337) — forks of the audited eth-infinitism v0.7 stack,
    // bound to the CANONICAL EntryPoint singleton (never deployed by us).
    // v4 (P0-3): ctor gains defaultMaker = canonical relayer (boot-default
    // session maker; the account OWNER may retarget/clear it per account).
    { name: "SkiaAccountFactory", artifact: "SkiaAccountFactory", saltName: "SkiaAccountFactory" as SaltName, args: [entryPoint, relayer] },
    // On-chain sponsorship policy (policy-driven, swappable via admin lane):
    // only settlement operations (target == SwapERC20 + its approvals) and
    // session-policy self-management (verified factory-created accounts,
    // five owner-lane selectors) are sponsorable — drain-prevention backstop
    // beneath the off-chain quota. SPSEC F3: the ctor also pins
    // SkiaAccountFactory (lane-3 registry verification).
    { name: "SkiaPaymasterPolicy", artifact: "SkiaDefaultPolicy", saltName: "SkiaPaymasterPolicy" as SaltName, args: [] }, // args resolved below (needs SwapERC20 + SkiaAccountFactory addresses)
    { name: "SkiaPaymaster", artifact: "SkiaPaymaster", saltName: "SkiaPaymaster" as SaltName, args: [entryPoint, paymasterSigner, "POLICY"] }, // "POLICY" resolved at deploy time
  ];
}

/* ------------------------------------------------------------------ */
/* Args + key policy                                                   */
/* ------------------------------------------------------------------ */

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const networkName = (argValue("--network") ?? "local-anvil") as NetworkName;
if (!(networkName in NETWORKS)) {
  console.error(`Unknown network "${networkName}". Options: ${Object.keys(NETWORKS).join(", ")}`);
  process.exit(1);
}
const net = NETWORKS[networkName];

/** SP-07 gates (b)/(c)/(d): MAINNET classification. A network is mainnet when
 *  its name carries "mainnet" or its pinned chainId is a canonical mainnet
 *  chain (Unichain 130 today). Name-based detection is deliberate: the future
 *  unichain-mainnet NETWORKS entry inherits ALL THREE gates with zero further
 *  edits, and the chainId check defends against a badly-named entry pointing
 *  at a mainnet chain. The SP-01 predicted set + the probe P10 record are the
 *  priors this script asserts against on mainnet — never silent improvisation. */
const isMainnetNetwork = networkName.toLowerCase().includes("mainnet") || net.chainId === 130;

function resolveDeployer(): PrivateKeyAccount {
  const raw =
    process.env.SKIA_DEPLOYER_KEY ||
    process.env.SKIA_DEPLOYER_PRIVATE_KEY ||
    process.env.RELAYER_PRIVATE_KEY;
  if (raw && raw.trim() !== "") {
    return privateKeyToAccount(raw.trim() as `0x${string}`);
  }
  if (networkName === "local-anvil") {
    return privateKeyToAccount(DEV_ANVIL_KEY_0);
  }
  console.error(
    [
      `\nERROR: deploying to ${networkName} requires a FUNDED deployer key.`,
      "",
      "  1. Create a throwaway key:  cast wallet new",
      "  2. Fund it with testnet ETH (faucet of your choice), e.g. https://faucet.quicknode.com/arbitrum/sepolia",
      "  3. Export it:               export SKIA_DEPLOYER_PRIVATE_KEY=0x...",
      "  4. Re-run:                  bun scripts/deploy-contracts.ts --network arbitrum-sepolia",
      "",
      "The public Anvil dev key is deliberately refused on public networks.",
    ].join("\n")
  );
  process.exit(1);
}

const deployer = resolveDeployer();
if (networkName === "arbitrum-sepolia" && deployer.address.toLowerCase() === privateKeyToAccount(DEV_ANVIL_KEY_0).address.toLowerCase()) {
  console.error("ERROR: refusing to deploy to a public network with the public Anvil dev key.");
  process.exit(1);
}

/** TREASURY address from env (key or explicit address), else the deployer. */
function treasuryAddress(): string {
  const key = process.env.SKIA_TREASURY_KEY || process.env.SKIA_TREASURY_PRIVATE_KEY;
  if (key && key.trim() !== "") return privateKeyToAccount(key.trim() as `0x${string}`).address;
  return process.env.SKIA_TREASURY_ADDRESS ?? deployer.address;
}

/** Operational wallet ADDRESSES for the registry (keys never leave .env). */
function operationalWallets(treasury: string) {
  const fromKey = (name: string): string | null => {
    const raw = process.env[name];
    return raw && raw.trim() !== "" ? privateKeyToAccount(raw.trim() as `0x${string}`).address : null;
  };
  /** Address-only fallback: canonical topology pin without holding the key
   *  (the key lives operator-side; the ADDRESS is what preserves determinism). */
  const fromAddress = (name: string): string | null => {
    const raw = process.env[name];
    return raw && /^0x[0-9a-fA-F]{40}$/.test(raw.trim()) ? raw.trim() : null;
  };
  const relayer =
    fromKey("SKIA_RELAYER_KEY") ??
    fromKey("SKIA_RELAYER_PRIVATE_KEY") ??
    fromAddress("SKIA_RELAYER_ADDRESS") ??
    deployer.address;
  const sponsor =
    fromKey("SKIA_SPONSOR_KEY") ??
    fromKey("SKIA_SPONSOR_PRIVATE_KEY") ??
    fromAddress("SKIA_SPONSOR_ADDRESS") ??
    relayer;
  const paymasterSigner =
    fromKey("SKIA_PAYMASTER_SIGNER_KEY") ?? fromAddress("SKIA_PAYMASTER_SIGNER_ADDRESS");
  return {
    deployer: deployer.address,
    relayer,
    treasury,
    sponsor,
    paymasterSigner,
    feeRecipient: treasury,
    feeWiring: "constructor (deterministic deployment) — feeWallet is TREASURY from the first block",
  };
}

/** SkiaPaymaster verifying signer — an OFF-CHAIN-only key (signs sponsorship
 *  tickets; needs no gas). Required on public networks; dev key on anvil.
 *
 *  DETERMINISTIC PORT LANE: SKIA_PAYMASTER_SIGNER_ADDRESS may supply the
 *  canonical verifyingSigner ADDRESS without holding its key. Only the address
 *  enters the paymaster initCode, so the deployment stays byte-identical to
 *  the cross-chain pin — but live ticket SIGNING requires the actual key
 *  (operator-side). A loud warning is printed; keyHeld is pinned in registry. */
let paymasterSignerKeyHeld = false;
function paymasterSignerAddress(): string {
  const raw = process.env.SKIA_PAYMASTER_SIGNER_KEY || process.env.SKIA_PAYMASTER_SIGNER_PRIVATE_KEY;
  if (raw && raw.trim() !== "") {
    paymasterSignerKeyHeld = true;
    return privateKeyToAccount(raw.trim() as `0x${string}`).address;
  }
  const addr = process.env.SKIA_PAYMASTER_SIGNER_ADDRESS;
  if (addr && /^0x[0-9a-fA-F]{40}$/.test(addr.trim())) {
    paymasterSignerKeyHeld = false;
    console.warn(
      `\nWARN: SKIA_PAYMASTER_SIGNER_ADDRESS used (address-only port lane).\n` +
        `  verifyingSigner pinned at ${addr.trim()} for cross-chain determinism,\n` +
        `  but the ticket-signing KEY is NOT held here — live gas sponsorship\n` +
        `  (paymasterAndData signatures) requires the operator-side key.\n`
    );
    return addr.trim();
  }
  if (networkName === "local-anvil") return privateKeyToAccount(DEV_ANVIL_KEY_0).address;
  console.error(
    [
      "\nERROR: deploying SkiaPaymaster requires a verifying-signer key.",
      "  1. Generate one (it never needs gas): cast wallet new",
      "  2. export SKIA_PAYMASTER_SIGNER_KEY=0x...",
      "  3. Re-run.",
      "",
      "This key signs Skia's gas-sponsorship tickets off-chain. Rotating it",
      "means redeploying the paymaster at a new salt (registry stays truthful).",
    ].join("\n")
  );
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* Clients + artifact loading                                          */
/* ------------------------------------------------------------------ */

const ROOT = resolve(import.meta.dir, "..");

async function loadArtifact(name: string): Promise<{ abi: unknown[]; bytecode: `0x${string}` }> {
  // forge flattens artifact paths by source file name (out/<File>.sol/<File>.json)
  const path = `${ROOT}/contracts/out/${name}.sol/${name}.json`;
  if (!existsSync(path)) {
    console.error(`Missing artifact ${path}. Run: cd contracts && forge build`);
    process.exit(1);
  }
  const art = JSON.parse(await readFile(path, "utf8"));
  return { abi: art.abi, bytecode: art.bytecode.object as `0x${string}` };
}

const publicClient = createPublicClient({ chain: net.chain, transport: http(net.rpc) });
const walletClient = createWalletClient({ account: deployer, chain: net.chain, transport: http(net.rpc) });

/** L2-aware code-presence check: freshly included CREATE2 txs can return
 *  empty eth_getCode on lagging/rate-limited OP-Stack RPC nodes (Ink gelato
 *  node, X Layer public node, Mantle official RPC) even though the Deployed
 *  event is already in the receipt. Retry with backoff before concluding the
 *  address is truly empty — on slow nodes this turns a false FAILURE into an
 *  honest skip. */
const hasCode = async (address: string): Promise<boolean> => {
  const attempts = [0, 1500, 3000, 5000, 8000, 12000];
  for (const [i, wait] of attempts.entries()) {
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      const code = await publicClient.getCode({ address: address as `0x${string}` });
      if (code && code !== "0x") return true;
    } catch (e) {
      console.warn(`[hasCode] attempt ${i + 1}/${attempts.length} for ${address} errored: ${String((e as Error).message).slice(0, 80)}`);
    }
    if (i < attempts.length - 1) {
      console.log(`[hasCode] ${address} returned empty (attempt ${i + 1}/${attempts.length}) — L2 RPC lag; retrying…`);
    }
  }
  return false;
};

/* ------------------------------------------------------------------ */
/* Step A — universal proxy                                            */
/* ------------------------------------------------------------------ */

interface ProxyRecord {
  address: string;
  kind: string;
  preexisting: boolean;
  runtimeCodeSha3: string;
  signer: string;
  nonce: number;
  fundingTxHash?: string;
  broadcastTxHash?: string;
}

async function ensureDeterministicProxy(): Promise<ProxyRecord> {
  console.log("\n[proxy] verifying canonical raw tx (provenance-free)...");
  const proof = await verifyProxyRawTx();
  console.log(`[proxy] signer ${proof.signer} (recovered from fixed v/r/s)`);
  console.log(`[proxy] CREATE(signer, nonce ${proof.nonce}) = ${proof.createdAddress}`);
  console.log(`[proxy] initCode ${((proof.initCode.length - 2) / 2)} bytes, runtime ${((proof.runtimeCode.length - 2) / 2)} bytes`);

  const runtimeSha3 = keccak256(proof.runtimeCode);
  if (await hasCode(UNIVERSAL_PROXY_ADDRESS)) {
    const live = await publicClient.getCode({ address: UNIVERSAL_PROXY_ADDRESS as `0x${string}` });
    if (live!.toLowerCase() !== proof.runtimeCode.toLowerCase()) {
      console.error(
        `\nFATAL: code at ${UNIVERSAL_PROXY_ADDRESS} does NOT match the canonical runtime.\n` +
          `  live    sha3 ${keccak256(live!)}\n  canon   sha3 ${runtimeSha3}\n` +
          `Refusing to deploy through a non-canonical proxy.`
      );
      process.exit(1);
    }
    console.log(`[proxy] already deployed with canonical runtime (sha3 ${runtimeSha3.slice(0, 18)}…) — nothing to broadcast`);
    return { address: UNIVERSAL_PROXY_ADDRESS, kind: "arachnid/deterministic-deployment-proxy (keyless one-time signer)", preexisting: true, runtimeCodeSha3: runtimeSha3, signer: UNIVERSAL_PROXY_SIGNER, nonce: 0 };
  }

  // Proxy missing — fund the one-time signer (fixed gasPrice 100 gwei) and
  // broadcast the canonical pre-signed transaction.
  // SP-07 gate (d): on a MAINNET network this broadcast is NOT automatic.
  // The probe records proxy presence on 130 (P10); the operator confirms the
  // fund-and-broadcast path explicitly, or the run aborts.
  if (isMainnetNetwork) {
    const authorized =
      process.argv.includes("--deploy-universal-proxy") ||
      /^(1|true|yes)$/i.test(process.env.SKIA_ALLOW_UNIVERSAL_PROXY_DEPLOY ?? "");
    if (!authorized) {
      console.error(
        [
          `\nFATAL: the universal Arachnid proxy is ABSENT on ${networkName} (chainId ${net.chainId}) — a MAINNET network.`,
          "SP-07 gate (d): the fund-one-time-signer-and-broadcast path is not automatic on mainnet.",
          "",
          "  1. Record proxy presence first:  bun scripts/sp07-mainnet-parity.ts   (phase P10)",
          "  2. If this is confirmed intentional, re-run with: --deploy-universal-proxy",
          "     (or SKIA_ALLOW_UNIVERSAL_PROXY_DEPLOY=1) — this funds the one-time signer and",
          "     broadcasts the canonical pre-signed deployment tx. The byte-match guard below",
          "     still applies to every subsequent run.",
          "  3. The probe evidence must EXIST and its P10 record must AGREE with this live",
          "     absence — the flag alone is an operational requirement; the artifact check",
          "     is the automated gate (validated below before anything is broadcast).",
        ].join("\n")
      );
      process.exit(1);
    }
    // P10 ARTIFACT VALIDATION (round-two): the flag is the operator's explicit
    // confirmation; the AUTOMATED half of the gate is the evidence check — the
    // newest SP-07 evidence must be VERIFIED and its P10 record must AGREE
    // with the live absence (evidence-present + live-absent = disagree → refuse).
    const evidence = assertSp07EvidenceAccepts(net.chainId, { requireProxyAbsent: true });
    console.log(`[proxy] MAINNET broadcast authorized: explicit flag present + SP-07 evidence accepted (${evidence.path}; P10 agrees with the live absence) — proceeding with fund + canonical broadcast`);
  }

  const need = PROXY_GAS_LIMIT * PROXY_GAS_PRICE;
  const signerBalance = await publicClient.getBalance({ address: UNIVERSAL_PROXY_SIGNER as `0x${string}` });
  const signerNonce = await publicClient.getTransactionCount({ address: UNIVERSAL_PROXY_SIGNER as `0x${string}` });
  if (signerNonce !== Number(proof.nonce)) {
    console.error(
      `\nFATAL: one-time signer nonce on this chain is ${signerNonce}, the canonical tx uses ${proof.nonce}.\n` +
        `The one-time account cannot redeploy — the proxy must already exist.`
    );
    process.exit(1);
  }
  let fundingTxHash: string | undefined;
  if (signerBalance < need) {
    const topUp = need - signerBalance + need / 10n;
    console.log(`[proxy] one-time signer balance ${signerBalance} < needed ${need} — funding ${topUp} wei from deployer`);
    const fh = await walletClient.sendTransaction({ to: UNIVERSAL_PROXY_SIGNER as `0x${string}`, value: topUp });
    const fr = await publicClient.waitForTransactionReceipt({ hash: fh });
    if (fr.status !== "success") throw new Error("one-time signer funding reverted");
    fundingTxHash = fh;
    console.log(`[proxy] funding tx ${fh}`);
  }

  console.log(`[proxy] broadcasting canonical deployment tx...`);
  const txHash = await publicClient.sendRawTransaction({ serializedTransaction: UNIVERSAL_PROXY_RAW_TX });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  if (receipt.status !== "success") throw new Error("proxy deployment tx reverted");
  if (receipt.contractAddress?.toLowerCase() !== UNIVERSAL_PROXY_ADDRESS.toLowerCase()) {
    throw new Error(`proxy landed at ${receipt.contractAddress}, expected ${UNIVERSAL_PROXY_ADDRESS}`);
  }
  console.log(`[proxy] DEPLOYED at ${receipt.contractAddress} (tx ${txHash}, block ${receipt.blockNumber})`);
  return { address: UNIVERSAL_PROXY_ADDRESS, kind: "arachnid/deterministic-deployment-proxy (keyless one-time signer)", preexisting: false, runtimeCodeSha3: runtimeSha3, signer: UNIVERSAL_PROXY_SIGNER, nonce: 0, fundingTxHash, broadcastTxHash: txHash };
}

/* ------------------------------------------------------------------ */
/* Step B — SkiaFactory through the universal proxy                    */
/* ------------------------------------------------------------------ */

interface FactoryRecord {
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
}

async function deployFactoryViaProxy(): Promise<{ record: FactoryRecord; initCode: `0x${string}` }> {
  const art = await loadArtifact("SkiaFactory");
  const initCode = encodeDeployData({
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: art.abi as any,
    bytecode: art.bytecode,
    args: [deployer.address],
  });
  const initCodeHash = keccak256(initCode);
  const salt = saltFor("SkiaFactory");
  const computed = create2Address(UNIVERSAL_PROXY_ADDRESS, salt, initCodeHash);

  console.log(`\n[SkiaFactory] salt ${salt} (keccak "${SALT_PREIMAGES.SkiaFactory}")`);
  console.log(`[SkiaFactory] initCodeHash ${initCodeHash}`);
  console.log(`[SkiaFactory] predicted (proxy, salt, hash) → ${computed}`);

  if (await hasCode(computed)) {
    const owner = (await publicClient.readContract({
      address: computed as `0x${string}`,
      // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
      abi: art.abi as any,
      functionName: "owner",
    })) as string;
    if (owner.toLowerCase() !== deployer.address.toLowerCase()) {
      console.error(`FATAL: factory already exists at ${computed} but owner is ${owner} (expected ${deployer.address}).`);
      process.exit(1);
    }
    console.log(`[SkiaFactory] already deployed with owner ${owner} — skipping`);
    return {
      record: { name: "SkiaFactory", address: computed, salt, saltPreimage: SALT_PREIMAGES.SkiaFactory, initCodeHash, computedAddress: computed, txHash: null, blockNumber: null, constructorArgs: [deployer.address], owner, preexisting: true },
      initCode,
    };
  }

  const hash = await walletClient.sendTransaction({
    to: UNIVERSAL_PROXY_ADDRESS as `0x${string}`,
    data: concatHex([salt, initCode]),
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("SkiaFactory deploy through proxy reverted");
  if (!(await hasCode(computed))) throw new Error(`no code at predicted factory address ${computed}`);
  const owner = (await publicClient.readContract({
    address: computed as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: art.abi as any,
    functionName: "owner",
  })) as string;
  console.log(`[SkiaFactory] DEPLOYED at ${computed} (tx ${hash}, block ${receipt.blockNumber}, owner ${owner})`);
  return {
    record: { name: "SkiaFactory", address: computed, salt, saltPreimage: SALT_PREIMAGES.SkiaFactory, initCodeHash, computedAddress: computed, txHash: hash, blockNumber: Number(receipt.blockNumber), constructorArgs: [deployer.address], owner, preexisting: false },
    initCode,
  };
}

/* ------------------------------------------------------------------ */
/* Step C — settlement contracts through SkiaFactory                   */
/* ------------------------------------------------------------------ */

interface ContractRecord {
  name: string;
  address: string;
  salt: string;
  saltPreimage: string;
  initCodeHash: string;
  computedAddress: string;
  txHash: string | null;
  blockNumber: number | null;
  constructorArgs: unknown[];
  deployer: string;
  preexisting: boolean;
}

async function deployViaFactory(
  factoryAddress: string,
  factoryAbi: unknown[],
  spec: DeploySpec
): Promise<ContractRecord> {
  const art = await loadArtifact(spec.artifact);
  const initCode = encodeDeployData({
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: art.abi as any,
    bytecode: art.bytecode,
    args: spec.args as never[],
  });
  const initCodeHash = keccak256(initCode);
  const salt = saltFor(spec.saltName);
  const computed = create2Address(factoryAddress, salt, initCodeHash);

  console.log(`\n[${spec.name}] salt ${salt} (keccak "${SALT_PREIMAGES[spec.saltName]}")`);
  console.log(`[${spec.name}] initCodeHash ${initCodeHash}`);
  console.log(`[${spec.name}] predicted (factory, salt, hash) → ${computed}`);

  if (await hasCode(computed)) {
    console.log(`[${spec.name}] already deployed — skipping`);
    return { name: spec.name, address: computed, salt, saltPreimage: SALT_PREIMAGES[spec.saltName], initCodeHash, computedAddress: computed, txHash: null, blockNumber: null, constructorArgs: spec.args, deployer: `SkiaFactory@${factoryAddress}`, preexisting: true };
  }

  // Cross-implementation check: the factory's own computeAddress must agree
  // with viem's getContractAddress before we spend gas.
  const onChainPredicted = (await publicClient.readContract({
    address: factoryAddress as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: factoryAbi as any,
    functionName: "computeAddress",
    args: [salt, initCodeHash],
  })) as string;
  if (onChainPredicted.toLowerCase() !== computed.toLowerCase()) {
    throw new Error(`[${spec.name}] computeAddress mismatch: on-chain ${onChainPredicted} vs viem ${computed}`);
  }

  const hash = await walletClient.writeContract({
    address: factoryAddress as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: factoryAbi as any,
    functionName: "deploy",
    args: [salt, initCode] as never,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`[${spec.name}] factory deploy reverted`);

  // Parse the factory's Deployed(target, salt) event from the receipt.
  const deployedTopic = keccak256(toHex("Deployed(address,bytes32)"));
  const evt = receipt.logs.find((l) => l.address.toLowerCase() === factoryAddress.toLowerCase() && l.topics[0] === deployedTopic);
  const evtTarget = evt?.topics[1] ? `0x${evt.topics[1].slice(26)}` : null;
  if (evtTarget?.toLowerCase() !== computed.toLowerCase()) {
    throw new Error(`[${spec.name}] Deployed event target ${evtTarget} != predicted ${computed}`);
  }
  if (!(await hasCode(computed))) throw new Error(`[${spec.name}] no code at predicted address ${computed}`);
  console.log(`[${spec.name}] DEPLOYED at ${computed} (tx ${hash}, block ${receipt.blockNumber})`);
  if (net.explorer) console.log(`[${spec.name}] explorer ${net.explorer}/tx/${hash}`);
  return { name: spec.name, address: computed, salt, saltPreimage: SALT_PREIMAGES[spec.saltName], initCodeHash, computedAddress: computed, txHash: hash, blockNumber: Number(receipt.blockNumber), constructorArgs: spec.args, deployer: `SkiaFactory@${factoryAddress}`, preexisting: false };
}

/* ------------------------------------------------------------------ */
/* SP-07 pre-broadcast preflight (gate c pre-half + gate e)             */
/* ------------------------------------------------------------------ */

/** One planned CREATE2 deployment, computed OFFLINE — no RPC, no broadcast. */
interface PlannedContract {
  name: string;
  artifact: string;
  salt: string;
  saltPreimage: string;
  initCodeHash: string;
  computedAddress: string;
  constructorArgs: unknown[];
  deployedVia: string;
}

interface DeploymentPlan {
  proxyAddress: string;
  factory: PlannedContract;
  contracts: Record<string, PlannedContract>;
}

/** Compute the COMPLETE deployment plan offline — the exact math the deploy
 *  steps below perform at run time (same forge artifacts, same saltFor
 *  derivation, same ABI encoding), with dependent constructor args resolved
 *  in the same order (the policy pins SwapERC20's COMPUTED address; the
 *  paymaster pins the policy's COMPUTED address). Nothing here touches the
 *  network; this runs on every network (artifact-loading and encoding
 *  failures should fail before anything else, not mid-broadcast) — the
 *  ASSERTIONS are mainnet-only. */
async function computeDeploymentPlan(
  treasury: string,
  entryPoint: string,
  paymasterSigner: string,
  relayer: string
): Promise<DeploymentPlan> {
  const specs = contractSpecs(treasury, entryPoint, paymasterSigner, relayer).filter(
    (spec) => !(isMainnetNetwork && spec.mockOnly === true),
  );
  const factoryArt = await loadArtifact("SkiaFactory");
  const factoryInitCode = encodeDeployData({
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: factoryArt.abi as any,
    bytecode: factoryArt.bytecode,
    args: [deployer.address],
  });
  const factoryInitCodeHash = keccak256(factoryInitCode);
  const factorySalt = saltFor("SkiaFactory");
  const factoryComputed = create2Address(UNIVERSAL_PROXY_ADDRESS, factorySalt, factoryInitCodeHash);
  const factory: PlannedContract = {
    name: "SkiaFactory",
    artifact: "SkiaFactory",
    salt: factorySalt,
    saltPreimage: SALT_PREIMAGES.SkiaFactory,
    initCodeHash: factoryInitCodeHash,
    computedAddress: factoryComputed,
    constructorArgs: [deployer.address],
    deployedVia: `universal proxy ${UNIVERSAL_PROXY_ADDRESS}`,
  };
  const contracts: Record<string, PlannedContract> = {};
  const computed = new Map<string, string>();
  for (const spec of specs) {
    // Resolve dependent ctor args EXACTLY as the deploy loop does.
    if (spec.name === "SkiaPaymasterPolicy") {
      const swap = computed.get("SwapERC20");
      if (!swap) throw new Error("SwapERC20 must be planned before SkiaPaymasterPolicy");
      // SPSEC F3: policy ctor = (settlement, accountFactory). SkiaAccountFactory
      // is declared BEFORE SkiaPaymasterPolicy in contractSpecs, so its
      // computed address is already in the map here.
      const accountFactory = computed.get("SkiaAccountFactory");
      if (!accountFactory) throw new Error("SkiaAccountFactory must be planned before SkiaPaymasterPolicy (SPSEC F3 ctor arg)");
      (spec as { args: unknown[] }).args = [swap, accountFactory];
    }
    if (spec.name === "SkiaPaymaster") {
      const policy = computed.get("SkiaPaymasterPolicy");
      if (!policy) throw new Error("SkiaPaymasterPolicy must be planned before SkiaPaymaster");
      (spec as { args: unknown[] }).args = [entryPoint, paymasterSigner, policy];
    }
    const art = await loadArtifact(spec.artifact);
    const initCode = encodeDeployData({
      // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
      abi: art.abi as any,
      bytecode: art.bytecode,
      args: spec.args as never[],
    });
    const initCodeHash = keccak256(initCode);
    const salt = saltFor(spec.saltName);
    const address = create2Address(factoryComputed, salt, initCodeHash);
    computed.set(spec.name, address);
    contracts[spec.name] = {
      name: spec.name,
      artifact: spec.artifact,
      salt,
      saltPreimage: SALT_PREIMAGES[spec.saltName],
      initCodeHash,
      computedAddress: address,
      constructorArgs: spec.args,
      deployedVia: `SkiaFactory@${factoryComputed}`,
    };
  }
  return { proxyAddress: UNIVERSAL_PROXY_ADDRESS, factory, contracts };
}

/* ------------------------------------------------------------------ */
/* SP-07 probe evidence (the venue-side prior — gate e)                 */
/* ------------------------------------------------------------------ */

interface Sp07Evidence {
  verdict?: string;
  verifierVersion?: number;
  chain?: { venueChainIdNumeric?: number };
  verdictDimensions?: Record<string, string>;
  p10UniversalProxyPresence?: {
    presentOnPrimary?: boolean;
    presentOnReference?: boolean;
  };
}

/** Newest SP-07 parity evidence: SKIA_SP07_EVIDENCE_PATH override, else the
 *  newest tool-results/sp07-mainnet-parity/parity-<epoch>.json. */
function findSp07EvidencePath(): string | null {
  const override = process.env.SKIA_SP07_EVIDENCE_PATH;
  if (override && override.trim() !== "") {
    return existsSync(override.trim()) ? override.trim() : null;
  }
  const dir = `${ROOT}/tool-results/sp07-mainnet-parity`;
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => /^parity-\d+\.json$/.test(f))
    .sort();
  return files.length > 0 ? `${dir}/${files[files.length - 1]}` : null;
}

function loadSp07Evidence(): { path: string; evidence: Sp07Evidence } {
  const path = findSp07EvidencePath();
  if (!path) {
    console.error(
      [
        "\nFATAL: no SP-07 parity evidence found (tool-results/sp07-mainnet-parity/parity-*.json,",
        "or SKIA_SP07_EVIDENCE_PATH). A mainnet broadcast requires a verified probe run FIRST —",
        "the probe evidence is the venue-side prior the preflight asserts against:",
        "",
        "  bun scripts/sp07-mainnet-parity.ts --samples 20 --interval-ms 1000",
        "",
      ].join("\n")
    );
    process.exit(1);
  }
  try {
    return { path, evidence: JSON.parse(readFileSync(path, "utf8")) as Sp07Evidence };
  } catch (err) {
    console.error(`\nFATAL: SP-07 evidence ${path} is unreadable: ${String((err as Error).message)}`);
    process.exit(1);
  }
}

/** Gate (e) — evidence acceptance for a broadcast authorization. The probe is
 *  observational, but a broadcast must REFUSE unresolved required verification
 *  dimensions (round-two, PR #25 note): the OBSERVATION_COMPLETE vs
 *  VENUE_IDENTITY_VERIFIED distinction is enforced HERE, at the consumer — a
 *  probe run can never grant DEPLOYMENT_READY/EXECUTION_READY itself.
 *  - verdict VERIFIED, verifierVersion >= 2 (v1 lacked the freshness/anchor
 *    gates and P10), chainId match;
 *  - every hard-gate dimension verified + P10 recorded;
 *  - venue identity RESOLVED: "verified — …" (proxy with the implementation
 *    address + code hash pinned) or "no_proxy_detected — …" (measured
 *    self-standing runtime) are both resolutions; "unknown — …" refuses.
 *  - executableDepth/settlement are deliberately NOT required here: they gate
 *    EXECUTION enablement (Gate B), never the deployment broadcast.
 *  With requireProxyAbsent (gate d): the P10 record must AGREE with the live
 *  absence that routed here — evidence and reality must not disagree. */
function assertSp07EvidenceAccepts(
  chainId: number,
  opts: { requireProxyAbsent?: boolean } = {}
): { path: string; evidence: Sp07Evidence } {
  const { path, evidence } = loadSp07Evidence();
  const dims = evidence.verdictDimensions ?? {};
  const errors: string[] = [];
  if (evidence.verdict !== "VERIFIED") {
    errors.push(`verdict is ${evidence.verdict ?? "absent"}, expected VERIFIED`);
  }
  if (typeof evidence.verifierVersion !== "number" || evidence.verifierVersion < 2) {
    errors.push(`verifierVersion ${evidence.verifierVersion ?? "absent"} — probe v1 evidence is not accepted (v1 lacked the freshness/anchor gates and P10); run probe v2+`);
  }
  if (evidence.chain?.venueChainIdNumeric !== chainId) {
    errors.push(`evidence chain is ${evidence.chain?.venueChainIdNumeric ?? "unknown"}, expected ${chainId}`);
  }
  const requiredVerified = [
    "configIntegrity",
    "chainIdentity",
    "providerConsistencyBlockHash",
    "providerFreshness",
    "runtimeCodeParity",
    "tokenMetadata",
    "venueLiquidityPresence",
    "quoteFunctionality",
    "anchorIntegrityAcrossRun",
  ] as const;
  for (const dim of requiredVerified) {
    const got = dims[dim];
    if (!got || !got.startsWith("verified")) {
      errors.push(`verdictDimension ${dim}: "${got ?? "absent"}" — required: verified`);
    }
  }
  const p10dim = dims.universalProxyPresence;
  if (!p10dim || !p10dim.startsWith("recorded")) {
    errors.push(`verdictDimension universalProxyPresence: "${p10dim ?? "absent"}" — required: recorded (P10 must have RUN)`);
  }
  const identity = dims.proxyImplementationIdentity ?? "absent";
  if (!identity.startsWith("verified") && !identity.startsWith("no_proxy_detected")) {
    errors.push(`verdictDimension proxyImplementationIdentity: "${identity}" — unresolved venue identity cannot authorize a broadcast`);
  }
  if (opts.requireProxyAbsent) {
    const p10 = evidence.p10UniversalProxyPresence;
    if (!p10) {
      errors.push("evidence carries no p10UniversalProxyPresence record");
    } else if (p10.presentOnPrimary !== false || p10.presentOnReference !== false) {
      errors.push(
        `P10 records the universal proxy PRESENT (primary=${p10.presentOnPrimary}, reference=${p10.presentOnReference}) ` +
          "but the live chain answered ABSENT — evidence and reality disagree; re-run the probe before broadcasting"
      );
    }
  }
  if (errors.length > 0) {
    console.error(`\nFATAL: SP-07 evidence at ${path} does NOT authorize this broadcast:`);
    for (const e of errors) console.error(`  - ${e}`);
    console.error(
      "\nUnresolved required verification dimensions refuse the broadcast — re-run the probe and\n" +
        "re-verify (the failure IS the record; evidence is the venue-side prior):"
    );
    console.error("  bun scripts/sp07-mainnet-parity.ts --samples 20 --interval-ms 1000");
    process.exit(1);
  }
  return { path, evidence };
}

/** Gate (c), PRE-BROADCAST half: assert the complete OFFLINE plan against the
 *  SP-01 manifest BEFORE the first irreversible transaction — manifest exists,
 *  network + chain match, every expected contract matches on address AND salt
 *  AND initCodeHash AND constructor args, the set is exact (nothing missing,
 *  nothing extra), and the operational wallets match the approved topology.
 *  Any mismatch = ZERO deployment transactions. The post-deployment assertion
 *  in main() is KEPT as the after-the-fact control (defense in depth, not a
 *  replacement — round-two: fail-before-spend, not fail-after-spend-but-
 *  before-publish). */
function assertPreBroadcastManifest(
  plan: DeploymentPlan,
  wallets: ReturnType<typeof operationalWallets>,
  pmSigner: string
): void {
  const predictedPath = `${ROOT}/deployments/${networkName}.predicted.json`;
  if (!existsSync(predictedPath)) {
    console.error(
      [
        `\nFATAL: ${networkName} is a MAINNET network and ${predictedPath} does not exist.`,
        "SP-07 gate (c) pre-broadcast half refuses to authorize ANY deployment transaction",
        "without the offline prediction manifest (SP-01): run scripts/predict-create2.ts with",
        "the final topology FIRST — the manifest is the only prior for the legC v4 pin.",
      ].join("\n")
    );
    process.exit(1);
  }
  const predicted = JSON.parse(readFileSync(predictedPath, "utf8")) as {
    network?: string;
    chainId?: number;
    topology?: Record<string, { address?: string }>;
    deterministic?: {
      factory?: { salt?: string; initCodeHash?: string; constructorArgs?: unknown[]; predictedAddress?: string };
    };
    contracts?: Record<string, { salt?: string; initCodeHash?: string; constructorArgs?: unknown[]; predictedAddress?: string }>;
  };
  const errors: string[] = [];
  if (predicted.network !== networkName) {
    errors.push(`manifest network is ${predicted.network ?? "absent"}, expected ${networkName}`);
  }
  if (predicted.chainId !== net.chainId) {
    errors.push(`manifest chainId is ${predicted.chainId ?? "absent"}, expected ${net.chainId} — the approved network is the one the manifest predicts`);
  }
  const planned: Record<string, PlannedContract> = { SkiaFactory: plan.factory, ...plan.contracts };
  for (const [name, rec] of Object.entries(planned)) {
    const m = name === "SkiaFactory" ? predicted.deterministic?.factory : predicted.contracts?.[name];
    if (!m) {
      errors.push(`${name}: planned at ${rec.computedAddress} but NOT in the manifest — nothing unpredictable may broadcast`);
      continue;
    }
    if (m.predictedAddress?.toLowerCase() !== rec.computedAddress.toLowerCase()) {
      errors.push(`${name}: manifest predicts ${m.predictedAddress ?? "nothing"}, plan computes ${rec.computedAddress}`);
    }
    if (m.initCodeHash?.toLowerCase() !== rec.initCodeHash.toLowerCase()) {
      errors.push(`${name}: manifest initCodeHash ${m.initCodeHash ?? "absent"} != computed ${rec.initCodeHash} (artifact drift)`);
    }
    if (m.salt?.toLowerCase() !== rec.salt.toLowerCase()) {
      errors.push(`${name}: manifest salt ${m.salt ?? "absent"} != computed ${rec.salt}`);
    }
    if (JSON.stringify(m.constructorArgs ?? null) !== JSON.stringify(rec.constructorArgs)) {
      errors.push(`${name}: manifest constructorArgs ${JSON.stringify(m.constructorArgs ?? null)} != computed ${JSON.stringify(rec.constructorArgs)}`);
    }
  }
  for (const name of Object.keys(predicted.contracts ?? {})) {
    if (!planned[name]) {
      errors.push(`${name}: in the manifest but NOT in the planned set — the plan and the SP-01 manifest disagree about WHAT broadcasts`);
    }
  }
  // Operational wallets vs the approved topology (round-two checklist):
  // deployer + treasury + relayer + paymasterSigner + sponsor, plus the
  // EntryPoint pin. Address-only env lanes (SKIA_RELAYER_ADDRESS,
  // SKIA_SPONSOR_ADDRESS, SKIA_PAYMASTER_SIGNER_ADDRESS) pin the approved
  // addresses without holding keys.
  const topo = predicted.topology ?? {};
  const actualWallets: Record<string, string> = {
    deployer: wallets.deployer,
    treasury: wallets.treasury,
    relayer: wallets.relayer,
    paymasterSigner: pmSigner,
    sponsor: wallets.sponsor,
  };
  for (const [role, actual] of Object.entries(actualWallets)) {
    const want = topo[role]?.address;
    if (!want) {
      errors.push(`topology.${role}: the manifest pins no address — the approved topology is incomplete`);
    } else if (want.toLowerCase() !== actual.toLowerCase()) {
      errors.push(`topology.${role}: manifest pins ${want}, this run resolves ${actual} — operational wallets must match the approved topology (set the ${role} env lane to the approved address)`);
    }
  }
  const ep = topo.entryPoint?.address;
  if (ep && ep.toLowerCase() !== CANONICAL_ENTRY_POINT_V7.toLowerCase()) {
    errors.push(`topology.entryPoint: manifest pins ${ep}, expected the canonical v0.7 singleton ${CANONICAL_ENTRY_POINT_V7}`);
  }
  if (errors.length > 0) {
    console.error(`\nFATAL: SP-07 pre-broadcast preflight — the OFFLINE plan does NOT match ${predictedPath}:`);
    for (const e of errors) console.error(`  - ${e}`);
    console.error(
      "\nZERO deployment transactions have been sent (fail-before-spend). Fix the drift — re-run\n" +
        "scripts/predict-create2.ts with the approved topology and re-review — never broadcast a\n" +
        "set that disagrees with the manifest."
    );
    process.exit(1);
  }
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  const actualChainId = await publicClient.getChainId();
  if (actualChainId !== net.chainId) {
    console.error(`RPC chainId mismatch: expected ${net.chainId}, got ${actualChainId} (${net.rpc})`);
    process.exit(1);
  }
  const deployerBalance = await publicClient.getBalance({ address: deployer.address });
  console.log(`\n=== Skia DETERMINISTIC deployment — ${networkName} (chainId ${net.chainId}) ===`);
  console.log(`rpc:      ${net.rpc}`);
  console.log(`deployer: ${deployer.address}`);
  console.log(`balance:  ${Number(deployerBalance) / 1e18} ETH`);
  if (isMainnetNetwork) {
    console.log(`[sp07] MAINNET network detected — gates (b) mock filter, (c) pre-broadcast + post-deploy manifest assertions, (d) universal-proxy confirmation, (e) evidence acceptance are ACTIVE`);
  }

  const treasury = treasuryAddress();
  console.log(`feeWallet (TREASURY, constructor-wired): ${treasury}`);

  // Preserve the previous canonical set before overwriting the registry.
  const outFile = `${ROOT}/deployments/${networkName}.json`;
  let previous: Record<string, unknown> | null = null;
  if (existsSync(outFile)) {
    previous = JSON.parse(await readFile(outFile, "utf8"));
  }

  // Deployment inputs, hoisted ABOVE the first broadcast (round-two): the
  // preflight needs the full operational topology to assert it against the
  // manifest BEFORE any transaction is authorized.
  const entryPoint = CANONICAL_ENTRY_POINT_V7;
  const pmSigner = paymasterSignerAddress();
  const wallets = operationalWallets(treasury); // addresses only — keys never leave env
  console.log(`erc4337: EntryPoint ${entryPoint} (canonical v0.7 singleton), paymaster verifyingSigner ${pmSigner}, boot-default session maker (relayer) ${wallets.relayer}`);

  // ── SP-07 gate (c), PRE-BROADCAST half + gate (e): fail BEFORE the first
  // spend. The complete deployment plan is computed OFFLINE (same artifacts,
  // same salt derivation, same ABI encoding as the deploy steps below — no
  // RPC, no broadcast) and asserted against the SP-01 manifest BEFORE the
  // first irreversible transaction; on mainnet the SP-07 probe evidence must
  // also be present and accepted. A missing or mismatched manifest, a
  // topology-wallet mismatch, or unresolved required verification dimensions
  // means ZERO deployment transactions (round-two review: the post-deploy
  // assertion alone is fail-after-spend-but-before-publish; that check is
  // KEPT below as the after-the-fact control).
  const plan = await computeDeploymentPlan(treasury, entryPoint, pmSigner, wallets.relayer);
  if (isMainnetNetwork) {
    assertPreBroadcastManifest(plan, wallets, pmSigner);
    const evidence = assertSp07EvidenceAccepts(net.chainId);
    const plannedCount = 1 + Object.keys(plan.contracts).length;
    console.log(
      `[sp07-preflight] PRE-BROADCAST preflight PASSED: ${plannedCount} planned addresses == deployments/${networkName}.predicted.json ` +
        `(addresses, salts, initCodeHashes, ctor args), operational wallets == approved topology, evidence ${evidence.path} accepted ` +
        `— zero transactions sent so far; broadcasting may begin`,
    );
  }

  // A. universal proxy
  const proxy = await ensureDeterministicProxy();

  // B. factory through the proxy
  const factoryArt = await loadArtifact("SkiaFactory");
  const { record: factory } = await deployFactoryViaProxy();

  // C. settlement + 4337 contracts through the factory
  // SP-07 gate (b): the network-scoped spec filter — mock-only specs never
  // reach the deployment set on a mainnet network. The SP-01 predicted set
  // for 130 has no mocks; deploying one would break determinism AND place
  // faucet tokens beside real funds.
  const specs = contractSpecs(treasury, entryPoint, pmSigner, wallets.relayer).filter(
    (spec) => !(isMainnetNetwork && spec.mockOnly === true),
  );
  if (isMainnetNetwork) {
    const excluded = contractSpecs(treasury, entryPoint, pmSigner, wallets.relayer)
      .filter((s) => s.mockOnly === true)
      .map((s) => s.name)
      .join(", ");
    console.log(`[sp07-gate-b] mock-only specs excluded from ${networkName}: ${excluded} (testnet-only faucet mocks; the predicted mainnet set has none)`);
  }
  const contracts: Record<string, ContractRecord> = {};
  let paymasterPolicyRebind: { from: string; to: string } | null = null;
  for (const spec of specs) {
    // resolve dependent constructor args at run time: the policy pins
    // (SwapERC20, SkiaAccountFactory) — SPSEC F3; the paymaster pins
    // (entryPoint, verifyingSigner, policy).
    if (spec.name === "SkiaPaymasterPolicy") {
      const swap = contracts["SwapERC20"];
      if (!swap) throw new Error("SwapERC20 must deploy before SkiaPaymasterPolicy");
      const accountFactory = contracts["SkiaAccountFactory"];
      if (!accountFactory) throw new Error("SkiaAccountFactory must deploy before SkiaPaymasterPolicy (SPSEC F3 ctor arg)");
      (spec as { args: unknown[] }).args = [swap.address, accountFactory.address];
    }
    if (spec.name === "SkiaPaymaster") {
      const policy = contracts["SkiaPaymasterPolicy"];
      if (!policy) throw new Error("SkiaPaymasterPolicy must deploy before SkiaPaymaster");
      // POLICY-DRIVEN LIFECYCLE: when a paymaster artifact already exists on
      // this chain with the same (entryPoint, verifyingSigner), REUSE it and
      // rebind its on-chain policy via setSponsorPolicy (factory admin lane)
      // instead of redeploying for a new constructor pin. A fresh chain
      // replay deploys a paymaster whose constructor pins the CURRENT policy.
      const prevPm = (previous as { contracts?: Record<string, { address: string }> })?.contracts?.SkiaPaymaster;
      let reused = false;
      if (prevPm && (await hasCode(prevPm.address))) {
        const pmAbi = (await loadArtifact("SkiaPaymaster")).abi;
        const onChainSigner = (await publicClient.readContract({ address: prevPm.address as `0x${string}`, abi: pmAbi as any, functionName: "verifyingSigner" })) as string;
        const onChainEp = (await publicClient.readContract({ address: prevPm.address as `0x${string}`, abi: pmAbi as any, functionName: "entryPoint" })) as string;
        // OWNERSHIP GUARD: only reuse a paymaster THIS factory owns. During a
        // cutover (new deployer → new factory owner), the previous paymaster is
        // owned by the OLD factory — reusing it would (a) fail the
        // pmOwner == factory sanity gate and (b) make the policy rebind via
        // adminCall revert (onlyOwner). Deploy a fresh paymaster in that case;
        // the old one stays on-chain but non-canonical (deposit migrates).
        let onChainOwner: string | null = null;
        try {
          onChainOwner = (await publicClient.readContract({ address: prevPm.address as `0x${string}`, abi: pmAbi as any, functionName: "owner" })) as string;
        } catch {
          onChainOwner = null;
        }
        const ownedByThisFactory = onChainOwner?.toLowerCase() === factory.address.toLowerCase();
        if (ownedByThisFactory && onChainSigner.toLowerCase() === pmSigner.toLowerCase() && onChainEp.toLowerCase() === entryPoint.toLowerCase()) {
          const onChainPolicy = (await publicClient.readContract({ address: prevPm.address as `0x${string}`, abi: pmAbi as any, functionName: "sponsorPolicy" })) as string;
          if (onChainPolicy.toLowerCase() !== policy.address.toLowerCase()) {
            const data = encodeFunctionData({
              abi: [{ name: "setSponsorPolicy", type: "function", stateMutability: "nonpayable", inputs: [{ type: "address" }], outputs: [] }],
              functionName: "setSponsorPolicy",
              args: [policy.address as `0x${string}`],
            });
            const rh = await walletClient.writeContract({
              address: factory.address as `0x${string}`,
              abi: (await loadArtifact("SkiaFactory")).abi as any,
              functionName: "adminCall",
              args: [prevPm.address as `0x${string}`, data],
            });
            await publicClient.waitForTransactionReceipt({ hash: rh });
            console.log(`[SkiaPaymaster] policy REBOUND via factory.adminCall → ${policy.address} (tx ${rh})`);
            paymasterPolicyRebind = { from: onChainPolicy, to: policy.address };
          }
          const prevRecord = (previous as { contracts?: Record<string, ContractRecord> }).contracts?.SkiaPaymaster;
          if (prevRecord) {
            contracts["SkiaPaymaster"] = { ...prevRecord, preexisting: true };
            console.log(`[SkiaPaymaster] artifact reused at ${prevPm.address} (policy-driven rebind, no redeploy)`);
            reused = true;
          }
        }
      }
      if (!reused) {
        (spec as { args: unknown[] }).args = [entryPoint, pmSigner, policy.address];
        if (prevPm && (await hasCode(prevPm.address))) {
          console.log(`[SkiaPaymaster] previous paymaster at ${prevPm.address} NOT reused — it is owned by a different factory (cutover universe): deploying fresh at the new deterministic address`);
        }
      }
    }
    if (spec.name === "SkiaPaymaster" && contracts["SkiaPaymaster"]) continue;
    contracts[spec.name] = await deployViaFactory(factory.address, factoryArt.abi, spec);
  }

  // ── SP-07 gate (c): SET-LEVEL computed == actual vs the offline prediction ──
  // SkiaAccountFactory v4 (legC) has NO on-chain precedent: the per-deploy
  // assertions above (computeAddress cross-check, Deployed-event target,
  // code presence) prove each deployment landed where THIS run computed —
  // but the offline SP-01 manifest is the only prior for WHAT the address
  // set should be. Before ANY faucet or registry write, the entire deployed
  // set (SkiaFactory included) must match the manifest: predicted-but-missing,
  // deployed-but-unmanifested, and mismatched addresses all abort.
  // (Round-two: KEPT as the after-the-fact control behind the pre-broadcast
  // preflight — defense in depth, not a replacement.)
  if (isMainnetNetwork) {
    const predictedPath = `${ROOT}/deployments/${networkName}.predicted.json`;
    if (!existsSync(predictedPath)) {
      console.error(
        [
          `\nFATAL: ${networkName} is a MAINNET network and ${predictedPath} does not exist.`,
          "SP-07 gate (c) refuses to broadcast without the offline prediction manifest (SP-01):",
          "run scripts/predict-create2.ts with the final topology FIRST — the manifest is the",
          "only prior for the legC v4 SkiaAccountFactory pin.",
        ].join("\n")
      );
      process.exit(1);
    }
    const predicted = JSON.parse(await readFile(predictedPath, "utf8")) as {
      status?: string;
      deterministic?: { factory?: { predictedAddress?: string } };
      contracts?: Record<string, { predictedAddress?: string; saltPreimage?: string }>;
    };
    const expected = new Map<string, string>();
    if (predicted.deterministic?.factory?.predictedAddress) {
      expected.set("SkiaFactory", predicted.deterministic.factory.predictedAddress);
    }
    for (const [name, rec] of Object.entries(predicted.contracts ?? {})) {
      if (rec.predictedAddress) expected.set(name, rec.predictedAddress);
    }
    const deployedSet: Record<string, string> = {
      SkiaFactory: factory.address,
      ...Object.fromEntries(Object.entries(contracts).map(([k, v]) => [k, v.address])),
    };
    const gateErrors: string[] = [];
    for (const [name, expectedAddr] of expected) {
      const actual = deployedSet[name];
      if (!actual) {
        gateErrors.push(`${name}: manifest predicts ${expectedAddr} but it is NOT in the deployment set`);
      } else if (actual.toLowerCase() !== expectedAddr.toLowerCase()) {
        gateErrors.push(`${name}: manifest predicts ${expectedAddr} but deployed address is ${actual}`);
      }
    }
    for (const [name, actualAddr] of Object.entries(deployedSet)) {
      if (!expected.has(name)) {
        gateErrors.push(`${name}: deployed at ${actualAddr} but NOT in the predicted manifest — nothing unpredictable may broadcast to mainnet`);
      }
    }
    if (gateErrors.length > 0) {
      console.error(
        `\nFATAL: SP-07 gate (c) — the deployed set does NOT match ${predictedPath} (${predicted.status ?? "status unknown"}):`
      );
      for (const e of gateErrors) console.error(`  - ${e}`);
      console.error(
        "\nRefusing to continue: SkiaAccountFactory v4 (legC) has no on-chain precedent —\n" +
          "the offline manifest is the only prior for the pin, and a set-level mismatch\n" +
          "means the artifact set, topology args, or salts drifted. Re-run\n" +
          "scripts/predict-create2.ts and re-review before any broadcast."
      );
      process.exit(1);
    }
    console.log(`[sp07-gate-c] deployed set matches deployments/${networkName}.predicted.json (${expected.size} addresses, 0 mismatches) — legC v4 backstop verified`);
  }

  // Self-serve float: faucet() 1M of each FRESHLY-deployed mock to the deployer.
  // SP-07 gate (b) consequence: on a mainnet network the mocks are NOT in the
  // spec set, so contracts.MockUSDC/MockDAI are undefined — the loop must skip
  // them with a loud line, never crash on a filtered spec (the trap a naive
  // spec filter would have hit: the faucet touches the mock contracts directly).
  for (const [label, rec, symbol] of [
    ["MockUSDC", contracts.MockUSDC, "USDC"],
    ["MockDAI", contracts.MockDAI, "DAI"],
  ] as const) {
    if (!rec) {
      console.log(`[faucet] ${label} is not in the deployment set for ${networkName} (SP-07 mainnet mock filter) — skipping`);
      continue;
    }
    if (rec.preexisting) {
      console.log(`[faucet] ${label} pre-existing — skipping mint (idempotent re-run)`);
      continue;
    }
    const abi = (await loadArtifact("MockERC20")).abi;
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    const hash = await walletClient.writeContract({ address: rec.address as `0x${string}`, abi: abi as any, functionName: "faucet" });
    await publicClient.waitForTransactionReceipt({ hash });
    console.log(`[faucet] ${label}: minted 1,000,000 ${symbol} -> ${deployer.address} (tx ${hash})`);
  }

  // Post-deploy sanity reads.
  const swapOwner = (await publicClient.readContract({
    address: contracts.SwapERC20.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SwapERC20")).abi as any,
    functionName: "owner",
  })) as string;
  const feeWallet = (await publicClient.readContract({
    address: contracts.SwapERC20.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SwapERC20")).abi as any,
    functionName: "feeWallet",
  })) as string;
  if (swapOwner.toLowerCase() !== factory.address.toLowerCase()) {
    throw new Error(`SwapERC20.owner is ${swapOwner}, expected the factory ${factory.address}`);
  }
  if (feeWallet.toLowerCase() !== treasury.toLowerCase()) {
    throw new Error(`SwapERC20.feeWallet is ${feeWallet}, expected TREASURY ${treasury}`);
  }
  console.log(`\n[sanity] SwapERC20.owner == SkiaFactory ✓   feeWallet == TREASURY ✓`);

  // 4337 sanity: the account stack must be bound to the canonical EntryPoint.
  const epCode = await publicClient.getCode({ address: CANONICAL_ENTRY_POINT_V7 as `0x${string}` });
  if (!epCode || epCode === "0x") {
    throw new Error(`canonical EntryPoint v0.7 has NO code at ${CANONICAL_ENTRY_POINT_V7} on ${networkName}`);
  }
  const afEntry = contracts.SkiaAccountFactory;
  const afEntryPt = (await publicClient.readContract({
    address: afEntry.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SkiaAccountFactory")).abi as any,
    functionName: "entryPoint",
  })) as string;
  // v4 (P0-3): the factory must inject the CANONICAL RELAYER as the
  // boot-default session maker — a wrong value here silently reopens the
  // unknown-maker blind spot on every future account.
  const afDefaultMaker = (await publicClient.readContract({
    address: afEntry.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SkiaAccountFactory")).abi as any,
    functionName: "defaultMaker",
  })) as string;
  const pmEntry = contracts.SkiaPaymaster;
  const pmEntryPt = (await publicClient.readContract({
    address: pmEntry.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SkiaPaymaster")).abi as any,
    functionName: "entryPoint",
  })) as string;
  const pmSignerOnChain = (await publicClient.readContract({
    address: pmEntry.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SkiaPaymaster")).abi as any,
    functionName: "verifyingSigner",
  })) as string;
  const pmPolicyOnChain = (await publicClient.readContract({
    address: pmEntry.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SkiaPaymaster")).abi as any,
    functionName: "sponsorPolicy",
  })) as string;
  const pmOwner = (await publicClient.readContract({
    address: pmEntry.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SkiaPaymaster")).abi as any,
    functionName: "owner",
  })) as string;
  if (afEntryPt.toLowerCase() !== CANONICAL_ENTRY_POINT_V7.toLowerCase()) {
    throw new Error(`SkiaAccountFactory.entryPoint is ${afEntryPt}, expected canonical EP`);
  }
  if (afDefaultMaker.toLowerCase() !== wallets.relayer.toLowerCase()) {
    throw new Error(`SkiaAccountFactory.defaultMaker is ${afDefaultMaker}, expected canonical relayer ${wallets.relayer}`);
  }
  if (pmEntryPt.toLowerCase() !== CANONICAL_ENTRY_POINT_V7.toLowerCase()) {
    throw new Error(`SkiaPaymaster.entryPoint is ${pmEntryPt}, expected canonical EP`);
  }
  if (pmSignerOnChain.toLowerCase() !== pmSigner.toLowerCase()) {
    throw new Error(`SkiaPaymaster.verifyingSigner is ${pmSignerOnChain}, expected ${pmSigner}`);
  }
  if (pmPolicyOnChain.toLowerCase() !== contracts.SkiaPaymasterPolicy.address.toLowerCase()) {
    throw new Error(`SkiaPaymaster.sponsorPolicy is ${pmPolicyOnChain}, expected ${contracts.SkiaPaymasterPolicy.address}`);
  }
  const policySettlement = (await publicClient.readContract({
    address: contracts.SkiaPaymasterPolicy.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SkiaDefaultPolicy")).abi as any,
    functionName: "settlement",
  })) as string;
  if (policySettlement.toLowerCase() !== contracts.SwapERC20.address.toLowerCase()) {
    throw new Error(`SkiaDefaultPolicy.settlement is ${policySettlement}, expected SwapERC20 ${contracts.SwapERC20.address}`);
  }
  const policyAccountFactory = (await publicClient.readContract({
    address: contracts.SkiaPaymasterPolicy.address as `0x${string}`,
    // biome-ignore lint/suspicious/noExplicitAny: forge artifact ABI is untyped at load time
    abi: (await loadArtifact("SkiaDefaultPolicy")).abi as any,
    functionName: "accountFactory",
  })) as string;
  if (policyAccountFactory.toLowerCase() !== contracts.SkiaAccountFactory.address.toLowerCase()) {
    throw new Error(`SkiaDefaultPolicy.accountFactory is ${policyAccountFactory}, expected SkiaAccountFactory ${contracts.SkiaAccountFactory.address}`);
  }
  if (pmOwner.toLowerCase() !== factory.address.toLowerCase()) {
    throw new Error(`SkiaPaymaster.owner is ${pmOwner}, expected SkiaFactory ${factory.address}`);
  }
  console.log(`[sanity] SkiaAccountFactory.entryPoint == canonical EP ✓   SkiaAccountFactory.defaultMaker == canonical relayer ✓   SkiaPaymaster bound + signer/policy/owner ✓   policy.settlement == SwapERC20 ✓   policy.accountFactory == SkiaAccountFactory ✓`);

  // Registry v2 (deterministic block + history preservation).
  const history: unknown[] = Array.isArray((previous as { history?: unknown[] })?.history)
    ? ((previous as { history: unknown[] }).history)
    : [];
  const prevContracts = (previous as { contracts?: Record<string, { address: string; txHash?: string }> } | null)?.contracts ?? {};
  const prevAddresses = Object.fromEntries(Object.entries(prevContracts).map(([k, v]) => [k, v.address]));
  const newAddresses = Object.fromEntries(Object.entries(contracts).map(([k, v]) => [k, v.address]));
  // Only previously-known contracts participate in the history check (newly
  // added contract kinds are additive, not supersessions).
  const commonKeys = Object.keys(prevAddresses).filter((k) => k in newAddresses);
  const addressesChanged =
    commonKeys.length > 0 &&
    JSON.stringify(Object.fromEntries(commonKeys.map((k) => [k, prevAddresses[k]]))) !==
      JSON.stringify(Object.fromEntries(commonKeys.map((k) => [k, newAddresses[k]])));
  if (addressesChanged) {
    history.push({
      supersededAt: new Date().toISOString(),
      note: "Superseded artifact pin under the same deterministic topology (initCode or embedded dependency changed → new salt preimage → new address). Prior addresses remain valid on-chain but are no longer canonical.",
      contracts: Object.fromEntries(
        commonKeys
          .filter((k) => prevAddresses[k].toLowerCase() !== newAddresses[k].toLowerCase())
          .map((k) => [k, { address: prevAddresses[k], txHash: prevContracts[k]?.txHash ?? null }])
      ),
      releaseNotes: "docs/release-notes-v0.1.0.md",
    });
  }

  const registry = {
    network: networkName,
    chainId: net.chainId,
    rpc: net.rpc,
    explorer: net.explorer,
    deployedAt: new Date().toISOString(),
    compiler: "solc 0.8.28 (forge, optimizer 200 runs, evm_version paris)",
    deploymentPath:
      `universal proxy ${UNIVERSAL_PROXY_ADDRESS} → SkiaFactory (CREATE2, salt keccak("${SALT_PREIMAGES.SkiaFactory}")) → contracts (fixed salts) — identical addresses on every EVM chain; ERC-4337 stack binds to the canonical EntryPoint v0.7 singleton`,
    deployer: deployer.address,
    operationalWallets: wallets,
    sp07Gates: {
      mockFilter: isMainnetNetwork ? "ACTIVE — mock-only specs excluded from the deployment set (gate b)" : "not applicable (non-mainnet network)",
      preBroadcastManifestPreflight: isMainnetNetwork ? "ACTIVE — the complete OFFLINE plan (addresses, salts, initCodeHashes, ctor args, topology wallets) asserted against deployments/" + networkName + ".predicted.json BEFORE the first transaction; any mismatch = ZERO deployment transactions (gate c, pre-broadcast half)" : "not applicable (non-mainnet network)",
      predictedSetAssertion: isMainnetNetwork ? "ACTIVE — deployed set re-asserted against deployments/" + networkName + ".predicted.json after deployment, before any faucet or registry write (gate c, post-deployment half)" : "not applicable (non-mainnet network)",
      verificationEvidence: isMainnetNetwork ? "REQUIRED — SP-07 probe evidence accepted before the first transaction (verdict VERIFIED, verifierVersion >= 2, chain match, hard-gate dimensions verified, venue identity resolved, P10 recorded) (gate e)" : "not applicable (non-mainnet network)",
      universalProxyConfirmation: "required on mainnet when the Arachnid proxy is absent: explicit --deploy-universal-proxy / SKIA_ALLOW_UNIVERSAL_PROXY_DEPLOY AND the probe evidence's P10 record must agree with the live absence (gate d)",
    },
    deterministic: {
      proxy,
      factory,
      saltPreimages: SALT_PREIMAGES,
      note:
        "CREATE2 targets are pure functions of (deployer address, salt, initCodeHash). Recompiling with a different solc/settings changes initCodeHash and therefore the address — treat the recorded initCodeHash as the artifact pin. TREASURY address is part of SwapERC20's initCode (feeWallet constructor arg) and must stay identical across chains.",
    },
    contracts,
    history,
    erc4337: {
      entryPoint: {
        address: CANONICAL_ENTRY_POINT_V7,
        kind: "canonical eth-infinitism EntryPoint v0.7 singleton (pre-audited, same address on every major chain) — never deployed by Skia",
        verifiedBehavior: "getUserOpHash matches v0.7 UserOperationLib math byte-for-byte on live bytecode; handleOps/getNonce/getSenderAddress/stake manager present",
      },
      accountFactory: {
        name: "SkiaAccountFactory",
        address: contracts.SkiaAccountFactory.address,
        saltPreimage: SALT_PREIMAGES.SkiaAccountFactory,
        fork: "eth-infinitism/account-abstraction v0.7.0 SimpleAccountFactory (GPL-3.0), direct salted construction (no proxy/UUPS); v4 = P0-3 session-key hardening (per-key maker allowlist + per-token 24h caps on the account) + boot-default maker injection",
        accountAddressFormula: "CREATE2(SkiaAccountFactory, bytes32(salt), keccak(creationCode ++ abi.encode(entryPoint, owner, defaultMaker))) — chainId-free, identical on every chain; defaultMaker = canonical relayer (boot-default session maker, owner-retargetable per account)",
      },
      paymaster: {
        name: "SkiaPaymaster",
        address: contracts.SkiaPaymaster.address,
        saltPreimage: SALT_PREIMAGES.SkiaPaymaster,
        fork: "eth-infinitism/account-abstraction v0.7.0 VerifyingPaymaster + BasePaymaster (GPL-3.0), flattened + Skia sponsorship telemetry + ON-CHAIN sponsorship policy hook (ISponsorPolicy)",
        verifyingSigner: pmSigner,
        verifyingSignerKeyHeld: paymasterSignerKeyHeld,
        sponsorPolicy: {
          name: "SkiaDefaultPolicy",
          address: contracts.SkiaPaymasterPolicy.address,
          saltPreimage: SALT_PREIMAGES.SkiaPaymasterPolicy,
          rule: "only settlement operations are sponsorable: target == SwapERC20, ERC20 approvals granted TO SwapERC20, 0-value account self-management, and deploy-only ops — everything else is rejected on-chain (EP AA34), even if the off-chain ticket signer were compromised",
          swappable: "owner binds new ISponsorPolicy contracts via factory.adminCall — policy-driven, never hardcoded (future: user-pays, merchant-pays, treasury-subsidized)",
          ...(paymasterPolicyRebind ? { reboundFrom: paymasterPolicyRebind.from } : {}),
        },
        funder: "SPONSOR operational key (deposit + stake) — Skia-owned sponsorship, no vendor-hosted paymaster",
      },
      note: "SkiaAccount/SkiaAccountFactory/SkiaPaymaster are audited-source forks with delimited additive sections — see contracts/src/account/PROVENANCE.md. Session keys (expiry, 24h native cap, independent target×selector allowlists, v4: per-key maker allowlist + per-token 24h caps with default-relayer boot posture; E2 policy generations — every replace/revoke/retarget bumps the generation, stale entries are ignored at read time, spending counters are cumulative across rotations, authorizations are bound to the generation tuple at BOTH validation and the execution boundary; E3 approval authority — the session lane refuses approve/increaseAllowance/setApprovalForAll unconditionally, and no policy grade reachable from the shipped artifacts grants it) are additive on SkiaAccount. Skia derives components from previously audited upstream implementations of AirSwap and eth-infinitism account abstraction. Skia-specific modifications, their integration and the resulting deployed system have not yet received an independent security audit.",
    },
    notes:
      "SwapERC20 is AirSwap-SwapERC20-v4-domain-compatible (name 'SwapERC20', version '4'); " +
      "Mock tokens have an open faucet() for testnet-only self-serve mints (mocks are excluded entirely on mainnet networks — SP-07 gate b). " +
      "All contracts deployed deterministically via SkiaFactory (children see msg.sender == factory; owner-gated calls relay through factory.adminCall). " +
      "This registry is the address source of truth for the chain adapter and the x-testnet contract block.",
  };

  const outDir = `${ROOT}/deployments`;
  await mkdir(outDir, { recursive: true });
  await writeFile(outFile, JSON.stringify(registry, null, 2) + "\n");

  console.log(`\n=== DONE — registry written to ${outFile} ===`);
  console.log(JSON.stringify(Object.fromEntries(Object.entries(registry.contracts).map(([k, v]) => [k, v.address])), null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\nDEPLOY FAILED:", err);
    process.exit(1);
  });
