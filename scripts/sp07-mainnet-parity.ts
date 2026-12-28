#!/usr/bin/env bun
/**
 * sp07-mainnet-parity.ts — SP-07: chain-130 (Unichain mainnet) config
 * verification, made runnable (docs/ops/unichain-mainnet-config.md).
 * VERIFIER v2 (v2.1 = round-two refinements; verifierVersion 3) — hardens
 * the v1 probe per the 2026-12 review findings (ChatGPT sol-6.2 findings
 * 01/02/03/05/06 + the Qwen red-team items).
 *
 * READ-ONLY by construction: eth_chainId / eth_blockNumber /
 * eth_getBlockByNumber / eth_getCode / eth_getStorageAt / eth_call against
 * the TWO public endpoints only. No private keys, no signature, no broadcast,
 * no writes anywhere except the evidence batch under tool-results/. This is
 * the FIRST legitimate chain-130 contact by a tracked tool — poros-cadence.ts
 * stays 1301-only by its own charter. Chain-name discipline: every fact in
 * the evidence names chain 130 (Unichain MAINNET).
 *
 * Every address it touches comes from src/lib/server/poros/uniswap-v3-mainnet.ts
 * (the docs-pinned PRE-REGISTRATION config — the single source of truth).
 * Nothing here discovers an address on-chain; it verifies pins.
 *
 * v2 changes (each maps to a review finding, never laundered):
 *   - CACHE-FREE READS (F02): the public clients are built with cacheTime: 0
 *     and every eth_blockNumber read passes { cacheTime: 0 } — v1's viem
 *     client cache made repeated head reads answer from the LRU window, so
 *     the committed cadence pattern (repeated heights + jumps) was partially
 *     a client-side artifact, not pure chain behavior. Cadence numbers from
 *     v1 are INPUTS ONLY anyway; v2 is the measurement to trust.
 *   - FRESHNESS IS ITS OWN PROPERTY (F03): provider agreement about a
 *     HISTORICAL block (P2 hash parity) does not establish that either
 *     provider is CURRENT. P2b reads each provider's OWN head block and
 *     gates its age against --max-head-age-seconds (default 300). Identity,
 *     freshness and consistency are three independently evaluated properties.
 *   - ANCHOR HASH PINNED ACROSS THE RUN (F03): the anchor block's hash is
 *     pinned at setup (P2) and RE-VERIFIED after the whole sweep (P9) — a
 *     hash that moved mid-run means a reorg or provider inconsistency
 *     happened DURING verification and every mid-run pinned read is suspect.
 *   - ZEPPINOS PROXY SLOTS + IMPLEMENTATION RESOLUTION (F01): USDC's
 *     FiatTokenProxy uses the legacy ZeppelinOS convention
 *     (keccak("org.zeppelinos.proxy.implementation")), NOT EIP-1967 — v1's
 *     empty-EIP-1967 result was a false negative waiting to be misread. P4
 *     now inspects BOTH conventions, classifies proxy status (an unsuccessful
 *     detection is recorded as detection_inconclusive, NEVER as evidence of
 *     immutability), and RESOLVES the implementation address + pins its code
 *     hash. Issuer-side administrative authority is a separate property from
 *     Skia's sovereign authorization — the evidence keeps them distinct.
 *   - BIDIRECTIONAL QUOTE + VERDICT DIMENSIONS (F05): the forward quote
 *     parity gate (P7) gains a record-only reverse quote (P7b) — one
 *     direction does not establish market quality both ways — and the
 *     verdict now lists what each dimension DOES establish: executable depth
 *     per trade size and settlement guarantees are explicitly PENDING, not
 *     implied by a passing quote.
 *   - FAIL-CLOSED EVIDENCE (F06): the verdict is persisted INSIDE the JSON
 *     evidence record (not only stdout), the evidence gains verifierVersion,
 *     repositoryCommit and a manifestDigest of the pinned config block, and
 *     an evidence-write failure now FAILS the run — a verification without
 *     its required evidence record is a verification failure, not a log line.
 *   - UNIVERSAL PROXY PRESENCE (P10, Qwen probe item): eth_getCode on the
 *     canonical Arachnid deterministic-deployment proxy at 130 — the deploy
 *     script reuses it when present, or funds the one-time signer and
 *     broadcasts the canonical pre-signed tx when absent (confirm before
 *     broadcast either way).
 *
 * v2.1 changes (round-two review, 2026-12-21 — additive, no semantics lost):
 *   - BYTECODE-PRESENCE NORMALIZATION (P3/P4/P10): viem can return undefined
 *     for absent bytecode depending on the action and version (documented
 *     upstream behavior; pinned viem ^2.57.7). Presence checks now normalize
 *     the absence case explicitly (!!code && code !== "0x") instead of
 *     assuming the "0x" sentinel. An undefined read lands as an honest
 *     empty/FAIL row, never a thrown TypeError swallowed into UNKNOWN.
 *   - VERIFICATION TIERS: the record carries an explicit verificationTiers
 *     block (observationComplete / venueIdentityVerified / deploymentReady:
 *     false / executionReady: false). A probe can only ever claim the lower
 *     tiers; the upper ones are claimed by NOTHING here — they are CONSUMED
 *     by downstream gates (the deploy script's gate (e) refuses a broadcast
 *     unless venueIdentityVerified). Verdict semantics unchanged.
 *   - verifierVersion: 2 → 3 (schema additive; the deploy gate accepts >= 2).
 *
 * Phases (each recorded; failures never laundered):
 *   P1 chain identity — eth_chainId == 130 on BOTH endpoints. HARD GATE: a
 *      wrong chain or an unreachable endpoint aborts (every later read would
 *      be garbage-in).
 *   P2 head consistency — the decisive cross-provider test. Operator curl
 *      evidence (2026-12-20): two sequential eth_blockNumber reads differed
 *      by 21 blocks on a ~1s/block chain — sequencing, not provider lag;
 *      block-NUMBER deltas prove nothing. The BLOCK HASH at the common height
 *      must match, on both samples (Qwen rule: trust a hash you can verify,
 *      never a provider's word). HARD GATE: a hash mismatch aborts —
 *      inconsistent observations poison every later read. The anchor block's
 *      hash is pinned HERE on both providers (P9 re-verifies it at the end).
 *   P2b provider freshness (v2) — each provider's OWN head block timestamp
 *      is checked against --max-head-age-seconds. HARD GATE: a head older
 *      than the threshold FAILS (a stale provider agreeing about history is
 *      still stale). A future-dated head is recorded as suspected clock skew
 *      (record only — the concern is staleness, not skew).
 *   P3 runtime code parity — eth_getCode at the pinned anchor on BOTH
 *      endpoints per pinned address: non-empty on both, keccak256 of runtime
 *      code equal across providers (the §1 byte-parity standard that wired
 *      1301, mirrored for 130; code HASHES pinned — nobody pastes bytecode).
 *   P4 proxy presence — FACT RECORDS ONLY, no gate: EIP-1967 AND ZeppelinOS
 *      slot reads + the EIP-1167 minimal-proxy bytecode pattern + proxy-status
 *      classification + RESOLVED implementation identity (address + code hash
 *      at the anchor, both providers). USDC is expected to be a FiatToken
 *      proxy; WETH9 is not — record what IS, gate on nothing here.
 *   P5 on-chain identity — symbol()/decimals()/name() read FROM the
 *      contracts at the pinned anchor: symbol and decimals must match the
 *      pins exactly (no assumed tickers — the phase0 rule; the runtime half
 *      of the mock-spec filter: a fixture cannot fake Circle's mainnet
 *      address + identity).
 *   P6 pools + liquidity — Factory.getPool(USDC, WETH) across the four
 *      tiers at the pinned anchor; per-tier pool identity (token0/token1/fee)
 *      + liquidity() — the venue-liquidity PRESENCE precondition for the
 *      Poros lane on 130 (NOT executable depth for a trade size — that is
 *      the F05 pending dimension). A verified absence per tier is a RECORD,
 *      never a failure; UNKNOWN always is one.
 *   P7 quote parity — QuoterV2.quoteExactInputSingle (USDC → WETH, the
 *      deepest liquid tier) executed at the SAME pinned block against BOTH
 *      endpoints: amountOut must match EXACTLY (cross-provider state parity
 *      at one block — the S-1 spike standard).
 *   P7b reverse quote (v2, record-only) — WETH → USDC at the same tier and
 *      pinned block: cross-provider parity is checked (a mismatch FAILS —
 *      state inconsistency is state inconsistency); an unreachable reverse
 *      tier is UNKNOWN. Existence of a forward quote does not establish
 *      bidirectional market quality (F05).
 *   P8 cadence sample (v2: cache-free) — head sampling on the primary read
 *      endpoint with per-read latency (p50/p95/p99), max stagnation
 *      (consecutive identical heads) and backward-head detection →
 *      blocks/min estimate + a latest/safe/finalized snapshot on BOTH
 *      providers (Flashblocks: latest may be a ~200ms preconfirmed
 *      flashblock; safe/finalized are the settled heads the anchor policy
 *      must target). INPUTS ONLY for the anchor-policy re-pin (the C4
 *      discipline: this tool pins nothing — the pin lands as its own
 *      reviewed commit).
 *   P9 anchor integrity (v2) — the anchor block hash pinned at setup is
 *      RE-READ from both providers after the whole sweep. HARD GATE: a hash
 *      that moved between run start and end FAILS the run (reorg or provider
 *      inconsistency DURING verification — mid-run reads are suspect).
 *   P10 universal proxy presence (v2, record-only) — eth_getCode on the
 *      canonical Arachnid proxy on both endpoints; presence + code-hash
 *      parity recorded; absence routes the broadcast through the deploy
 *      script's fund-and-broadcast path (confirm before broadcast).
 *
 * Exit codes:
 *   0 — VERIFIED (all checks passed; verified absences are records).
 *   1 — FAILED or UNKNOWN: evidence is STILL WRITTEN — the failure IS the
 *       record, never a silent absence (the morpho-refresher discipline).
 *       v2: an evidence-write failure ALSO exits 1 (fail-closed, F06).
 *   2 — usage/config error.
 *
 * Usage:
 *   bun scripts/sp07-mainnet-parity.ts [--samples 20] [--interval-ms 1000]
 *       [--quote-amount-in 1000000] [--max-head-age-seconds 300]
 *       [--skip-cadence]
 *
 * Evidence: tool-results/sp07-mainnet-parity/parity-<epoch>.json + SHA256SUMS.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createPublicClient,
  defineChain,
  getAddress,
  http,
  keccak256,
  parseAbi,
  toBytes,
  toHex,
  type PublicClient,
} from "viem";
import {
  UNICHAIN_MAINNET_CHAIN_ID_NUMERIC,
  UNICHAIN_MAINNET_FACTORY,
  UNICHAIN_MAINNET_FEE_TIERS,
  UNICHAIN_MAINNET_QUOTER_V2,
  UNICHAIN_MAINNET_RPC,
  UNICHAIN_MAINNET_SOURCES,
  UNICHAIN_MAINNET_SWAP_ROUTER_02,
  UNICHAIN_MAINNET_TOKENS,
  assertMainnetVenueSpec,
} from "@/lib/server/poros/uniswap-v3-mainnet";

const USAGE = `usage: bun scripts/sp07-mainnet-parity.ts [--samples 20] [--interval-ms 1000]
                    [--quote-amount-in 1000000] [--max-head-age-seconds 300]
                    [--skip-cadence]
  --samples               P8 head-sample count on the primary read endpoint (default 20, max 200)
  --interval-ms           P8 sampling interval in ms (default 1000, min 50)
  --quote-amount-in       P7 quoteExactInputSingle amountIn, USDC base units (default 1000000 = 1 USDC)
  --max-head-age-seconds  P2b freshness ceiling for each provider's own head (default 300)
  --skip-cadence          skip P8 (re-runs focusing on the parity phases)
exit codes: 0 VERIFIED | 1 FAILED / UNKNOWN (evidence still written) | 2 usage error`;

/** BigInt-safe JSON: bigint values serialize as strings (never floats). */
const bigintReplacer = (_key: string, value: unknown): unknown =>
  typeof value === "bigint" ? value.toString() : value;

