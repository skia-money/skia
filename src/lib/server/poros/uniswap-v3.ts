/**
 * poros/uniswap-v3.ts — Poros adapter #1: direct Uniswap v3 quoting (S-1 spike
 * proven live on Unichain Sepolia, 2026-12-03).
 *
 * How a quote is produced (read-only, eth_call only):
 *   0. client.getBlockNumber() — the ANCHOR: every later read is PINNED to
 *      (latest - 2) at quote start, so re-running the probes at that block
 *      must reproduce the evidence (reproducible fallback decision,
 *      2026-12-04). The 2-block lag keeps the anchor readable on load-balanced
 *      RPCs (no header-not-found race) while staying fresh for the 90s TTL;
 *   1. factory.getPool(tokenIn, tokenOut, fee) across the configured tiers;
 *   2. skip pools with zero liquidity;
 *   3. QuoterV2.quoteExactInputSingle per surviving pool — the venue's OWN
 *      exact quote, price impact included;
 *   4. best amountOut wins; the response names the pool + fee tier.
 *
 * Honest failure semantics (2026-12-04, SetPay/Uniswap feedback round) —
 * three outcomes, never two:
 *   - AdapterRoute: every returned number is a live venue read at the anchor
 *     block, and `probes[]` carries the per-tier evidence. When a transport
 *     fault left any tier UNKNOWN but a route was still found, the route is
 *     returned with `degraded: true` — the comparison is honest-but-partial,
 *     never silently incomplete.
 *   - null: VERIFIED no route — every probed tier answered on-chain
 *     (no_pool / zero_liquidity / verified revert / amountOut 0).
 *   - UpstreamUnreachableError: the venue upstream (RPC) failed and the
 *     result is UNKNOWN. A transport timeout NEVER launders into a verified
 *     negative, and an unreachable tier is NEVER silently dropped from the
 *     best-pool comparison (the exact defect the upstream reviewers flagged,
 *     fixed at the source).
 *
 * Every address below is pinned to a documented source (the Uniswap docs
 * repository); nothing is invented. Contract "fee" units are hundredths of a
 * bip (500 = 0.05% = 5 bps); the adapter reports TRUE bps.
 */
import { createPublicClient, defineChain, http, parseAbi, type Chain, type PublicClient } from "viem";
import {
  type AdapterChainConfig,
  type AdapterRoute,
  type AdapterRouteProbe,
  type AdapterToken,
  type RouteAdapter,
  UpstreamUnreachableError,
} from "@/lib/server/poros/route-adapter";
import type { ChainId } from "@/lib/wallet-types";
import {
  UNICHAIN_MAINNET_ANCHOR_POLICY,
  UNICHAIN_MAINNET_CHAIN_ID_NUMERIC,
  UNICHAIN_MAINNET_FACTORY,
  UNICHAIN_MAINNET_FEE_TIERS,
  UNICHAIN_MAINNET_QUOTER_V2,
  UNICHAIN_MAINNET_RPC,
  UNICHAIN_MAINNET_SOURCES,
  UNICHAIN_MAINNET_SWAP_ROUTER_02,
  UNICHAIN_MAINNET_TOKENS,
  assertListingCrossCheck,
  assertMainnetVenueSpec,
} from "@/lib/server/poros/uniswap-v3-mainnet";
import capitalRegistrySnapshot from "@/lib/server/morpho-collateral-snapshot.json";

const FACTORY_ABI = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const POOL_ABI = parseAbi(["function liquidity() view returns (uint128)"]);
const QUOTER_ABI = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

/** Uniswap v3 contract fee units (hundredths of a bip) → true bps. */
function feeUnitToBps(feeUnits: number): number {
  return feeUnits / 100;
}

/**
 * Verified on-chain revert? Walks the viem error cause chain for the revert
 * markers (ContractFunctionRevertedError / ExecutionRevertedError). EVERYTHING
 * else — timeouts, HTTP 5xx, connection faults, decode errors — is UNKNOWN:
 * unknown must never read as a verified negative (the SetPay transport-vs-
 * liquidity rule).
 */
