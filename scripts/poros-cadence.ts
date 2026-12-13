#!/usr/bin/env bun
/**
 * poros-cadence.ts — Phase C of the F-304 desk-run runbook, made runnable
 * (docs/ops/poros-f304-desk-run-runbook.md §5, merged main 888cd50).
 *
 * READ-ONLY by construction: no execute POST, no bearer, no signature. The
 * only on-chain traffic is eth_call/eth_blockNumber against the VENUE (1301,
 * Unichain Sepolia TESTNET); the only HTTP traffic is GET /api/quote (the
 * Sovereign layer — free). 130 (Unichain mainnet) is Phase 2-3 and is NEVER
 * contacted by this tool. Chain-name discipline: every fact below is 1301.
 *
 * What it produces (runbook §5):
 *   C1 — venue health: dust probes BOTH directions through the public router
 *        entry findPorosRoute (src/lib/server/poros/router.ts) — the same
 *        three-state contract as scripts/poros-probe.ts (route / no_route /
 *        unknown), zero probes laundered (§7). Records outcome, anchor block,
 *        degraded flag and the full probes[] pack.
 *   C2 — anchor-freshness distribution: >= --quotes sovereign quotes via
 *        GET /api/quote; each poros-route response carries route.blockNumber
 *        (the anchor) and the route.anchorLagBlocks ADVISORY (absent when the
 *        advisory read failed — honest absence, quote-service.ts). Records the
 *        distribution (min/median/max, degraded count, advisory-absent count).
 *   C3 — head sampling: samples the venue head for >= --minutes minutes
 *        (--interval seconds apart, >= 40 samples at the defaults) and
 *        computes the relayed-cadence estimate: blocks per minute and the
 *        mean inter-block seconds. A backward head is recorded as an anomaly,
 *        never smoothed over.
 *   C4 — NOT DONE HERE. The runbook is explicit (§5.4-5.5): the derivation is
 *        recorded in the PIN patch (the NEXT artifact — a small config patch
 *        editing UNICHAIN_SEPOLIA's anchorMaxLagBlocks / anchorMaxLagSeconds
 *        in src/lib/server/poros/uniswap-v3.ts, citing these samples). This
 *        tool prints the derivation INPUTS beside the PROPOSED 30/45 so the
 *        pin author does not re-derive by hand, and pins nothing.
 *
 * Output: one JSON record per phase on stdout summary + the full samples
 * written to tool-results/poros-desk-run-<date>/cadence-<epoch>.json (desk
 * scratch, house convention — runbook §10). bigint values serialize as
 * strings (the wire carries integers; never floats).
 *
 * Exit codes:
 *   0 — every phase produced records (a no_route probe is a VERIFIED answer,
 *       still a record; degraded: true is acceptable evidence, recorded).
 *   1 — UNKNOWN: the venue head became unreadable during sampling or a probe
 *       answered unknown — the cadence is NOT measurable, never guessed (§7).
 *   2 — usage/config error (bad args, or the venue chain is not covered by
 *       the adapter registry).
 *
 * Usage:
 *   bun scripts/poros-cadence.ts [--base <url>] [--minutes 10] [--interval 15]
 *        [--quotes 10] [--dust-usdc 5] [--reverse-amount-in <raw>]
 *        [--skip-probes] [--skip-quotes] [--skip-head]
 *
 * Env: POROS_BASE_URL — the deployment to sample quotes from (default
 *      http://127.0.0.1:3000). The head sampling and probes talk to the venue
 *      RPC straight from the adapter config (single source of truth).
 */
import { venueExecutionConfig, venuePublicClient } from "@/lib/server/poros/uniswap-v3";
import { findPorosRoute } from "@/lib/server/poros/router";
import type { ChainId } from "@/lib/wallet-types";

const USAGE = `usage: bun scripts/poros-cadence.ts [--base <url>] [--minutes 10] [--interval 15]
                    [--quotes 10] [--dust-usdc 5] [--reverse-amount-in <raw>]
                    [--skip-probes] [--skip-quotes] [--skip-head]
  --base              deployment base URL for GET /api/quote (default $POROS_BASE_URL or http://127.0.0.1:3000)
  --minutes           head-sampling window in minutes (default 10; runbook C3 asks >= 10)
  --interval          seconds between head samples (default 15; runbook C3 asks 15)
  --quotes            sovereign quotes to sample in C2 (default 10; runbook asks >= 10)
  --dust-usdc         USDC amount for the C2 quote + the forward C1 probe (default 5)
  --reverse-amount-in WETH raw units for the reverse C1 probe (default 1000000000000000 = 0.001 WETH)
  --skip-probes/--skip-quotes/--skip-head  phase toggles for re-runs
exit codes: 0 recorded | 1 UNKNOWN (cadence not measurable) | 2 usage/config error`;