const msg = (err: unknown): string => {
  const text = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").trim();
  return text.length > 240 ? `${text.slice(0, 237)}...` : text;
};

const sleep = (ms: number): Promise<void> => new Promise<void>((r) => setTimeout(r, ms));

function fail(message: string, code: number): never {
  console.error(`[sp07-parity] ${message}`);
  process.exit(code);
}

interface Args {
  samples: number;
  intervalMs: number;
  quoteAmountIn: string;
  maxHeadAgeSeconds: number;
  skipCadence: boolean;
}

function parseArgs(argv: string[]): Args | null {
  const args: Args = {
    samples: 20,
    intervalMs: 1000,
    quoteAmountIn: "1000000",
    maxHeadAgeSeconds: 300,
    skipCadence: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = i + 1 < argv.length ? argv[i + 1] : undefined;
    if (a === "--skip-cadence") {
      args.skipCadence = true;
      continue;
    }
    if (a === "--samples" || a === "--interval-ms" || a === "--max-head-age-seconds") {
      if (next === undefined || !/^\d+$/.test(next) || Number(next) <= 0) return null;
      if (a === "--samples") args.samples = Number(next);
      else if (a === "--interval-ms") args.intervalMs = Number(next);
      else args.maxHeadAgeSeconds = Number(next);
      i += 1;
      continue;
    }
    if (a === "--quote-amount-in") {
      if (next === undefined || !/^\d+$/.test(next) || BigInt(next) <= 0n) return null;
      args.quoteAmountIn = next;
      i += 1;
      continue;
    }
    return null; // unknown flag — usage error, never a guessed sample
  }
  if (args.samples > 200 || args.intervalMs < 50 || args.maxHeadAgeSeconds <= 0) return null;
  return args;
}

function clientFor(url: string, name: string): PublicClient {
  const chain = defineChain({
    id: UNICHAIN_MAINNET_CHAIN_ID_NUMERIC,
    name,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [url] } },
    testnet: false,
  });
  // v2 (F02): cacheTime: 0 at the CLIENT level — viem's default 1_000 ms LRU
  // window made back-to-back head reads answer from cache. Cadence evidence
  // must measure the CHAIN, not the client's memoization.
  return createPublicClient({ chain, transport: http(url, { timeout: 20_000 }), cacheTime: 0 });
}

const TOKEN_ABI = parseAbi([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function name() view returns (string)",
]);
const FACTORY_ABI = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const POOL_ABI = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function liquidity() view returns (uint128)",
]);
const QUOTER_ABI = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

/** EIP-1967 storage slots, COMPUTED (keccak(label) − 1) — no magic constants. */
const eip1967Slot = (label: string): string =>
  toHex(BigInt(keccak256(toBytes(label))) - 1n, { size: 32 });

/** v2 (F01): ZeppelinOS slots are the RAW keccak(label) — NO −1 offset. The
 *  EIP-1967 convention deliberately added the −1 to avoid colliding with the
 *  pre-existing zos slots; Circle's FiatTokenProxy still points at the zos
 *  slot, so an EIP-1967-only sweep reads USDC's implementation as "empty". */