function isVerifiedRevert(err: unknown): boolean {
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 8; depth++) {
    const e = cur as { name?: string; cause?: unknown };
    if (
      e.name === "ContractFunctionRevertedError" ||
      e.name === "ExecutionRevertedError" ||
      e.name === "RevertedError"
    ) {
      return true;
    }
    cur = e.cause;
  }
  return false;
}

/** Short single-line reason for probe evidence (error name + message, capped). */
function summarizeError(err: unknown): string {
  const e = err as { name?: string; shortMessage?: string; message?: string };
  const text = (e?.shortMessage ?? e?.message ?? String(err)).replace(/\s+/g, " ").trim();
  return `${e?.name ?? "Error"}: ${text.length > 180 ? `${text.slice(0, 177)}...` : text}`;
}

/**
 * One same-origin retry for transport-class failures (SetPay rule: retry
 * before declaring the result unknown). A verified on-chain revert is final —
 * retrying cannot change it.
 */
async function readWithRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isVerifiedRevert(err)) throw err;
    return await fn();
  }
}

interface UniswapChainConfig extends AdapterChainConfig {
  /** Uniswap v3 contract fee units (100 | 500 | 3000 | 10000). */
  feeTiers: number[];
  factory: string;
  quoterV2: string;
  /** The public SwapRouter02 this chain's routes execute through (F-304
   *  execution lane; the quote lane never touches it — adapters stay
   *  READ-ONLY). Address is docs-pinned, never invented. */
  swapRouter02: string;
}

