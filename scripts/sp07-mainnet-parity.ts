#!/usr/bin/env bun
/**
 * sp07-mainnet-parity.ts — SP-07: chain-130 (Unichain mainnet) config
 * verification, made runnable (docs/ops/unichain-mainnet-config.md).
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
 *      inconsistent observations poison every later read.
 *   P3 runtime code parity — eth_getCode at the pinned anchor on BOTH
 *      endpoints per pinned address: non-empty on both, keccak256 of runtime
 *      code equal across providers (the §1 byte-parity standard that wired
 *      1301, mirrored for 130; code HASHES pinned — nobody pastes bytecode).
 *   P4 proxy presence — FACT RECORDS ONLY, no gate: EIP-1967
 *      implementation / beacon / admin slot reads + the EIP-1167
 *      minimal-proxy bytecode pattern. (USDC is expected to be a proxy;
 *      WETH9 is not — record what IS, gate on nothing here.)
 *   P5 on-chain identity — symbol()/decimals()/name() read FROM the
 *      contracts at the pinned anchor: symbol and decimals must match the
 *      pins exactly (no assumed tickers — the phase0 rule; the runtime half
 *      of the mock-spec filter: a fixture cannot fake Circle's mainnet
 *      address + identity).
 *   P6 pools + liquidity — Factory.getPool(USDC, WETH) across the four
 *      tiers at the pinned anchor; per-tier pool identity (token0/token1/fee)
 *      + liquidity() — the venue-liquidity precondition for the Poros lane
 *      on 130. A verified absence per tier is a RECORD, never a failure;
 *      UNKNOWN always is one.
 *   P7 quote parity — QuoterV2.quoteExactInputSingle (USDC → WETH, the
 *      deepest liquid tier) executed at the SAME pinned block against BOTH
 *      endpoints: amountOut must match EXACTLY (cross-provider state parity
 *      at one block — the S-1 spike standard).
 *   P8 cadence sample — head sampling on the primary read endpoint →
 *      blocks/min estimate + backward-head check. INPUTS ONLY for the
 *      anchor-policy re-pin (the C4 discipline: this tool pins nothing — the
 *      pin lands as its own reviewed commit).
 *
 * Exit codes:
 *   0 — VERIFIED (all checks passed; verified absences are records).
 *   1 — FAILED or UNKNOWN: evidence is STILL WRITTEN — the failure IS the
 *       record, never a silent absence (the morpho-refresher discipline).
 *   2 — usage/config error.
 *
 * Usage:
 *   bun scripts/sp07-mainnet-parity.ts [--samples 20] [--interval-ms 1000]
 *       [--quote-amount-in 1000000] [--skip-cadence]
 *
 * Evidence: tool-results/sp07-mainnet-parity/parity-<epoch>.json + SHA256SUMS.
 */
import { mkdirSync, writeFileSync } from "node:fs";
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
                    [--quote-amount-in 1000000] [--skip-cadence]
  --samples          P8 head-sample count on the primary read endpoint (default 20, max 200)
  --interval-ms      P8 sampling interval in ms (default 1000, min 50)
  --quote-amount-in  P7 quoteExactInputSingle amountIn, USDC base units (default 1000000 = 1 USDC)
  --skip-cadence     skip P8 (re-runs focusing on the parity phases)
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
  skipCadence: boolean;
}