const zosSlot = (label: string): string => keccak256(toBytes(label));

const SLOTS = {
  implementation: eip1967Slot("eip1967.proxy.implementation"),
  beacon: eip1967Slot("eip1967.proxy.beacon"),
  admin: eip1967Slot("eip1967.proxy.admin"),
  zosImplementation: zosSlot("org.zeppelinos.proxy.implementation"),
  zosAdmin: zosSlot("org.zeppelinos.proxy.admin"),
} as const;
const EIP1167_PATTERN = "363d3d373d3d3d363d73"; // minimal-proxy bytecode marker

/** Canonical Arachnid deterministic-deployment proxy — the P10 subject. */
const UNIVERSAL_PROXY_ADDRESS = "0x4e59b44847b379578588920cA78FbF26c0B4956C";

interface PoolRow {
  feeTierBps: number;
  pool: string | null;
  outcome: "liquid" | "zero_liquidity" | "no_pool" | "unreachable";
  token0?: string;
  token1?: string;
  onChainFeeUnits?: number;
  liquidityRaw?: string;
  identityMatch?: boolean;
  detail?: string;
}

interface HeadSample {
  at: string;
  head: string;
  latencyMs?: number;
}

/** v2 (F05/F06): per-phase status map — the verdict lists what each dimension
 *  DOES establish, never lets a passing quote imply an unmeasured property. */
