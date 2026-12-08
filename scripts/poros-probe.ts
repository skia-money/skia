#!/usr/bin/env bun
/**
 * poros-probe.ts — tracked CLI probe for the Poros lane-honest evidence pack
 * (F-304 chunk 3, 2026-12-08; tracker: docs/ops/poros-fallback-change-list.md
 * §8 chunk plan).
 *
 * What this closes (§8 item 3):
 *   - the untracked-probe gap (§4: "Probe scripts live in tool-results/
 *     (desk scratch, untracked)") — this file is TRACKED and documented;
 *   - the §7 reproducibility claim made literally runnable — the printed
 *     pack is the SAME three-state contract the quote path enforces
 *     (src/lib/server/poros/route-adapter.ts), obtained through the PUBLIC
 *     router entry findPorosRoute (src/lib/server/poros/router.ts);
 *   - the sharing vehicle for probe packs with Uniswap (SetPay).
 *
 * Read-only by construction: no DB writes, no HTTP surface, eth_call only
 * (the adapter contract forbids anything else — RouteAdapter.quote).
 *
 * Usage:
 *   bun scripts/poros-probe.ts --chain unichain --tokenIn USDC \
 *     --tokenOut WETH --amountIn 10000000 [--block 12345678]
 *
 *   --chain          app-chain label; must be covered by the Poros adapter
 *                    registry (today: unichain — CHAIN_CONFIGS in
 *                    src/lib/server/poros/uniswap-v3.ts).
 *   --tokenIn        UPPER venue symbols resolved by the adapter (uniswap-v3
 *   --tokenOut       on unichain today: USDC, WETH).
 *   --amountIn       positive integer, tokenIn BASE units (raw; never a
 *                    float — the wire carries integers only).
 *   --block          OPTIONAL expected anchor. The pack reports `anchorCheck`
 *                    comparing it with the route's `blockNumber` pin.
 *                    ADVISORY cross-check, NOT a pin: the adapter pins its
 *                    reads to (latest - 2) internally (uniswap-v3.ts), so a
 *                    true at-block re-run would need an adapter pin
 *                    parameter — recorded as a possible later extension,
 *                    deliberately not built in this chunk.
 *
 * Output: ONE JSON object on stdout (BigInt-safe: bigint values serialize as
 * strings); one human summary line on stderr. Exit codes mirror the
 * three-state contract exactly:
 *   0 — "route": verified route, evidence pack attached (probes[] pinned to
 *       route.blockNumber); or "no_route": VERIFIED absence (every probed
 *       tier answered on-chain, or a coverage gap — conclusive at zero
 *       probes).
 *   1 — "unknown": UpstreamUnreachableError — the venue upstream failed after
 *       the adapter's one same-origin retry; NEVER reads as a verified
 *       negative (the SetPay transport-vs-liquidity rule, §7).
 *   2 — usage/config error (bad args, amount, or chain not covered by the
 *       adapter registry).
 */
import { UpstreamUnreachableError } from "@/lib/server/poros/route-adapter";
import { findPorosRoute, porosCoversChain } from "@/lib/server/poros/router";
import type { ChainId } from "@/lib/wallet-types";

const USAGE = `usage: bun scripts/poros-probe.ts --chain <label> --tokenIn <SYM> --tokenOut <SYM> --amountIn <raw> [--block <n>]
  --chain              app-chain label covered by the Poros adapter registry (today: unichain)
  --tokenIn/--tokenOut UPPER venue symbols (uniswap-v3 on unichain today: USDC, WETH)
  --amountIn           positive integer in tokenIn base units
  --block              optional expected anchor (advisory cross-check, not a pin)
exit codes: 0 route | no_route (verified absence); 1 unknown; 2 usage/config error`;

/** BigInt-safe JSON: bigint values serialize as strings (the wire carries
 *  integers; never floats). */
const bigintReplacer = (_key: string, value: unknown): unknown =>
  typeof value === "bigint" ? value.toString() : value;

function fail(message: string, code: number): never {
  console.error(`[poros-probe] ${message}`);
  process.exit(code);
}

interface ProbeArgs {
  chain: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  expectedBlock?: number;
}