const UNICHAIN_SEPOLIA: UniswapChainConfig = {
  chainId: "unichain",
  venueChainIdNumeric: 1301,
  rpcUrl: "https://sepolia.unichain.org",
  explorerUrl: "https://sepolia.uniscan.xyz",
  nativeSymbol: "ETH",
  feeTiers: [100, 500, 3000, 10000],
  tokens: {
    USDC: {
      symbol: "USDC",
      address: "0x31d0220469e10c4E71834a79b1f276d740d3768F",
      decimals: 6,
      source:
        "Circle USDC on Unichain Sepolia — Uniswap docs repo, content/unichain/technical-information/contract-addresses.mdx (and content/unichain/guides/transfer-usdc.mdx)",
    },
    WETH: {
      symbol: "WETH",
      address: "0x4200000000000000000000000000000000000006",
      decimals: 18,
      source:
        "Wrapped native on Unichain Sepolia — Uniswap docs repo, content/protocols/v3/deployments/v3-unichain-deployments.mdx",
    },
  },
  factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
  quoterV2: "0x6Dd37329A1A225a6Fca658265D460423DCafBF89",
  // F-304 execution lane (poros-f304-scoping.md §1): the venue swap targets the
  // EXISTING public SwapRouter02 — zero new on-chain surface.
  swapRouter02: "0xd1AAE39293221B77B0C71fBD6dCb7Ea29Bb5B166",
  // AC-F304-a anchor-freshness policy, PINNED by the measured desk-run cadence
  // (runbook §5 Phase C, 2026-12-13, verdict RECORDED — zero UNKNOWN rows;
  // evidence tool-results/poros-desk-run-2026-12-13/cadence-1797131448588.json,
  // desk scratch, house convention): venue head 59.991 blocks/min over 40
  // samples / 593 s (mean 1.000 s/block, no backward head, no unreadable head);
  // advisory anchorLag min/median/max 2/7/9 blocks across 10/10 poros quotes,
  // 0 degraded, 0 advisory-absent. lagBlocks = maxObserved 9 + blocks produced
  // during the 90 s quote TTL at the measured cadence (ceil(59.991/60 × 90) =
  // 90) + stated margin 1 = 99 (runbook §5.4): a quote that passed the TTL gate
  // is no longer refused for block-lag the TTL itself produced (the PROPOSED 30
  // would misfire ≈ 90 blocks in at 1 s/block); the axis remains
  // reorg/partition protection — lagBlocks < 0 still refuses (backward head
  // across the anchor, execute.ts Step 3). lagSeconds stays the PROPOSED 45,
  // CONFIRMED by the measurement (§5.4: the ~1s cadence estimate measured
  // 59.991 blocks/min; observed issue-side lag ≤ 9 s = the max advisory): the
  // axis is quote-age (now − createdAt, execute.ts Step 3) and catches what the
  // blocks axis cannot — a stalled venue clock reads fresh on blocks while the
  // quote ages. Hard bound 90 (the TTL; QUOTE_EXPIRED is ordered BEFORE this
  // gate, 691dfce) recorded here; a re-pin ≤ 90 follows measured battery
  // latencies if a leg ever approaches 45 s; ANCHOR_STALE recurring on FRESH
  // quotes is the §9 re-pin trigger (stop → Phase C → re-pin → resume).
  anchorMaxLagBlocks: 99,
  anchorMaxLagSeconds: 45,
  sources: [
    "Uniswap docs repo, content/protocols/v3/deployments/v3-unichain-deployments.mdx — Factory 0x1F98431c8aD98523631AE4a59f267346ea31F984, QuoterV2 0x6Dd37329A1A225a6Fca658265D460423DCafBF89, WETH 0x4200000000000000000000000000000000000006 (Unichain Sepolia column)",
    "Uniswap docs repo, content/unichain/technical-information/contract-addresses.mdx — Circle USDC 0x31d0220469e10c4E71834a79b1f276d740d3768F (Unichain Sepolia)",
    "S-1 spike (2026-12-03): all four USDC/WETH pools liquid on 1301; QuoterV2 quoted 10 USDC -> 0.000333 WETH and 1 WETH -> 17835.950862 USDC live",
    "SwapRouter02 0xd1AAE39293221B77B0C71fBD6dCb7Ea29Bb5B166 on 1301 — poros-fallback-change-list.md §5 (F-304 execution lane), per the same Uniswap docs repo Unichain Sepolia contract-addresses page",
  ],
};

/**
 * SP-07 CUTOVER (2026-12-28, the registration commit — docs/ops/
 * unichain-mainnet-config.md §9 steps 1+3, §11): the chain-130 venue config is
 * NOW in CHAIN_CONFIGS. Both static guards run at registration and fail
 * closed: assertMainnetVenueSpec() (the closed docs-pinned venue set — the
 * fixture/mock class rejected by name) and assertListingCrossCheck() (no
 * fixture/testnet listingStatus row may resolve onto the 130 venue lane — a
 * chain-130 listing row must point at EXACTLY the pinned venue set).
 * Deliberately unchanged by the cutover: rpcSubmission stays null (§9 step 4
 * — SLA submission provider, operator account) and POROS_EXECUTE_ENABLED
 * stays OFF (Gate B) — registration makes the lane QUOTABLE, never executable.
 */
const UNICHAIN_MAINNET: UniswapChainConfig = {
  chainId: "unichain-mainnet",
  venueChainIdNumeric: UNICHAIN_MAINNET_CHAIN_ID_NUMERIC,
  rpcUrl: UNICHAIN_MAINNET_RPC.primaryRead,
  explorerUrl: "https://uniscan.xyz",
  nativeSymbol: "ETH",
  feeTiers: [...UNICHAIN_MAINNET_FEE_TIERS],
  tokens: UNICHAIN_MAINNET_TOKENS,
  factory: UNICHAIN_MAINNET_FACTORY,
  quoterV2: UNICHAIN_MAINNET_QUOTER_V2,
  swapRouter02: UNICHAIN_MAINNET_SWAP_ROUTER_02,
  anchorMaxLagBlocks: UNICHAIN_MAINNET_ANCHOR_POLICY.anchorMaxLagBlocks,
  anchorMaxLagSeconds: UNICHAIN_MAINNET_ANCHOR_POLICY.anchorMaxLagSeconds,
  sources: [
    ...UNICHAIN_MAINNET_SOURCES,
    "Cutover registration commit (2026-12-28) — measured anchor re-pin derivation: docs/ops/unichain-mainnet-config.md §11 (cadence 51.018 blocks/min measured 2026-12-21 SP-07 P8; provider head age ≤ 2 s measured 2026-12-25 P2b; broadcast blocks 67733543→67733644 measure 101 blocks / 101 s)",
  ],
};