const phaseStatus: Record<string, string> = {
  GUARD: "skipped",
  P1: "skipped",
  P2: "skipped",
  P2b: "skipped",
  P3: "skipped",
  P4: "skipped",
  P5: "skipped",
  P6: "skipped",
  P7: "skipped",
  P7b: "skipped",
  P8: "skipped",
  P9: "skipped",
  P10: "skipped",
};

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return;
  }
  const args = parseArgs(argv);
  if (!args) fail(`invalid arguments\n${USAGE}`, 2);

  const startedAt = new Date().toISOString();
  const record: Record<string, unknown> = {
    tool: "sp07-mainnet-parity",
    verifierVersion: 3,
    capturedAt: startedAt,
    charter: "SP-07 — docs/ops/unichain-mainnet-config.md; READ-ONLY, no keys, no broadcast",
    chain: {
      label: "unichain-mainnet",
      venueChainIdNumeric: UNICHAIN_MAINNET_CHAIN_ID_NUMERIC,
      note: "Unichain MAINNET (130) — the first legitimate chain-130 contact by a tracked tool; poros-cadence.ts stays 1301-only",
    },
    registrationStatus:
      "pre-registration — the config is NOT in CHAIN_CONFIGS; registration IS the separate cutover commit",
    args: { ...args },
    config: {
      rpc: UNICHAIN_MAINNET_RPC,
      factory: UNICHAIN_MAINNET_FACTORY,
      quoterV2: UNICHAIN_MAINNET_QUOTER_V2,
      swapRouter02: UNICHAIN_MAINNET_SWAP_ROUTER_02,
      feeTiers: UNICHAIN_MAINNET_FEE_TIERS,
      tokens: UNICHAIN_MAINNET_TOKENS,
      sources: UNICHAIN_MAINNET_SOURCES,
    },
    preProbeOperatorEvidence: {
      date: "2026-12-20",
      source: "operator terminal (Pete, Mac) — curl against both endpoints",
      facts: [
        "eth_chainId → 0x82 (130) on BOTH endpoints",
        "eth_blockNumber sequential reads: native 0x3ff5848 then Pocket 0x3ff585d — 21 blocks apart across two manual commands on a ~1s/block chain (sequencing, not provider lag)",
        "eth_getCode on the Factory ran on both (bytecode too large to paste — this probe pins code HASHES instead)",
      ],
    },
  };

  // v2 (F06): provenance + release-manifest precursor. The digest covers the
  // PINNED config block (addresses, tiers, sources, RPC choices) — a reviewed,
  // versioned production manifest with its own recorded digest is the cutover
  // PR's job (F04); this digest pins what THIS run verified.
  let repositoryCommit: string | null = null;
  try {
    repositoryCommit = execSync("git rev-parse HEAD", {
      cwd: new URL("..", import.meta.url).pathname,
      encoding: "utf8",
    }).trim();
  } catch {
    repositoryCommit = null; // recorded as null, never guessed
  }
  record.repositoryCommit = repositoryCommit;
  const manifestDigest = createHash("sha256").update(JSON.stringify(record.config)).digest("hex");
  record.manifestDigest = manifestDigest;

  let failed = false;
  let unknown = false;
  const markFail = (phase: string, why: string): void => {
    failed = true;
    phaseStatus[phase] = "failed";
    console.error(`[sp07-parity] ${phase} FAIL: ${why}`);
  };
  const markUnknown = (phase: string, why: string): void => {
    unknown = true;
    phaseStatus[phase] = "unknown";
    console.error(`[sp07-parity] ${phase} UNKNOWN: ${why}`);
  };

  /* ------------------------------- static config guard (mock-spec, half 1) */
  try {
    assertMainnetVenueSpec();
    phaseStatus.GUARD = "verified";
    console.error("[sp07-parity] config guard: assertMainnetVenueSpec PASS (closed docs-pinned set, no fixture class)");
  } catch (err) {
    record.configGuardError = msg(err);
    markFail("GUARD", msg(err));
  }

  const primary = clientFor(UNICHAIN_MAINNET_RPC.primaryRead, "sp07-primary-read");
  const reference = clientFor(UNICHAIN_MAINNET_RPC.verificationReference, "sp07-verification-ref");

  /* ------------------------------------------------ P1 chain identity (GATE) */
  const p1Endpoints: Record<string, unknown> = {};
  let p1Pass = !failed;
  for (const [role, client] of [
    ["primaryRead", primary],
    ["verificationReference", reference],
  ] as const) {
    try {
      const chainId = await client.getChainId();
      const pass = chainId === UNICHAIN_MAINNET_CHAIN_ID_NUMERIC;
      p1Endpoints[role] = {
        url: role === "primaryRead" ? UNICHAIN_MAINNET_RPC.primaryRead : UNICHAIN_MAINNET_RPC.verificationReference,
        chainId,
        expected: UNICHAIN_MAINNET_CHAIN_ID_NUMERIC,
        pass,
      };
      if (!pass) {
        markFail("P1", `${role} answered chainId ${chainId}, expected 130 — aborting, every later read would be garbage-in`);
        p1Pass = false;
      } else {
        console.error(`[sp07-parity] P1 ${role} chainId=${chainId} OK`);
      }
    } catch (err) {
      p1Endpoints[role] = { url: role === "primaryRead" ? UNICHAIN_MAINNET_RPC.primaryRead : UNICHAIN_MAINNET_RPC.verificationReference, unknown: msg(err) };
      markUnknown("P1", `${role} chainId read failed: ${msg(err)} — aborting`);
      p1Pass = false;
    }
  }
  if (p1Pass) phaseStatus.P1 = "verified";
  record.p1ChainIdentity = { endpoints: p1Endpoints, gate: p1Pass };

  let anchorPinned = false;
  let pinnedAnchorHash: string | null = null;

  if (p1Pass) {
    /* ------------------------------------- P2 head consistency (HASH test) */
    const p2Samples: Record<string, unknown>[] = [];
    let p2Pass = true;
    let minHead: bigint | null = null;
    for (let i = 0; i < 2; i++) {
      try {
        const headP = await primary.getBlockNumber({ cacheTime: 0 });
        const headN = await reference.getBlockNumber({ cacheTime: 0 });
        const h = headP < headN ? headP : headN;
        const blockP = await primary.getBlock({ blockNumber: h });
        const blockN = await reference.getBlock({ blockNumber: h });
        // v2 (F03): freshness is a SEPARATE property — read each provider's
        // OWN head block and record its age against the local clock.
        const ownHeadP = await primary.getBlock({ blockNumber: headP });
        const ownHeadN = await reference.getBlock({ blockNumber: headN });
        const nowSec = Math.floor(Date.now() / 1000);
        const ageP = nowSec - Number(ownHeadP.timestamp);
        const ageN = nowSec - Number(ownHeadN.timestamp);
        const match = blockP.hash.toLowerCase() === blockN.hash.toLowerCase();
        p2Samples.push({
          at: new Date().toISOString(),
          headPocket: headP.toString(),
          headNative: headN.toString(),
          deltaBlocks: Number(headP - headN),
          commonHeight: h.toString(),
          hashPocket: blockP.hash,
          hashNative: blockN.hash,
          hashMatch: match,
          headAgeSecondsPocket: ageP,
          headAgeSecondsNative: ageN,
          clockSkewSuspected: ageP < 0 || ageN < 0,
        });
        if (!match) {
          markFail("P2", `BLOCK HASH at height ${h} differs across providers — inconsistent observations, gate refuses`);
          p2Pass = false;
        } else {
          console.error(
            `[sp07-parity] P2 sample ${i + 1}: heads ${headP}/${headN} (Δ${Number(headP - headN)}), hash at ${h} MATCH (own-head ages ${ageP}s/${ageN}s)`,
          );
        }
        minHead = h;
      } catch (err) {
        p2Samples.push({ at: new Date().toISOString(), unknown: msg(err) });
        markUnknown("P2", msg(err));
        p2Pass = false;
        break;
      }
      if (i === 0) await sleep(1500);
    }
    record.p2HeadConsistency = {
      samples: p2Samples,
      gate: p2Pass,
      note: "block-number deltas across sequential manual reads prove nothing (the chain advances between reads); the BLOCK HASH at the common height is the decisive test — trust a hash you can verify, never a provider's word. v2 (F03): hash agreement about a HISTORICAL height is IDENTITY, not FRESHNESS — P2b evaluates freshness independently",
    };

    /* --------------------------------- P2b provider freshness (v2, GATE) */
    if (p2Pass) {
      const freshnessRows = p2Samples
        .filter((s) => typeof s.headAgeSecondsPocket === "number")
        .map((s) => ({
          at: s.at,
          headAgeSecondsPocket: s.headAgeSecondsPocket,
          headAgeSecondsNative: s.headAgeSecondsNative,
          clockSkewSuspected: s.clockSkewSuspected,
          freshPocket: (s.headAgeSecondsPocket as number) >= 0 && (s.headAgeSecondsPocket as number) <= args.maxHeadAgeSeconds,
          freshNative: (s.headAgeSecondsNative as number) >= 0 && (s.headAgeSecondsNative as number) <= args.maxHeadAgeSeconds,
        }));
      let p2bPass = true;
      for (const row of freshnessRows) {
        if (row.clockSkewSuspected) {
          console.error(`[sp07-parity] P2b note: a head timestamp is in the future vs the local clock — suspected clock skew, recorded (the freshness concern is staleness, not skew)`);
        }
        if (!row.freshPocket) {
          markFail("P2b", `primaryRead head is ${row.headAgeSecondsPocket}s old (ceiling ${args.maxHeadAgeSeconds}s) — the provider agrees about history but is NOT current`);
          p2bPass = false;
        }
        if (!row.freshNative) {
          markFail("P2b", `verificationReference head is ${row.headAgeSecondsNative}s old (ceiling ${args.maxHeadAgeSeconds}s) — the provider agrees about history but is NOT current`);
          p2bPass = false;
        }
      }
      if (p2bPass) {
        phaseStatus.P2b = "verified";
        console.error(`[sp07-parity] P2b freshness OK: both providers' own heads within ${args.maxHeadAgeSeconds}s`);
      }
      record.p2bProviderFreshness = {
        maxHeadAgeSeconds: args.maxHeadAgeSeconds,
        rows: freshnessRows,
        gate: p2bPass,
        note: "F03: identity (same chain + same block hash), freshness (neither provider exceeds the head-age ceiling) and consistency (all subsequent reads pinned to ONE anchor) are three INDEPENDENTLY evaluated properties — P2+P2b+P9 together establish all three",
      };
    }

    if (p2Pass && minHead !== null) {
      // The pinned anchor sits behind BOTH heads so every provider can answer
      // at the SAME block — the whole contract-read sweep below is pinned to it.
      const anchor = minHead > 2n ? minHead - 2n : minHead;
      record.anchorBlock = anchor.toString();
      console.error(`[sp07-parity] anchor block ${anchor} (min(head) − 2 — readable on BOTH providers)`);

      // v2 (F03): PIN the anchor's hash across the run. Every mid-run read is
      // justified by THIS hash; P9 re-verifies it after the sweep.
      try {
        const anchorP = await primary.getBlock({ blockNumber: anchor });
        const anchorN = await reference.getBlock({ blockNumber: anchor });
        const anchorHashParity = anchorP.hash.toLowerCase() === anchorN.hash.toLowerCase();
        record.anchorBlockHash = anchorP.hash;
        record.anchorHashParityAcrossProviders = anchorHashParity;
        if (!anchorHashParity) {
          markFail("P2", `anchor block ${anchor} hash differs across providers — refusing to pin; the sweep below would read two different worlds`);
        } else {
          pinnedAnchorHash = anchorP.hash.toLowerCase();
          anchorPinned = true;
          if (p2Pass) phaseStatus["P2"] = "verified";
          console.error(`[sp07-parity] anchor hash pinned on BOTH providers: ${pinnedAnchorHash.slice(0, 18)}…`);
        }
      } catch (err) {
        markUnknown("P2", `anchor block read failed: ${msg(err)} — the anchor hash is NOT pinned; the pinned sweep is skipped`);
      }

      if (anchorPinned) {
        const pinned: { name: string; address: string }[] = [
          { name: "FACTORY", address: UNICHAIN_MAINNET_FACTORY },
          { name: "QUOTER_V2", address: UNICHAIN_MAINNET_QUOTER_V2 },
          { name: "SWAP_ROUTER_02", address: UNICHAIN_MAINNET_SWAP_ROUTER_02 },
          ...Object.values(UNICHAIN_MAINNET_TOKENS).map((t) => ({ name: `TOKEN_${t.symbol}`, address: t.address })),
        ];
        const codeByAddress = new Map<string, string>();

        /* ------------------------------------------ P3 runtime code parity */
        const p3Rows: Record<string, unknown>[] = [];
        for (const p of pinned) {
          const addr = getAddress(p.address);
          try {
            const codeP = await primary.getCode({ address: addr, blockNumber: anchor });
            const codeN = await reference.getCode({ address: addr, blockNumber: anchor });
            // v2.1 (round-two): viem can return undefined for absent bytecode
            // depending on the action and version — normalize the absence case
            // explicitly (!!code && code !== "0x") instead of assuming the
            // "0x" sentinel. An undefined read is an honest empty, not a
            // thrown TypeError swallowed into UNKNOWN.
            const presentP = !!codeP && codeP !== "0x";
            const presentN = !!codeN && codeN !== "0x";
            const hashP = presentP ? keccak256(codeP) : null;
            const hashN = presentN ? keccak256(codeN) : null;
            const empty = !presentP || !presentN;
            const row = {
              name: p.name,
              address: addr,
              byteLengthPocket: presentP ? (codeP.length - 2) / 2 : 0,
              byteLengthNative: presentN ? (codeN.length - 2) / 2 : 0,
              codeHashPocket: hashP,
              codeHashNative: hashN,
              codeParity: hashP !== null && hashP === hashN,
              empty,
            };
            p3Rows.push(row);
            if (empty) {
              markFail("P3", `${p.name} has no runtime code on ${row.byteLengthPocket === 0 ? "the primary endpoint" : "the verification endpoint"} at anchor ${anchor}`);
            } else if (!row.codeParity) {
              markFail("P3", `${p.name} runtime code differs across providers at the same block`);
            } else {
              console.error(`[sp07-parity] P3 ${p.name} ${row.byteLengthPocket}B hash=${hashP} parity OK`);
            }
            if (presentP) codeByAddress.set(p.address.toLowerCase(), codeP);
          } catch (err) {
            p3Rows.push({ name: p.name, address: addr, unknown: msg(err) });
            markUnknown("P3", `${p.name}: ${msg(err)}`);
          }
        }
        if (!failed && !unknown) phaseStatus.P3 = "verified";
        record.p3CodeParity = {
          anchorBlock: anchor.toString(),
          rows: p3Rows,
          note: "the §1 byte-parity standard that wired 1301, mirrored for 130: keccak256 of runtime code equal across providers at the same block; code HASHES pinned, bytecode never pasted. v2.1: bytecode-absence normalized explicitly (viem may return undefined for absent code — presence is !!code && code !== \"0x\"). F01 caveat: parity establishes that both providers retrieve the SAME code — it does NOT establish implementation immutability for a proxy (P4 resolves the implementation identity separately)",
        };

        /* --------------------------- P4 proxy presence (facts, no gate, v2) */
        const p4Rows: Record<string, unknown>[] = [];
        for (const p of pinned) {
          const addr = getAddress(p.address);
          const code = codeByAddress.get(p.address.toLowerCase()) ?? "0x";
          const row: Record<string, unknown> = {
            name: p.name,
            address: addr,
            minimalProxyPattern: code.includes(EIP1167_PATTERN),
          };
          const slots: Record<string, string | null | string[]> = {};
          for (const [slotName, slot] of [
            ["implementation", SLOTS.implementation],
            ["beacon", SLOTS.beacon],
            ["admin", SLOTS.admin],
            ["zosImplementation", SLOTS.zosImplementation],
            ["zosAdmin", SLOTS.zosAdmin],
          ] as const) {
            try {
              const v = await primary.getStorageAt({ address: addr, slot, blockNumber: anchor });
              slots[slotName] = BigInt(v) === 0n ? null : toHex(BigInt(v) & ((1n << 160n) - 1n), { size: 20 });
            } catch (err) {
              slots[slotName] = [`unknown: ${msg(err)}`];
            }
          }
          row.slots = slots;

          // v2 (F01) classification: an unsuccessful detection is NOT evidence
          // of immutability — every non-proxy outcome names what was checked.
          const implEip = slots.implementation === null ? null : (slots.implementation as string | string[]);
          const implZos = slots.zosImplementation === null ? null : (slots.zosImplementation as string | string[]);
          const beacon = slots.beacon === null ? null : (slots.beacon as string | string[]);
          const implFound = [implEip, implZos].find((v) => typeof v === "string") as string | undefined;
          const adminPresent = [slots.admin, slots.zosAdmin].some((v) => typeof v === "string");
          let proxyStatus: string;
          if (implFound || (beacon && typeof beacon === "string")) {
            proxyStatus = "proxy";
          } else if (row.minimalProxyPattern === true) {
            proxyStatus = "minimal_proxy";
          } else if (adminPresent) {
            proxyStatus = "detection_inconclusive";
          } else {
            proxyStatus = "no_proxy_detected";
          }
          row.proxyStatus = proxyStatus;

          // v2 (F01): RESOLVE the implementation identity — address + code
          // hash at the anchor, both providers. A proxy can keep identical
          // runtime bytecode while its implementation changes; pinning the
          // implementation hash is what makes the proxy state citable.
          if (proxyStatus === "proxy" && implFound) {
            row.resolvedImplementation = implFound;
            try {
              const implAddr = getAddress(implFound);
              const codeIP = await primary.getCode({ address: implAddr, blockNumber: anchor });
              const codeIN = await reference.getCode({ address: implAddr, blockNumber: anchor });
              // v2.1 (round-two): same absence normalization as P3.
              const implPresentP = !!codeIP && codeIP !== "0x";
              const implPresentN = !!codeIN && codeIN !== "0x";
              const implParity = implPresentP && implPresentN && keccak256(codeIP) === keccak256(codeIN);
              row.implementationResolution = {
                byteLengthPocket: implPresentP ? (codeIP.length - 2) / 2 : 0,
                byteLengthNative: implPresentN ? (codeIN.length - 2) / 2 : 0,
                codeHashPocket: implPresentP ? keccak256(codeIP) : null,
                codeHashNative: implPresentN ? keccak256(codeIN) : null,
                parity: implParity,
              };
              row.implementationResolved = implPresentP && implPresentN;
              row.implCodeParity = implParity;
            } catch (err) {
              row.implementationResolved = false;
              row.implementationResolution = `unknown: ${msg(err)}`;
              row.implCodeParity = false;
            }
          } else {
            row.resolvedImplementation = null;
            row.implementationResolved = false;
          }
          p4Rows.push(row);
          console.error(
            `[sp07-parity] P4 ${p.name} status=${proxyStatus} impl=${row.resolvedImplementation ?? "none"} minimalProxy=${row.minimalProxyPattern}`,
          );
        }
        phaseStatus.P4 = "recorded"; // facts, never a gate
        record.p4ProxyPresence = {
          note:
            "FACT RECORDS ONLY — no gate. What the checks establish (F01 table): identical runtime bytecode across providers = providers agree on the code retrieved; empty EIP-1967 slots = no implementation detected via THOSE slots; no EIP-1167 pattern = not THAT minimal-proxy design. NONE of these establish implementation immutability. v2: BOTH conventions are inspected (USDC's FiatTokenProxy is ZeppelinOS-convention — the EIP-1967-only sweep was a false negative), the implementation address is RESOLVED and its code hash pinned, and an unsuccessful detection is recorded as detection_inconclusive — never as immutability. Sovereignty note: Skia's transaction authorization is sovereign; the asset's ISSUER (Circle) retains administrative authority over USDC's implementation and permissions — different properties, kept distinct in every claim. Monitoring follow-up: watch the resolved implementation address + issuer permission changes; an implementation change is a config re-verification trigger.",
          rows: p4Rows,
        };

        /* ------------------------- P5 on-chain identity (mock-spec, half 2) */
        const p5Rows: Record<string, unknown>[] = [];
        for (const t of Object.values(UNICHAIN_MAINNET_TOKENS)) {
          const addr = getAddress(t.address);
          try {
            const [sym, dec, nm] = await Promise.all([
              primary.readContract({ address: addr, abi: TOKEN_ABI, functionName: "symbol", blockNumber: anchor }),
              primary.readContract({ address: addr, abi: TOKEN_ABI, functionName: "decimals", blockNumber: anchor }),
              primary.readContract({ address: addr, abi: TOKEN_ABI, functionName: "name", blockNumber: anchor }),
            ]);
            const symOk = sym === t.symbol;
            const decOk = Number(dec) === t.decimals;
            p5Rows.push({
              symbol: t.symbol,
              address: addr,
              onChainSymbol: sym,
              onChainDecimals: Number(dec),
              onChainName: nm,
              symbolMatch: symOk,
              decimalsMatch: decOk,
              pass: symOk && decOk,
            });
            if (!symOk || !decOk) {
              markFail("P5", `${t.symbol}: on-chain identity (${sym}/${dec}) != pin (${t.symbol}/${t.decimals}) — the mock-spec filter refuses`);
            } else {
              console.error(`[sp07-parity] P5 ${t.symbol} identity OK (${sym}, ${dec} decimals, name "${nm}")`);
            }
          } catch (err) {
            p5Rows.push({ symbol: t.symbol, address: addr, unknown: msg(err) });
            markUnknown("P5", `${t.symbol}: ${msg(err)}`);
          }
        }
        if (!failed && !unknown) phaseStatus.P5 = "verified";
        record.p5OnChainIdentity = {
          note: "no assumed tickers — identity read FROM the contracts at the pinned anchor; the runtime half of the mock-spec filter (code parity across providers in P3 means identity holds on BOTH)",
          rows: p5Rows,
        };

        /* --------------------------------------------- P6 pools + liquidity */
        const usdc = getAddress(UNICHAIN_MAINNET_TOKENS.USDC.address);
        const weth = getAddress(UNICHAIN_MAINNET_TOKENS.WETH.address);
        const p6Rows: PoolRow[] = [];
        for (const feeUnits of UNICHAIN_MAINNET_FEE_TIERS) {
          const feeBps = feeUnits / 100;
          try {
            const pool = await primary.readContract({
              address: getAddress(UNICHAIN_MAINNET_FACTORY),
              abi: FACTORY_ABI,
              functionName: "getPool",
              args: [usdc, weth, feeUnits],
              blockNumber: anchor,
            });
            if (pool === "0x0000000000000000000000000000000000000000") {
              p6Rows.push({ feeTierBps: feeBps, pool: null, outcome: "no_pool" });
              console.error(`[sp07-parity] P6 ${feeBps}bps no_pool (factory answered 0x0)`);
              continue;
            }
            const [t0, t1, pf, liq] = await Promise.all([
              primary.readContract({ address: pool, abi: POOL_ABI, functionName: "token0", blockNumber: anchor }),
              primary.readContract({ address: pool, abi: POOL_ABI, functionName: "token1", blockNumber: anchor }),
              primary.readContract({ address: pool, abi: POOL_ABI, functionName: "fee", blockNumber: anchor }),
              primary.readContract({ address: pool, abi: POOL_ABI, functionName: "liquidity", blockNumber: anchor }),
            ]);
            const pairOk =
              (t0.toLowerCase() === usdc.toLowerCase() && t1.toLowerCase() === weth.toLowerCase()) ||
              (t0.toLowerCase() === weth.toLowerCase() && t1.toLowerCase() === usdc.toLowerCase());
            const feeOk = Number(pf) === feeUnits;
            const identityMatch = pairOk && feeOk;
            const outcome: PoolRow["outcome"] = liq === 0n ? "zero_liquidity" : "liquid";
            p6Rows.push({
              feeTierBps: feeBps,
              pool,
              outcome,
              token0: t0,
              token1: t1,
              onChainFeeUnits: Number(pf),
              liquidityRaw: liq.toString(),
              identityMatch,
            });
            if (!identityMatch) {
              markFail("P6", `${feeBps}bps pool ${pool} identity mismatch (token0=${t0} token1=${t1} fee=${pf}) — the Factory pin may be wrong`);
            } else {
              console.error(`[sp07-parity] P6 ${feeBps}bps ${outcome} pool=${pool} liquidity=${liq.toString()}`);
            }
          } catch (err) {
            p6Rows.push({ feeTierBps: feeBps, pool: null, outcome: "unreachable", detail: msg(err) });
            markUnknown("P6", `${feeBps}bps: ${msg(err)}`);
          }
        }
        if (!failed && !unknown) phaseStatus.P6 = "verified";
        record.p6PoolsAndLiquidity = {
          anchorBlock: anchor.toString(),
          rows: p6Rows,
          note: "the venue-liquidity PRESENCE precondition for the Poros lane on 130; a verified absence per tier is a RECORD, never a failure — UNKNOWN always is. F05 caveat: liquidity() > 0 is a presence fact, NOT executable depth for a trade size — per-size depth measurement is the pending executableDepth dimension",
        };

        /* ---------------------------------------------------- P7 quote parity */
        let best: PoolRow | null = null;
        for (const r of p6Rows) {
          if (r.outcome !== "liquid" || !r.liquidityRaw) continue;
          if (!best || !best.liquidityRaw || BigInt(r.liquidityRaw) > BigInt(best.liquidityRaw)) best = r;
        }
        if (!best) {
          record.p7QuoteParity = {
            outcome: "skipped_no_liquid_tier",
            note: "verified absence per tier recorded in P6 — the PINS stand, but the venue lane has no USDC/WETH inventory at this anchor",
          };
          console.error("[sp07-parity] P7 skipped: no liquid USDC/WETH tier at the anchor (verified absence, recorded)");
        } else {
          const tier = best.onChainFeeUnits!;
          const params = {
            tokenIn: usdc,
            tokenOut: weth,
            amountIn: BigInt(args.quoteAmountIn),
            fee: tier,
            sqrtPriceLimitX96: 0n,
          } as const;
          try {
            const outP = (await primary.readContract({
              address: getAddress(UNICHAIN_MAINNET_QUOTER_V2),
              abi: QUOTER_ABI,
              functionName: "quoteExactInputSingle",
              args: [params],
              blockNumber: anchor,
            })) as readonly [bigint, bigint, number, bigint];
            const outN = (await reference.readContract({
              address: getAddress(UNICHAIN_MAINNET_QUOTER_V2),
              abi: QUOTER_ABI,
              functionName: "quoteExactInputSingle",
              args: [params],
              blockNumber: anchor,
            })) as readonly [bigint, bigint, number, bigint];
            const parity = outP[0] === outN[0];
            record.p7QuoteParity = {
              outcome: parity ? "parity" : "mismatch",
              tier,
              amountInRaw: args.quoteAmountIn,
              amountOutPocket: outP[0].toString(),
              amountOutNative: outN[0].toString(),
              sqrtPriceX96AfterPocket: outP[1].toString(),
              sqrtPriceX96AfterNative: outN[1].toString(),
              anchorBlock: anchor.toString(),
              note: "the SAME quote call at the SAME pinned block on BOTH endpoints must answer the SAME amountOut (the S-1 spike standard). F05: this is quote FUNCTIONALITY at one size in one direction — not executable depth, not bidirectional market quality, not settlement",
            };
            if (!parity) {
              markFail("P7", `same-block quote differs across providers (${outP[0]} vs ${outN[0]}) — state inconsistency`);
            } else {
              phaseStatus.P7 = "verified";
              console.error(`[sp07-parity] P7 parity OK: ${outP[0].toString()} raw out on both providers at block ${anchor}`);
            }

            /* ---------------------------------- P7b reverse quote (v2) */
            const reverseParams = {
              tokenIn: weth,
              tokenOut: usdc,
              amountIn: 1_000_000_000_000_000n, // 0.001 WETH (18dp) — record-only probe size
              fee: tier,
              sqrtPriceLimitX96: 0n,
            } as const;
            try {
              const revP = (await primary.readContract({
                address: getAddress(UNICHAIN_MAINNET_QUOTER_V2),
                abi: QUOTER_ABI,
                functionName: "quoteExactInputSingle",
                args: [reverseParams],
                blockNumber: anchor,
              })) as readonly [bigint, bigint, number, bigint];
              const revN = (await reference.readContract({
                address: getAddress(UNICHAIN_MAINNET_QUOTER_V2),
                abi: QUOTER_ABI,
                functionName: "quoteExactInputSingle",
                args: [reverseParams],
                blockNumber: anchor,
              })) as readonly [bigint, bigint, number, bigint];
              const revParity = revP[0] === revN[0];
              record.p7bReverseQuoteParity = {
                outcome: revParity ? "parity" : "mismatch",
                tier,
                amountInRaw: reverseParams.amountIn.toString(),
                amountOutPocket: revP[0].toString(),
                amountOutNative: revN[0].toString(),
                anchorBlock: anchor.toString(),
                note: "F05 record-only: the forward quote's existence does not establish bidirectional market quality; a reverse-quote MISMATCH across providers is still a HARD FAIL (state inconsistency is state inconsistency), an unreachable reverse tier is UNKNOWN",
              };
              if (!revParity) {
                markFail("P7b", `reverse quote differs across providers (${revP[0]} vs ${revN[0]}) at the same pinned block — state inconsistency`);
              } else {
                phaseStatus.P7b = "verified";
                console.error(`[sp07-parity] P7b reverse parity OK: ${revP[0].toString()} raw out on both providers (WETH → USDC)`);
              }
            } catch (err) {
              record.p7bReverseQuoteParity = { outcome: "unreachable", tier, amountInRaw: reverseParams.amountIn.toString(), detail: msg(err) };
              markUnknown("P7b", msg(err));
            }
          } catch (err) {
            record.p7QuoteParity = { outcome: "unreachable", tier, amountInRaw: args.quoteAmountIn, detail: msg(err) };
            markUnknown("P7", msg(err));
          }
        }
      }
    }

    /* --------------------------------------------- P8 cadence sample (inputs) */
    if (!args.skipCadence) {
      const samples: HeadSample[] = [];
      let backwardHead = false;
      let stagnationMax = 0;
      let sameRun = 0;
      let prev: bigint | null = null;
      const latencies: number[] = [];
      for (let i = 0; i < args.samples; i++) {
        try {
          const t0 = Date.now();
          const head = await primary.getBlockNumber({ cacheTime: 0 });
          const latencyMs = Date.now() - t0;
          latencies.push(latencyMs);
          samples.push({ at: new Date().toISOString(), head: head.toString(), latencyMs });
          if (prev !== null && head < prev) {
            backwardHead = true;
            console.error(`[sp07-parity] P8 ANOMALY: head went backward ${prev} -> ${head}`);
            sameRun = 0;
          } else if (prev !== null && head === prev) {
            sameRun += 1;
            if (sameRun > stagnationMax) stagnationMax = sameRun;
          } else {
            sameRun = 0;
          }
          prev = head;
        } catch (err) {
          markUnknown("P8", `head read failed: ${msg(err)} — cadence NOT measurable, never guessed`);
          break;
        }
        if (i + 1 < args.samples) await sleep(args.intervalMs);
      }
      let cadence: Record<string, unknown> | null = null;
      if (samples.length >= 2) {
        const first = samples[0];
        const last = samples[samples.length - 1];
        const windowSec = (new Date(last.at).getTime() - new Date(first.at).getTime()) / 1000;
        const blocks = BigInt(last.head) - BigInt(first.head);
        const blocksPerMinute = windowSec > 0 ? (Number(blocks) / windowSec) * 60 : null;
        const pct = (p: number): number | null => {
          if (latencies.length === 0) return null;
          const sorted = [...latencies].sort((a, b) => a - b);
          const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
          return sorted[idx];
        };
        cadence = {
          samples: samples.length,
          windowSeconds: Math.round(windowSec),
          firstHead: first.head,
          lastHead: last.head,
          blocksObserved: blocks.toString(),
          blocksPerMinuteEstimate: blocksPerMinute === null ? null : Math.round(blocksPerMinute * 1000) / 1000,
          meanSecondsPerBlock: blocks > 0n && windowSec > 0 ? Math.round((windowSec / Number(blocks)) * 1000) / 1000 : null,
          backwardHeadObserved: backwardHead,
          latencyMsP50: pct(50),
          latencyMsP95: pct(95),
          latencyMsP99: pct(99),
          maxConsecutiveSameHead: stagnationMax,
          estimatedMaxStagnationSeconds: Math.round((stagnationMax * args.intervalMs) / 1000),
        };
      }
      // v2 (F02/F05): settled-head snapshot on BOTH providers — Flashblocks
      // make "latest" a ~200ms preconfirmation; safe/finalized are the settled
      // heads an anchor policy must target. Record-only; the re-pin decides.
      const blockTags: Record<string, unknown> = {};
      for (const [role, client] of [
        ["primaryRead", primary],
        ["verificationReference", reference],
      ] as const) {
        const tags: Record<string, unknown> = {};
        for (const tag of ["latest", "safe", "finalized"] as const) {
          try {
            const b = await client.getBlock({ blockTag: tag });
            tags[tag] = { number: b.number === null ? null : b.number.toString(), hash: b.hash, timestamp: b.timestamp.toString() };
          } catch (err) {
            tags[tag] = `unknown: ${msg(err)}`;
          }
        }
        blockTags[role] = tags;
      }
      if (!unknown) phaseStatus.P8 = "recorded"; // inputs only, never a gate
      record.p8CadenceSample = {
        role: "INPUTS ONLY for the anchor-policy re-pin (lagBlocks/lagSeconds) — this tool pins nothing (the C4 discipline); the pin lands as its own reviewed commit",
        note: "v2 (F02): cache-free reads (cacheTime: 0 on the client AND every head read) — v1's repeated heights + jumps pattern was partially the client cache, not pure chain behavior. Flashblocks caveat: ~200ms preconfirmations mean 'latest' can be a preconfirmed flashblock — authorization anchors target SETTLED heads; the re-pin must state the settled-head posture explicitly",
        samples,
        cadence,
        settledHeadSnapshot: {
          providers: blockTags,
          note: "latest vs safe vs finalized per provider (F02/F05): the latest−finalized gap is the preconfirmation-to-settlement distance; record-only here, the anchor policy re-pin consumes it",
        },
      };
    }

    /* ------------------------------------------- P9 anchor integrity (v2, GATE) */
    if (anchorPinned && pinnedAnchorHash) {
      const anchor = BigInt(record.anchorBlock as string);
      try {
        const endP = await primary.getBlock({ blockNumber: anchor });
        const endN = await reference.getBlock({ blockNumber: anchor });
        const stable = endP.hash.toLowerCase() === pinnedAnchorHash && endN.hash.toLowerCase() === pinnedAnchorHash;
        record.p9AnchorIntegrity = {
          anchorBlock: anchor.toString(),
          pinnedHash: pinnedAnchorHash,
          endHashPocket: endP.hash,
          endHashNative: endN.hash,
          stable,
          note: "F03: the anchor hash pinned at run start is re-read from BOTH providers after the whole sweep — a moved hash means a reorg or provider inconsistency happened DURING verification and every mid-run pinned read is suspect",
        };
        if (!stable) {
          markFail("P9", `anchor block ${anchor} hash MOVED between run start and end — reorg or provider inconsistency during verification; all mid-run pinned reads are suspect`);
        } else {
          phaseStatus.P9 = "verified";
          console.error(`[sp07-parity] P9 anchor integrity OK: hash at ${anchor} unchanged on both providers across the whole run`);
        }
      } catch (err) {
        markUnknown("P9", `anchor re-read failed: ${msg(err)} — end-of-run integrity not established`);
      }
    }

    /* ---------------------------- P10 universal proxy presence (v2, record) */
    try {
      const proxyAddr = getAddress(UNIVERSAL_PROXY_ADDRESS);
      const codeP = await primary.getCode({ address: proxyAddr });
      const codeN = await reference.getCode({ address: proxyAddr });
      // v2.1 (round-two, ChatGPT P10 finding): viem can return undefined for
      // absent bytecode depending on the action and version (documented
      // upstream behavior; pinned viem ^2.57.7) — normalize the absence case
      // explicitly instead of assuming the "0x" sentinel.
      const presentP = !!codeP && codeP !== "0x";
      const presentN = !!codeN && codeN !== "0x";
      const hashParity = presentP && presentN && keccak256(codeP) === keccak256(codeN);
      record.p10UniversalProxyPresence = {
        address: proxyAddr,
        presentOnPrimary: presentP,
        presentOnReference: presentN,
        codeHashPocket: presentP ? keccak256(codeP) : null,
        codeHashNative: presentN ? keccak256(codeN) : null,
        codeHashParity: hashParity === true,
        note: "Qwen probe item, record-only: PRESENT → the deploy script byte-verifies the runtime against the canonical one and reuses it; ABSENT → the deploy script funds the one-time signer and broadcasts the canonical pre-signed tx — CONFIRM the path before broadcast either way. The deploy script aborts if live code does not byte-match the canonical runtime (squatter/anomaly guard), so this record is situational awareness, not the gate",
      };
      phaseStatus.P10 = "recorded";
      if (presentP && presentN) {
        console.error(`[sp07-parity] P10 universal proxy PRESENT on both endpoints (hash parity ${hashParity ? "OK" : "MISMATCH — investigate"}) — deploy script will byte-verify and reuse`);
      } else {
        console.error(`[sp07-parity] P10 universal proxy ABSENT on 130 (primary=${presentP}, reference=${presentN}) — broadcast path: deploy script funds the one-time signer and broadcasts the canonical pre-signed tx; CONFIRM before broadcast`);
      }
    } catch (err) {
      markUnknown("P10", `universal proxy read failed: ${msg(err)}`);
    }
  }

  /* ------------------------------------------------------- output + verdict */
  const dim = (phase: string): string => phaseStatus[phase] ?? "skipped";
  const usdcRow = (record.p4ProxyPresence as { rows?: Record<string, unknown>[] } | undefined)?.rows?.find(
    (r) => r.name === "TOKEN_USDC",
  ) as { proxyStatus?: string; implementationResolved?: boolean; implCodeParity?: boolean } | undefined;
  const proxyDimension = !usdcRow
    ? "skipped"
    : usdcRow.proxyStatus === "proxy" && usdcRow.implementationResolved === true && usdcRow.implCodeParity === true
      ? "verified — implementation address resolved + code hash pinned at the anchor (issuer-side administrative authority remains Circle's — a separate property)"
      : usdcRow.proxyStatus === "no_proxy_detected"
        ? "no_proxy_detected (expected posture for WETH9; for USDC this is the v1 false-negative trap — see F01)"
        : "unknown — proxy detection inconclusive or implementation unresolvable; recorded as UNKNOWN, never interpreted as immutability (F01)";

  const verdictDimensions: Record<string, string> = {
    configIntegrity: dim("GUARD"),
    chainIdentity: dim("P1"),
    providerConsistencyBlockHash: dim("P2"),
    providerFreshness: dim("P2b"),
    runtimeCodeParity: dim("P3"),
    proxyImplementationIdentity: proxyDimension,
    tokenMetadata: dim("P5"),
    venueLiquidityPresence: dim("P6"),
    quoteFunctionality: dim("P7"),
    bidirectionalQuoteParity: dim("P7b"),
    anchorIntegrityAcrossRun: dim("P9"),
    universalProxyPresence: dim("P10"),
    executableDepth: "pending — P6 liquidity() is a presence record, NOT executable depth for a trade size; per-size depth measurement is a separate pre-activation item (F05)",
    settlement: "pending_separate — the settled-head posture lands with the reviewed cadence re-pin commit; Flashblocks preconfirmation is not settlement (F05/F02)",
    evidenceFailClosed: "enforced — the verdict below is persisted INSIDE this record; an evidence-write failure fails the run (F06)",
  };

  let verdict = failed ? "FAILED" : unknown ? "UNKNOWN" : "VERIFIED";
  record.verifierVersion = 3;
  record.verdictDimensions = verdictDimensions;
  record.verdict = verdict; // F06: persisted INSIDE the evidence, not only stdout

  // v2.1 (round-two): explicit verification TIERS — a probe run can only ever
  // claim the lower two. Downstream consumers must REFUSE unresolved required
  // dimensions (the deploy script's gate (e) requires venueIdentityVerified
  // before any broadcast) instead of inheriting an over-broad VERIFIED.
  // "no_proxy_detected" counts as a RESOLVED identity (it is a measurement —
  // USDC at the pinned 130 address measured self-standing); "unknown — ..."
  // and "skipped" do not.
  const venueIdentityResolved =
    verdictDimensions.proxyImplementationIdentity.startsWith("verified") ||
    verdictDimensions.proxyImplementationIdentity.startsWith("no_proxy_detected");
  record.verificationTiers = {
    observationComplete: verdict === "VERIFIED",
    venueIdentityVerified: verdict === "VERIFIED" && venueIdentityResolved,
    deploymentReady: false,
    executionReady: false,
    note: "tiers are CLAIMED BY NOTHING — they are read by consumers: gate (e) in scripts/deploy-contracts.ts refuses a broadcast unless venueIdentityVerified; DEPLOYMENT_READY is claimable only by a deploy run whose preflight + post-deploy gates passed; EXECUTION_READY only by the Gate-B enablement decision. A probe cannot grant the upper tiers; unresolved required dimensions must refuse downstream, never inherit VERIFIED",
  };

  const outDir = new URL("../tool-results/sp07-mainnet-parity/", import.meta.url).pathname;
  let evidenceFile: string | null = null;
  let sha256: string | null = null;
  let evidenceWritten = false;
  try {
    mkdirSync(outDir, { recursive: true });
    const fileName = `parity-${Date.now()}.json`;
    const body = JSON.stringify(record, bigintReplacer, 2) + "\n";
    writeFileSync(`${outDir}${fileName}`, body);
    sha256 = createHash("sha256").update(body).digest("hex");
    writeFileSync(`${outDir}SHA256SUMS`, `${sha256}  ${fileName}\n`, { flag: "a" });
    evidenceFile = `${outDir}${fileName}`;
    evidenceWritten = true;
  } catch (err) {
    // F06 fail-closed: a verification WITHOUT its required evidence record is
    // a verification failure, not a log line. The verdict is downgraded and
    // the run exits 1.
    failed = true;
    verdict = "FAILED";
    record.verdict = verdict;
    console.error(`[sp07-parity] EVIDENCE WRITE FAILED — fail-closed (F06): ${msg(err)}`);
  }

  console.log(
    JSON.stringify(
      {
        tool: "sp07-mainnet-parity",
        verifierVersion: 3,
        capturedAt: startedAt,
        verdict,
        verificationTiers: record.verificationTiers,
        evidenceWritten,
        chain: UNICHAIN_MAINNET_CHAIN_ID_NUMERIC,
        anchorBlock: record.anchorBlock ?? null,
        anchorBlockHash: record.anchorBlockHash ?? null,
        manifestDigest,
        repositoryCommit,
        evidenceFile,
        sha256,
        note: "READ-ONLY SP-07 verification — no keys, no broadcast; FAILED/UNKNOWN still writes evidence (the failure IS the record); the verdict + verificationTiers live inside the evidence too (F06 + v2.1)",
      },
      bigintReplacer,
      2,
    ),
  );
  console.error(
    `[sp07-parity] verdict=${verdict} venueIdentityVerified=${verdict === "VERIFIED" && venueIdentityResolved}${evidenceFile ? ` evidence=${evidenceFile}` : " (evidence write FAILED — run is FAILED, F06)"}`,
  );
  if (failed || unknown || !evidenceWritten) process.exit(1);
}

void main();