function parseArgs(argv: string[]): ProbeArgs | null {
  const flags: Record<string, "chain" | "tokenIn" | "tokenOut" | "amountIn"> = {
    "--chain": "chain",
    "--tokenIn": "tokenIn",
    "--tokenOut": "tokenOut",
    "--amountIn": "amountIn",
  };
  const values: Partial<Record<"chain" | "tokenIn" | "tokenOut" | "amountIn", string>> = {};
  let expectedBlock: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = i + 1 < argv.length ? argv[i + 1] : undefined;
    if (arg === "--block") {
      if (next === undefined || !/^\d+$/.test(next)) return null;
      expectedBlock = Number(next);
      i += 1;
      continue;
    }
    const key = flags[arg];
    if (key) {
      if (next === undefined || next.startsWith("--")) return null;
      values[key] = next;
      i += 1;
      continue;
    }
    return null; // unknown flag — usage error, never a guessed probe
  }
  const { chain, tokenIn, tokenOut, amountIn } = values;
  if (!chain || !tokenIn || !tokenOut || !amountIn) return null;
  return { chain, tokenIn, tokenOut, amountIn, expectedBlock };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return;
  }

  const args = parseArgs(argv);
  if (!args) fail(`invalid arguments\n${USAGE}`, 2);

  if (!/^\d+$/.test(args.amountIn) || BigInt(args.amountIn) <= 0n) {
    fail(`--amountIn must be a positive integer in tokenIn base units (got "${args.amountIn}")`, 2);
  }
  const amountInRaw = BigInt(args.amountIn);

  // Runtime guard BEFORE the cast: an uncovered chain is a usage error for
  // this tool (the QUOTE path treats coverage gaps as conclusive absence —
  // §7 — but a typo'd --chain must not masquerade as a verified negative).
  const chainId = args.chain as ChainId;
  if (!porosCoversChain(chainId)) {
    fail(
      `chain "${args.chain}" is not covered by the Poros adapter registry — covered chains are listed in CHAIN_CONFIGS (src/lib/server/poros/uniswap-v3.ts)`,
      2,
    );
  }

  const base = {
    tool: "poros-probe",
    capturedAt: new Date().toISOString(),
    args: {
      chain: args.chain,
      tokenIn: args.tokenIn,
      tokenOut: args.tokenOut,
      amountInRaw,
      ...(args.expectedBlock !== undefined ? { expectedBlock: args.expectedBlock } : {}),
    },
  };

  try {
    const route = await findPorosRoute({
      chainId,
      tokenIn: args.tokenIn,
      tokenOut: args.tokenOut,
      amountInRaw,
    });

    if (route === null) {
      // VERIFIED absence — never laundered from a transport fault (§7).
      console.log(
        JSON.stringify(
          {
            ...base,
            outcome: "no_route" as const,
            notes: [
              "VERIFIED absence — every probed tier answered on-chain (no_pool / zero_liquidity / verified revert / amountOut 0), or the pair is not covered by the adapter (conclusive at zero probes)",
            ],
          },
          bigintReplacer,
          2,
        ),
      );
      console.error("[poros-probe] outcome=no_route (verified absence)");
      return; // exit 0
    }

    // Advisory expected-anchor cross-check (§8 chunk 3) — report, never gate.
    const anchorCheck =
      args.expectedBlock !== undefined
        ? {
            expectedBlock: args.expectedBlock,
            actualBlock: route.blockNumber,
            match: route.blockNumber === args.expectedBlock,
          }
        : undefined;
    if (anchorCheck && !anchorCheck.match) {
      console.error(
        `[poros-probe] WARNING: anchor mismatch — route pinned to block ${route.blockNumber}, expected ${args.expectedBlock} (advisory; see change-list §8 chunk 3)`,
      );
    }

    console.log(
      JSON.stringify(
        {
          ...base,
          outcome: "route" as const,
          route,
          ...(anchorCheck !== undefined ? { anchorCheck } : {}),
          notes: [
            "probes[] pinned to route.blockNumber — re-running the probes at that block must reproduce the evidence (§7)",
            ...(route.degraded
              ? [
                  "degraded: true — best-pool comparison incomplete; the unreachable tier is NAMED in probes[] (honest-but-partial, §7)",
                ]
              : []),
          ],
        },
        bigintReplacer,
        2,
      ),
    );
    console.error(
      `[poros-probe] outcome=route anchor=${route.blockNumber} probes=${route.probes.length} degraded=${route.degraded} pool=${route.poolAddress ?? "none"} feeTierBps=${route.feeTierBps ?? "unknown"}`,
    );
    return; // exit 0
  } catch (err) {
    const unknown =
      err instanceof UpstreamUnreachableError
        ? { stage: err.stage, detail: err.detail, venueChainIdNumeric: err.venueChainIdNumeric }
        : {
            // findPorosRoute wraps unexpected adapter faults into
            // UpstreamUnreachableError (poros/router.ts); this branch is a
            // defensive guard, not a reachable path by contract.
            stage: "cli",
            detail: `unexpected fault escaped findPorosRoute: ${err instanceof Error ? err.message : String(err)}`,
            venueChainIdNumeric: null,
          };
    console.log(
      JSON.stringify(
        {
          ...base,
          outcome: "unknown" as const,
          unknown,
          notes: [
            "result UNKNOWN — venue upstream unreachable after one same-origin retry; a transport fault never reads as a verified negative (§7)",
          ],
        },
        bigintReplacer,
        2,
      ),
    );
    console.error(`[poros-probe] outcome=unknown stage=${unknown.stage}`);
    process.exit(1);
  }
}

void main();