// Registration-time static guards — module load REFUSES a bad mainnet config.
assertMainnetVenueSpec();
assertListingCrossCheck(
  (
    capitalRegistrySnapshot as {
      records?: Array<{
        chainIdNumeric: number | null;
        symbol: string | null;
        contractAddress: string | null;
        listingStatus: string | null;
      }>;
    }
  ).records ?? []
);

/** Per-venue config: add a chain by appending here (AC-F303-03). */
const CHAIN_CONFIGS: Record<string, UniswapChainConfig> = {
  unichain: UNICHAIN_SEPOLIA,
  "unichain-mainnet": UNICHAIN_MAINNET,
};

const clientCache = new Map<number, PublicClient>();

/** F-304 execution lane: the per-venue-chain config (router pin + anchor
 *  policy) for the executor, null when the adapter does not cover the chain. */
export function venueExecutionConfig(chainId: ChainId): UniswapChainConfig | null {
  return CHAIN_CONFIGS[chainId] ?? null;
}

/** F-304 execution lane: the venue public client (reads head block, allowances,
 *  receipts). Same cached client the quote probes use. */
export function venuePublicClient(chainId: ChainId): PublicClient | null {
  const cfg = CHAIN_CONFIGS[chainId];
  return cfg ? clientFor(cfg) : null;
}

function clientFor(cfg: UniswapChainConfig): PublicClient {
  const key = cfg.venueChainIdNumeric;
  let client = clientCache.get(key);
  if (!client) {
    const chain: Chain = defineChain({
      id: cfg.venueChainIdNumeric,
      name: `poros-venue-${cfg.venueChainIdNumeric}`,
      nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
      rpcUrls: { default: { http: [cfg.rpcUrl] } },
      // Honest chain classification for viem's client (130 = the mainnet lane
      // since the SP-07 cutover; every other config in this registry is a testnet).
      testnet: cfg.venueChainIdNumeric !== 130,
    });
    client = createPublicClient({ chain, transport: http(cfg.rpcUrl) });
    clientCache.set(key, client);
  }
  return client;
}

export class UniswapV3Adapter implements RouteAdapter {
  readonly name = "uniswap-v3";
  readonly chains: readonly ChainId[] = Object.values(CHAIN_CONFIGS).map((c) => c.chainId);

  tokens(chainId: ChainId): AdapterToken[] {
    const cfg = CHAIN_CONFIGS[chainId];
    return cfg ? Object.values(cfg.tokens) : [];
  }

  tokenDecimals(chainId: ChainId, symbol: string): number | null {
    const cfg = CHAIN_CONFIGS[chainId];
    const token = cfg?.tokens[symbol.toUpperCase()];
    return token ? token.decimals : null;
  }

  private venueAddress(chainId: ChainId, symbol: string): AdapterToken | null {
    const cfg = CHAIN_CONFIGS[chainId];
    return cfg?.tokens[symbol.toUpperCase()] ?? null;
  }