/** BigInt-safe JSON: bigint values serialize as strings (never floats). */
const bigintReplacer = (_key: string, value: unknown): unknown =>
  typeof value === "bigint" ? value.toString() : value;

function fail(message: string, code: number): never {
  console.error(`[poros-cadence] ${message}`);
  process.exit(code);
}

interface Args {
  base: string;
  minutes: number;
  interval: number;
  quotes: number;
  dustUsdc: string;
  reverseAmountIn: string;
  skipProbes: boolean;
  skipQuotes: boolean;
  skipHead: boolean;
}

function parseArgs(argv: string[]): Args | null {
  const nums: Record<string, "minutes" | "interval" | "quotes"> = {
    "--minutes": "minutes",
    "--interval": "interval",
    "--quotes": "quotes",
  };
  const strs: Record<string, "base" | "dust-usdc" | "reverse-amount-in"> = {
    "--base": "base",
    "--dust-usdc": "dust-usdc",
    "--reverse-amount-in": "reverse-amount-in",
  };
  const skips: Record<string, "skipProbes" | "skipQuotes" | "skipHead"> = {
    "--skip-probes": "skipProbes",
    "--skip-quotes": "skipQuotes",
    "--skip-head": "skipHead",
  };
  const args: Args = {
    base: process.env.POROS_BASE_URL ?? "http://127.0.0.1:3000",
    minutes: 10,
    interval: 15,
    quotes: 10,
    dustUsdc: "5",
    reverseAmountIn: "1000000000000000",
    skipProbes: false,
    skipQuotes: false,
    skipHead: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = i + 1 < argv.length ? argv[i + 1] : undefined;
    if (skips[arg]) {
      args[skips[arg]] = true;
      continue;
    }
    if (nums[arg]) {
      if (next === undefined || !/^\d+$/.test(next) || Number(next) <= 0) return null;
      args[nums[arg]] = Number(next);
      i += 1;
      continue;
    }
    if (strs[arg]) {
      if (next === undefined || next.startsWith("--")) return null;
      args[strs[arg]] = next;
      i += 1;
      continue;
    }
    return null; // unknown flag — usage error, never a guessed sample
  }
  if (args.minutes < 1 || args.interval < 1 || args.quotes < 1) return null;
  if (!/^https?:\/\//.test(args.base)) return null;
  if (!/^\d*\.?\d+$/.test(args.dustUsdc) || Number(args.dustUsdc) <= 0) return null;
  return args;
}

interface HeadSample {
  at: string;
  head: number;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return;
  }
  const args = parseArgs(argv);
  if (!args) fail(`invalid arguments\n${USAGE}`, 2);

  // The venue config is the single source of truth (adapter registry). An
  // uncovered chain is a usage error — a typo must not read as a measurement.
  const cfg = venueExecutionConfig("unichain" as ChainId);
  if (!cfg) fail('venue chain "unichain" is not covered by the adapter registry (CHAIN_CONFIGS, uniswap-v3.ts)', 2);
  const client = venuePublicClient("unichain" as ChainId);
  if (!client) fail("venue public client unavailable for unichain — cannot measure", 2);
  if (!/^\d+$/.test(args.reverseAmountIn) || BigInt(args.reverseAmountIn) <= 0n) {
    fail(`--reverse-amount-in must be a positive integer in WETH base units (got "${args.reverseAmountIn}")`, 2);
  }

  const startedAt = new Date().toISOString();
  console.error(
    `[poros-cadence] venue=unichain (chain 1301, Unichain Sepolia TESTNET) rpc=${cfg.rpcUrl} base=${args.base}`,
  );
  console.error(
    `[poros-cadence] PROPOSED anchor policy (uniswap-v3.ts, unconfirmed): lagBlocks<=${cfg.anchorMaxLagBlocks} lagSeconds<=${cfg.anchorMaxLagSeconds} — stands only if C2/C3 confirm the estimate`,
  );

  const record: Record<string, unknown> = {
    tool: "poros-cadence",
    capturedAt: startedAt,
    lane: "F-304 desk-run runbook Phase C (docs/ops/poros-f304-desk-run-runbook.md §5)",
    venue: {
      chainLabel: "unichain",
      venueChainIdNumeric: cfg.venueChainIdNumeric,
      rpcUrl: cfg.rpcUrl,
      note: "Unichain Sepolia TESTNET — 130 (mainnet) is Phase 2-3 and never contacted by this tool",
    },
    proposedAnchorPolicy: {
      anchorMaxLagBlocks: cfg.anchorMaxLagBlocks,
      anchorMaxLagSeconds: cfg.anchorMaxLagSeconds,
      note: "PROPOSED — rides a ~1s relayed-cadence ESTIMATE (scoping §4); the measured pin is the NEXT artifact",
    },
    args: { ...args, base: args.base },
  };

  let sawUnknown = false;

  /* ---------------------------------------------- C1 — venue health probes */

  if (!args.skipProbes) {
    const probes: Record<string, unknown>[] = [];
    for (const dir of [
      { tokenIn: "USDC", tokenOut: "WETH", amountInRaw: BigInt(Math.round(Number(args.dustUsdc) * 1_000_000)) },
      { tokenIn: "WETH", tokenOut: "USDC", amountInRaw: BigInt(args.reverseAmountIn) },
    ]) {
      const stepStartedAt = new Date().toISOString();
      try {
        const route = await findPorosRoute({
          chainId: "unichain" as ChainId,
          tokenIn: dir.tokenIn,
          tokenOut: dir.tokenOut,
          amountInRaw: dir.amountInRaw,
        });
        if (route === null) {
          probes.push({
            phase: "C1",
            direction: `${dir.tokenIn}->${dir.tokenOut}`,
            amountInRaw: dir.amountInRaw.toString(),
            at: stepStartedAt,
            outcome: "no_route",
            note: "VERIFIED absence — conclusive at zero probes (§7)",
          });
          console.error(`[poros-cadence] C1 ${dir.tokenIn}->${dir.tokenOut} outcome=no_route (verified absence)`);
        } else {
          probes.push({
            phase: "C1",
            direction: `${dir.tokenIn}->${dir.tokenOut}`,
            amountInRaw: dir.amountInRaw.toString(),
            at: stepStartedAt,
            outcome: "route",
            anchorBlock: route.blockNumber,
            anchorLagBlocksAdvisory: route.anchorLagBlocks ?? null,
            degraded: route.degraded,
            probes: route.probes,
            poolAddress: route.poolAddress,
            feeTierBps: route.feeTierBps,
            amountOutRaw: route.amountOutRaw.toString(),
          });
          console.error(
            `[poros-cadence] C1 ${dir.tokenIn}->${dir.tokenOut} outcome=route anchor=${route.blockNumber} degraded=${route.degraded} probes=${route.probes.length}`,
          );
        }
      } catch (err) {
        sawUnknown = true;
        probes.push({
          phase: "C1",
          direction: `${dir.tokenIn}->${dir.tokenOut}`,
          amountInRaw: dir.amountInRaw.toString(),
          at: stepStartedAt,
          outcome: "unknown",
          detail: err instanceof Error ? err.message : String(err),
          note: "UNKNOWN — a transport fault never reads as a verified negative (§7)",
        });
        console.error(`[poros-cadence] C1 ${dir.tokenIn}->${dir.tokenOut} outcome=unknown`);
      }
    }
    record.c1VenueHealth = probes;
  }

  /* ------------------------- C2 — anchor-freshness distribution (>= N quotes) */

  if (!args.skipQuotes) {
    const quotes: Record<string, unknown>[] = [];
    for (let i = 0; i < args.quotes; i++) {
      const at = new Date().toISOString();
      try {
        const res = await fetch(
          `${args.base}/api/quote?chainId=unichain&tokenIn=USDC&tokenOut=WETH&amountIn=${encodeURIComponent(args.dustUsdc)}`,
          { signal: AbortSignal.timeout(30_000) },
        );
        const body = (await res.json()) as Record<string, unknown>;
        if (!res.ok) {
          quotes.push({ phase: "C2", at, httpStatus: res.status, error: body });
          console.error(`[poros-cadence] C2 quote ${i + 1}/${args.quotes} refused: ${res.status}`);
        } else {
          const route = body.route as Record<string, unknown> | undefined;
          const porosRoute = body.routeSource === "uniswap-v3" && !!route;
          quotes.push({
            phase: "C2",
            at,
            quoteId: body.quoteId,
            porosRoute,
            routeSource: body.routeSource ?? null,
            anchorBlock: porosRoute ? (route?.blockNumber as number) : null,
            anchorLagBlocksAdvisory: porosRoute && route?.anchorLagBlocks !== undefined ? route.anchorLagBlocks : null,
            degraded: porosRoute ? (route?.degraded as boolean) : null,
            expiry: body.expiry,
            amountOut: body.amountOut,
          });
          console.error(
            `[poros-cadence] C2 quote ${i + 1}/${args.quotes} quoteId=${body.quoteId} porosRoute=${porosRoute} anchor=${
              porosRoute ? (route?.blockNumber as number) : "n/a"
            } advisoryLag=${porosRoute ? String(route?.anchorLagBlocks ?? "absent") : "n/a"} degraded=${
              porosRoute ? String(route?.degraded) : "n/a"
            }`,
          );
        }
      } catch (err) {
        quotes.push({ phase: "C2", at, error: err instanceof Error ? err.message : String(err) });
        console.error(`[poros-cadence] C2 quote ${i + 1}/${args.quotes} transport fault: ${err instanceof Error ? err.message : err}`);
      }
      if (i + 1 < args.quotes) await new Promise((r) => setTimeout(r, 250));
    }
    const advisory = quotes
      .map((q) => q.anchorLagBlocksAdvisory)
      .filter((v): v is number => typeof v === "number")
      .sort((a, b) => a - b);
    const anchors = quotes.map((q) => q.anchorBlock).filter((v): v is number => typeof v === "number");
    const c2Stats = {
      requested: args.quotes,
      recorded: quotes.length,
      porosRoutes: quotes.filter((q) => q.porosRoute === true).length,
      degraded: quotes.filter((q) => q.degraded === true).length,
      advisoryAbsent: quotes.filter((q) => q.porosRoute === true && q.anchorLagBlocksAdvisory === null).length,
      anchorMin: anchors.length ? anchors[0] : null,
      anchorMax: anchors.length ? anchors[anchors.length - 1] : null,
      advisoryLagMin: advisory.length ? advisory[0] : null,
      advisoryLagMedian: advisory.length ? advisory[Math.floor(advisory.length / 2)] : null,
      advisoryLagMax: advisory.length ? advisory[advisory.length - 1] : null,
      note: "anchorLagBlocks is an ADVISORY (absent = honest absence, quote-service.ts); the C4 pin derives from maxObserved + TTL blocks x margin",
    };
    record.c2AnchorDistribution = { stats: c2Stats, quotes };
    console.error(
      `[poros-cadence] C2 porosRoutes=${c2Stats.porosRoutes}/${c2Stats.recorded} advisoryLag min/med/max=${c2Stats.advisoryLagMin}/${c2Stats.advisoryLagMedian}/${c2Stats.advisoryLagMax} degraded=${c2Stats.degraded} advisoryAbsent=${c2Stats.advisoryAbsent}`,
    );
  }

  /* --------------------------- C3 — venue-head sampling (relayed cadence) */

  if (!args.skipHead) {
    const samples: HeadSample[] = [];
    const totalSamples = Math.max(args.minutes * Math.ceil(60 / args.interval), 40);
    const sampleMs = args.interval * 1_000;
    const wallDeadline = Date.now() + args.minutes * 60_000;
    let backwardHead = false;
    let headUnreadable = false;
    let previousHead: number | null = null;
    while (samples.length < totalSamples && Date.now() < wallDeadline) {
      const at = new Date().toISOString();
      try {
        const head = Number(await client.getBlockNumber());
        samples.push({ at, head });
        if (previousHead !== null && head < previousHead) {
          backwardHead = true;
          console.error(`[poros-cadence] C3 ANOMALY: head went backward ${previousHead} -> ${head} at ${at}`);
        }
        previousHead = head;
        console.error(`[poros-cadence] C3 sample ${samples.length}/${totalSamples} head=${head}`);
      } catch (err) {
        headUnreadable = true;
        sawUnknown = true;
        console.error(`[poros-cadence] C3 head read failed at ${at}: ${err instanceof Error ? err.message : err}`);
        break; // an unreadable venue head ends the measurement — never guessed
      }
      if (samples.length < totalSamples && Date.now() + sampleMs <= wallDeadline + sampleMs) {
        await new Promise((r) => setTimeout(r, sampleMs));
      }
    }
    let cadence: Record<string, unknown> | null = null;
    if (samples.length >= 2) {
      const first = samples[0];
      const last = samples[samples.length - 1];
      const windowSec =
        (new Date(last.at).getTime() - new Date(first.at).getTime()) / 1_000;
      const blocks = last.head - first.head;
      const blocksPerMinute = windowSec > 0 ? (blocks / windowSec) * 60 : null;
      const meanBlockSeconds = blocks > 0 && windowSec > 0 ? windowSec / blocks : null;
      cadence = {
        samples: samples.length,
        windowSeconds: Math.round(windowSec),
        firstHead: first.head,
        lastHead: last.head,
        blocksObserved: blocks,
        blocksPerMinuteEstimate: blocksPerMinute === null ? null : Math.round(blocksPerMinute * 1000) / 1000,
        meanSecondsPerBlock: meanBlockSeconds === null ? null : Math.round(meanBlockSeconds * 1000) / 1000,
        backwardHeadObserved: backwardHead,
        headUnreadable,
        note: "relayed-cadence ESTIMATE from head deltas — the C4 pin patch derives lagBlocks/lagSeconds from this + maxObserved anchorLagBlocks + the 90s TTL x margin",
      };
    }
    record.c3HeadSampling = { samples, cadence };
    if (cadence) {
      const c = cadence as Record<string, unknown>;
      const ttlBlocks =
        typeof c.blocksPerMinuteEstimate === "number"
          ? Math.ceil((c.blocksPerMinuteEstimate / 60) * 90)
          : null;
      const advisoryMax = (record.c2AnchorDistribution as Record<string, unknown> | undefined);
      const maxObserved =
        advisoryMax && typeof (advisoryMax.stats as Record<string, unknown>)?.advisoryLagMax === "number"
          ? ((advisoryMax.stats as Record<string, unknown>).advisoryLagMax as number)
          : null;
      record.c4DerivationInputs = {
        maxObservedAnchorLagBlocksAdvisory: maxObserved,
        blocksProducedDuring90sTtl: ttlBlocks,
        suggestedLagBlocksFloorMarginOne: maxObserved !== null && ttlBlocks !== null ? maxObserved + ttlBlocks : null,
        lagSecondsHardBound: 90,
        note: "INPUTS ONLY — runbook §5.4: the pin patch states the derivation and edits UNICHAIN_SEPOLIA (uniswap-v3.ts); this tool pins nothing. lagSeconds stays <= 90 (the TTL bounds wall-clock drift from above).",
      };
      console.error(
        `[poros-cadence] C3 cadence=${c.blocksPerMinuteEstimate} blocks/min mean=${c.meanSecondsPerBlock}s/block samples=${c.samples} backwardHead=${c.backwardHeadObserved}`,
      );
      if (record.c4DerivationInputs && typeof record.c4DerivationInputs === "object") {
        const c4 = record.c4DerivationInputs as Record<string, unknown>;
        console.error(
          `[poros-cadence] C4 INPUTS: maxAdvisoryLag=${c4.maxObservedAnchorLagBlocksAdvisory} ttlBlocks(90s)=${c4.blocksProducedDuring90sTtl} suggestedFloor(margin=1)=${c4.suggestedLagBlocksFloorMarginOne} lagSeconds<=90`,
        );
      }
    }
  }

  /* ------------------------------------------------------- output + verdict */

  const dirName = `poros-desk-run-${new Date().toISOString().slice(0, 10)}`;
  const outDir = new URL(`../tool-results/${dirName}/`, import.meta.url).pathname;
  await Bun.$`mkdir -p ${outDir}`.quiet();
  const outFile = `${outDir}cadence-${Date.now()}.json`;
  await Bun.write(outFile, JSON.stringify(record, bigintReplacer, 2) + "\n");

  const verdict = sawUnknown ? "UNKNOWN" : "RECORDED";
  console.log(
    JSON.stringify(
      {
        tool: "poros-cadence",
        capturedAt: startedAt,
        verdict,
        phases: {
          c1VenueHealth: record.c1VenueHealth ? "recorded" : "skipped",
          c2AnchorDistribution: record.c2AnchorDistribution ? "recorded" : "skipped",
          c3HeadSampling: record.c3HeadSampling ? "recorded" : "skipped",
          c4Derivation: "NOT DONE HERE — the pin patch is the next artifact (runbook §5.4-5.5)",
        },
        evidenceFile: outFile,
      },
      bigintReplacer,
      2,
    ),
  );
  console.error(
    `[poros-cadence] verdict=${verdict} evidence=${outFile}${sawUnknown ? " (UNKNOWN present — cadence NOT measurable, never laundered)" : ""}`,
  );
  if (sawUnknown) process.exit(1);
}

void main();