function parseArgs(argv: string[]): Args | null {
  const args: Args = {
    samples: 20,
    intervalMs: 1000,
    quoteAmountIn: "1000000",
    skipCadence: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = i + 1 < argv.length ? argv[i + 1] : undefined;
    if (a === "--skip-cadence") {
      args.skipCadence = true;
      continue;
    }
    if (a === "--samples" || a === "--interval-ms") {
      if (next === undefined || !/^\d+$/.test(next) || Number(next) <= 0) return null;
      if (a === "--samples") args.samples = Number(next);
      else args.intervalMs = Number(next);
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
  if (args.samples > 200 || args.intervalMs < 50) return null;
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
  return createPublicClient({ chain, transport: http(url, { timeout: 20_000 }) });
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
const SLOTS = {
  implementation: eip1967Slot("eip1967.proxy.implementation"),
  beacon: eip1967Slot("eip1967.proxy.beacon"),
  admin: eip1967Slot("eip1967.proxy.admin"),
} as const;
const EIP1167_PATTERN = "363d3d373d3d3d363d73"; // minimal-proxy bytecode marker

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
}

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

  let failed = false;
  let unknown = false;
  const markFail = (phase: string, why: string): void => {
    failed = true;
    console.error(`[sp07-parity] ${phase} FAIL: ${why}`);
  };
  const markUnknown = (phase: string, why: string): void => {
    unknown = true;
    console.error(`[sp07-parity] ${phase} UNKNOWN: ${why}`);
  };

  /* ------------------------------- static config guard (mock-spec, half 1) */
  try {
    assertMainnetVenueSpec();
    console.error("[sp07-parity] config guard: assertMainnetVenueSpec PASS (closed docs-pinned set, no fixture class)");
  } catch (err) {
    failed = true;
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
  record.p1ChainIdentity = { endpoints: p1Endpoints, gate: p1Pass };

  if (p1Pass) {
    /* ------------------------------------- P2 head consistency (HASH test) */
    const p2Samples: Record<string, unknown>[] = [];
    let p2Pass = true;
    let minHead: bigint | null = null;
    for (let i = 0; i < 2; i++) {
      try {
        const headP = await primary.getBlockNumber();
        const headN = await reference.getBlockNumber();
        const h = headP < headN ? headP : headN;
        const blockP = await primary.getBlock({ blockNumber: h });
        const blockN = await reference.getBlock({ blockNumber: h });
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
        });
        if (!match) {
          markFail("P2", `BLOCK HASH at height ${h} differs across providers — inconsistent observations, gate refuses`);
          p2Pass = false;
        } else {
          console.error(
            `[sp07-parity] P2 sample ${i + 1}: heads ${headP}/${headN} (Δ${Number(headP - headN)}), hash at ${h} MATCH`,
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
      note: "block-number deltas across sequential manual reads prove nothing (the chain advances between reads); the BLOCK HASH at the common height is the decisive test — trust a hash you can verify, never a provider's word",
    };

    if (p2Pass && minHead !== null) {
      // The pinned anchor sits behind BOTH heads so every provider can answer
      // at the SAME block — the whole contract-read sweep below is pinned to it.
      const anchor = minHead > 2n ? minHead - 2n : minHead;
      record.anchorBlock = anchor.toString();
      console.error(`[sp07-parity] anchor block ${anchor} (min(head) − 2 — readable on BOTH providers)`);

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
          const hashP = keccak256(codeP);
          const hashN = keccak256(codeN);
          const empty = codeP === "0x" || codeN === "0x";
          const row = {
            name: p.name,
            address: addr,
            byteLengthPocket: (codeP.length - 2) / 2,
            byteLengthNative: (codeN.length - 2) / 2,
            codeHashPocket: hashP,
            codeHashNative: hashN,
            codeParity: hashP === hashN,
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
          codeByAddress.set(p.address.toLowerCase(), codeP);
        } catch (err) {
          p3Rows.push({ name: p.name, address: addr, unknown: msg(err) });
          markUnknown("P3", `${p.name}: ${msg(err)}`);
        }
      }
      record.p3CodeParity = {
        anchorBlock: anchor.toString(),
        rows: p3Rows,
        note: "the §1 byte-parity standard that wired 1301, mirrored for 130: keccak256 of runtime code equal across providers at the same block; code HASHES pinned, bytecode never pasted",
      };

      /* --------------------------------- P4 proxy presence (facts, no gate) */
      const p4Rows: Record<string, unknown>[] = [];
      for (const p of pinned) {
        const addr = getAddress(p.address);
        const code = codeByAddress.get(p.address.toLowerCase()) ?? "0x";
        const row: Record<string, unknown> = {
          name: p.name,
          address: addr,
          minimalProxyPattern: code.includes(EIP1167_PATTERN),
        };
        for (const [slotName, slot] of [
          ["implementation", SLOTS.implementation],
          ["beacon", SLOTS.beacon],
          ["admin", SLOTS.admin],
        ] as const) {
          try {
            const v = await primary.getStorageAt({ address: addr, slot, blockNumber: anchor });
            row[slotName] = BigInt(v) === 0n ? null : toHex(BigInt(v) & ((1n << 160n) - 1n), { size: 20 });
          } catch (err) {
            row[slotName] = `unknown: ${msg(err)}`;
          }
        }
        p4Rows.push(row);
        console.error(
          `[sp07-parity] P4 ${p.name} impl=${row.implementation ?? "none"} beacon=${row.beacon ?? "none"} minimalProxy=${row.minimalProxyPattern}`,
        );
      }
      record.p4ProxyPresence = {
        note: "FACT RECORDS ONLY — no gate: USDC is expected to be a (FiatToken) proxy; WETH9 is not; record what IS, gate on nothing here",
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
      record.p6PoolsAndLiquidity = {
        anchorBlock: anchor.toString(),
        rows: p6Rows,
        note: "the venue-liquidity precondition for the Poros lane on 130; a verified absence per tier is a RECORD, never a failure — UNKNOWN always is",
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
            note: "the SAME quote call at the SAME pinned block on BOTH endpoints must answer the SAME amountOut (the S-1 spike standard)",
          };
          if (!parity) {
            markFail("P7", `same-block quote differs across providers (${outP[0]} vs ${outN[0]}) — state inconsistency`);
          } else {
            console.error(`[sp07-parity] P7 parity OK: ${outP[0].toString()} raw out on both providers at block ${anchor}`);
          }
        } catch (err) {
          record.p7QuoteParity = { outcome: "unreachable", tier, amountInRaw: args.quoteAmountIn, detail: msg(err) };
          markUnknown("P7", msg(err));
        }
      }
    }

    /* --------------------------------------------- P8 cadence sample (inputs) */
    if (!args.skipCadence && p1Pass) {
      const samples: HeadSample[] = [];
      let backwardHead = false;
      let prev: bigint | null = null;
      for (let i = 0; i < args.samples; i++) {
        try {
          const head = await primary.getBlockNumber();
          samples.push({ at: new Date().toISOString(), head: head.toString() });
          if (prev !== null && head < prev) {
            backwardHead = true;
            console.error(`[sp07-parity] P8 ANOMALY: head went backward ${prev} -> ${head}`);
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
        cadence = {
          samples: samples.length,
          windowSeconds: Math.round(windowSec),
          firstHead: first.head,
          lastHead: last.head,
          blocksObserved: blocks.toString(),
          blocksPerMinuteEstimate: blocksPerMinute === null ? null : Math.round(blocksPerMinute * 1000) / 1000,
          meanSecondsPerBlock: blocks > 0n && windowSec > 0 ? Math.round((windowSec / Number(blocks)) * 1000) / 1000 : null,
          backwardHeadObserved: backwardHead,
        };
      }
      record.p8CadenceSample = {
        role: "INPUTS ONLY for the anchor-policy re-pin (lagBlocks/lagSeconds) — this tool pins nothing (the C4 discipline); the pin lands as its own reviewed commit",
        note: "Flashblocks caveat: ~200ms preconfirmations mean 'latest' can be a preconfirmed flashblock — authorization anchors target SETTLED heads; the re-pin must state the settled-head posture explicitly",
        samples,
        cadence,
      };
    }
  }

  /* ------------------------------------------------------- output + verdict */
  const verdict = failed ? "FAILED" : unknown ? "UNKNOWN" : "VERIFIED";
  const outDir = new URL("../tool-results/sp07-mainnet-parity/", import.meta.url).pathname;
  let evidenceFile: string | null = null;
  let sha256: string | null = null;
  try {
    mkdirSync(outDir, { recursive: true });
    const fileName = `parity-${Date.now()}.json`;
    const body = JSON.stringify(record, bigintReplacer, 2) + "\n";
    writeFileSync(`${outDir}${fileName}`, body);
    sha256 = createHash("sha256").update(body).digest("hex");
    writeFileSync(`${outDir}SHA256SUMS`, `${sha256}  ${fileName}\n`, { flag: "a" });
    evidenceFile = `${outDir}${fileName}`;
  } catch (err) {
    console.error(`[sp07-parity] evidence write failed (the run itself still reported): ${msg(err)}`);
  }

  console.log(
    JSON.stringify(
      {
        tool: "sp07-mainnet-parity",
        capturedAt: startedAt,
        verdict,
        chain: UNICHAIN_MAINNET_CHAIN_ID_NUMERIC,
        anchorBlock: record.anchorBlock ?? null,
        evidenceFile,
        sha256,
        note: "READ-ONLY SP-07 verification — no keys, no broadcast; FAILED/UNKNOWN still writes evidence (the failure IS the record)",
      },
      bigintReplacer,
      2,
    ),
  );
  console.error(
    `[sp07-parity] verdict=${verdict}${evidenceFile ? ` evidence=${evidenceFile}` : " (evidence write FAILED)"}`,
  );
  if (failed || unknown) process.exit(1);
}

void main();