  async quote(input: {
    chainId: ChainId;
    tokenIn: string;
    tokenOut: string;
    amountInRaw: bigint;
  }): Promise<AdapterRoute | null> {
    const cfg = CHAIN_CONFIGS[input.chainId];
    if (!cfg) return null;
    const tokenIn = this.venueAddress(input.chainId, input.tokenIn);
    const tokenOut = this.venueAddress(input.chainId, input.tokenOut);
    if (!tokenIn || !tokenOut || input.amountInRaw <= 0n) return null;
    if (tokenIn.address.toLowerCase() === tokenOut.address.toLowerCase()) return null;

    const client = clientFor(cfg);
    const ZERO = "0x0000000000000000000000000000000000000000";

    // 0. The ANCHOR block. Every read below is PINNED to it: re-running these
    // reads at this block must answer the same things the quote answered —
    // the evidence pack is reproducible by construction. latest-2 keeps the
    // anchor readable on load-balanced RPCs (no header-not-found race) while
    // staying fresh for the 90s quote TTL.
    let anchorBlock: bigint;
    try {
      const latest = await readWithRetry(() => client.getBlockNumber());
      anchorBlock = latest > 2n ? latest - 2n : latest;
    } catch (err) {
      throw new UpstreamUnreachableError({
        venueChainIdNumeric: cfg.venueChainIdNumeric,
        stage: "anchor:getBlockNumber",
        detail: summarizeError(err),
        cause: err,
      });
    }
    const blockNumber = Number(anchorBlock);
    const probes: AdapterRouteProbe[] = [];

    // 1-2. discover liquid pools across the configured tiers
    const candidates: { pool: string; feeUnits: number }[] = [];
    for (const feeUnits of cfg.feeTiers) {
      const feeBps = feeUnitToBps(feeUnits);
      let pool: string;
      try {
        pool = await readWithRetry(() =>
          client.readContract({
            address: cfg.factory as `0x${string}`,
            abi: FACTORY_ABI,
            functionName: "getPool",
            args: [tokenIn.address as `0x${string}`, tokenOut.address as `0x${string}`, feeUnits],
            blockNumber: anchorBlock,
          })
        );
      } catch (err) {
        // UNKNOWN, never "pool missing": factory.getPool answers 0x0 for an
        // absent pool, so a throw here is transport/state. The probe is
        // recorded and the outcome decision happens once EVERY tier is probed
        // — an unreachable tier is never silently dropped from the comparison.
        probes.push({
          stage: "discovery",
          feeTierBps: feeBps,
          pool: null,
          outcome: "unreachable",
          detail: summarizeError(err),
        });
        continue;
      }
      if (pool === ZERO) {
        probes.push({ stage: "discovery", feeTierBps: feeBps, pool: null, outcome: "no_pool" });
        continue;
      }
      let liquidity: bigint;
      try {
        liquidity = await readWithRetry(() =>
          client.readContract({
            address: pool as `0x${string}`,
            abi: POOL_ABI,
            functionName: "liquidity",
            blockNumber: anchorBlock,
          })
        );
      } catch (err) {
        probes.push({
          stage: "discovery",
          feeTierBps: feeBps,
          pool,
          outcome: "unreachable",
          detail: summarizeError(err),
        });
        continue;
      }
      if (liquidity === 0n) {
        probes.push({ stage: "discovery", feeTierBps: feeBps, pool, outcome: "zero_liquidity" });
        continue;
      }
      probes.push({ stage: "discovery", feeTierBps: feeBps, pool, outcome: "liquid" });
      candidates.push({ pool, feeUnits });
    }

    // 3-4. the venue's own exact quote per pool; best amountOut wins
    let best: { out: bigint; pool: string; feeUnits: number } | null = null;
    for (const candidate of candidates) {
      const feeBps = feeUnitToBps(candidate.feeUnits);
      try {
        const result = (await readWithRetry(() =>
          client.readContract({
            address: cfg.quoterV2 as `0x${string}`,
            abi: QUOTER_ABI,
            functionName: "quoteExactInputSingle",
            args: [
              {
                tokenIn: tokenIn.address as `0x${string}`,
                tokenOut: tokenOut.address as `0x${string}`,
                amountIn: input.amountInRaw,
                fee: candidate.feeUnits,
                sqrtPriceLimitX96: 0n,
              },
            ],
            blockNumber: anchorBlock,
          })
        )) as readonly [bigint, bigint, number, bigint];
        const out = result[0];
        if (out === 0n) {
          // A liquid pool that cannot fill this size — a verified
          // liquidity-class negative, recorded with fee tier + block
          // (the SetPay "record fee tier + block number" ask).
          probes.push({ stage: "quote", feeTierBps: feeBps, pool: candidate.pool, outcome: "zero_quote" });
          continue;
        }
        probes.push({ stage: "quote", feeTierBps: feeBps, pool: candidate.pool, outcome: "quoted" });
        if (!best || out > best.out) {
          best = { out, pool: candidate.pool, feeUnits: candidate.feeUnits };
        }
      } catch (err) {
        if (isVerifiedRevert(err)) {
          // Thin/one-sided pool reverts the simulation — a verified negative
          // for THIS pool at THIS block, honestly recorded, never silent.
          probes.push({
            stage: "quote",
            feeTierBps: feeBps,
            pool: candidate.pool,
            outcome: "reverted",
            detail: summarizeError(err),
          });
        } else {
          probes.push({
            stage: "quote",
            feeTierBps: feeBps,
            pool: candidate.pool,
            outcome: "unreachable",
            detail: summarizeError(err),
          });
        }
        continue;
      }
    }

    // Outcome decision, made ONCE every probe is recorded:
    //   route + no unreachable probes → clean route;
    //   route + some unreachable      → route with degraded=true (honest-but-partial);
    //   no route + some unreachable   → UpstreamUnreachableError (result UNKNOWN);
    //   no route, all verified        → null (the honest NO_ROUTE answer).
    const degraded = probes.some((p) => p.outcome === "unreachable");
    if (!best) {
      if (degraded) {
        const unreachable = probes.filter((p) => p.outcome === "unreachable");
        throw new UpstreamUnreachableError({
          venueChainIdNumeric: cfg.venueChainIdNumeric,
          stage: "probes",
          detail: `${unreachable.length}/${probes.length} tier probe(s) unreachable at block ${blockNumber} (first: ${unreachable[0].detail ?? "unknown error"}); no tier produced a verified route — result UNKNOWN, not NO_ROUTE.`,
        });
      }
      return null;
    }

    // Advisory lag (2026-12-07, precursory to AC-F304-a): re-read the venue
    // head after the probe sweep and report how far the anchor sits behind
    // it — the per-quote drift calibration the F-304 executor will need
    // (AC-F304-a's threshold is head-relative; this is the same quantity,
    // measured at quote time). ADVISORY ONLY: nothing gates on it, and a
    // failed advisory read ships a missing field, never an error — the route
    // result stands on its own anchor evidence. A non-positive advisory (a
    // lagging node behind the load balancer) is omitted, never clamped into
    // a fabricated 0.
    let anchorLagBlocks: number | undefined;
    try {
      const postSweepHead = await readWithRetry(() => client.getBlockNumber());
      const lag = Number(postSweepHead) - blockNumber;
      if (Number.isFinite(lag) && lag >= 0) anchorLagBlocks = lag;
    } catch (err) {
      console.error(
        `[poros] anchorLagBlocks advisory unavailable on ${input.chainId}: ${summarizeError(err)}`
      );
    }

    return {
      adapter: this.name,
      venueChainIdNumeric: cfg.venueChainIdNumeric,
      tokenInAddress: tokenIn.address,
      tokenOutAddress: tokenOut.address,
      amountOutRaw: best.out,
      poolAddress: best.pool,
      feeTierBps: feeUnitToBps(best.feeUnits),
      blockNumber,
      anchorLagBlocks,
      probes,
      degraded,
      sources: cfg.sources,
    };
  }
}
