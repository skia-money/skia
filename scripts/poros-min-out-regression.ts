#!/usr/bin/env bun
/**
 * poros-min-out-regression.ts — SP-03 minimum-output regression battery
 * (PR #27 round-two review: automated regression tests for the dust edge).
 *
 * The unit is the PURE math module (src/lib/server/poros/min-out.ts) — the
 * exact floor the execution lane authorizes against, not a copy. Exit 0 =
 * every row passes; exit 1 = the battery FAILED (loud per-row output; a
 * regression here re-opens the any-fill-price blocker the SP-03 gate
 * exists to close).
 *
 * The review's 4-row table (ChatGPT round-two, PR #27):
 *   | pinned raw out | slippage | expected minimum | behavior                       |
 *   | 1              | 50 bps   | 0                | REFUSE (zero derived minimum)  |
 *   | 1              | 0 bps    | 1                | accept, subject to other gates |
 *   | 2              | 50 bps   | 1                | positive but economically loose|
 *   | 1,000,000      | 50 bps   | 995,000          | accept                         |
 *
 * Plus the precision sweep the round-two correction demands: for a ONE-raw-
 * unit pinned output, EVERY bps in [1, 500] floors to zero; ONLY bps = 0
 * preserves the minimum (1 raw unit) — the old refusal text ("no tolerance
 * in [0, cap] expresses a non-zero floor") was wrong at exactly 0 bps.
 *
 * Run: bun run poros:min-out-regression
 */
import { hasPositiveDerivedMinimum, minOutFromPinned } from "@/lib/server/poros/min-out";

interface Row {
  name: string;
  pinnedRaw: bigint;
  slippageBps: number;
  expectedMin: bigint;
  expectPositive: boolean;
  note: string;
}

const rows: Row[] = [
  { name: "T1", pinnedRaw: 1n, slippageBps: 50, expectedMin: 0n, expectPositive: false, note: "review row 1: dust at the desk default REFUSES (zero derived minimum)" },
  { name: "T2", pinnedRaw: 1n, slippageBps: 0, expectedMin: 1n, expectPositive: true, note: "review row 2: EXACTLY 0 bps preserves the minimum (the old message was wrong here) — accept, subject to other gates" },
  { name: "T3", pinnedRaw: 2n, slippageBps: 50, expectedMin: 1n, expectPositive: true, note: "review row 3: positive but economically loose (50% effective slippage on a 2-unit output) — motivates minimum trade sizes" },
  { name: "T4", pinnedRaw: 1_000_000n, slippageBps: 50, expectedMin: 995_000n, expectPositive: true, note: "review row 4: normal magnitude, exact BigInt floor" },
];

let failures = 0;
const check = (ok: boolean, label: string, detail: string): void => {
  if (ok) {
    console.log(`  PASS ${label} — ${detail}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${label} — ${detail}`);
  }
};

console.log("poros-min-out-regression — SP-03 minimum-output dust-edge battery (pure module: src/lib/server/poros/min-out.ts)\n");

for (const r of rows) {
  const min = minOutFromPinned(r.pinnedRaw, r.slippageBps);
  const pos = hasPositiveDerivedMinimum(r.pinnedRaw, r.slippageBps);
  check(min === r.expectedMin, `${r.name} minOut`, `pinned ${r.pinnedRaw.toString()} @ ${r.slippageBps} bps -> ${min.toString()} (expected ${r.expectedMin.toString()})`);
  check(pos === r.expectPositive, `${r.name} positivity`, `hasPositiveDerivedMinimum -> ${pos} (expected ${r.expectPositive}) — ${r.note}`);
}

// Precision sweep (round-two correction): ONE-raw-unit pinned output.
console.log("\nsweep: pinned = 1 raw unit, bps 0..500");
let sweepFail = 0;
for (let bps = 0; bps <= 500; bps++) {
  const min = minOutFromPinned(1n, bps);
  const expected = bps === 0 ? 1n : 0n;
  if (min !== expected) {
    sweepFail += 1;
    console.error(`  FAIL sweep bps=${bps}: min ${min.toString()} != expected ${expected.toString()}`);
  }
}
check(sweepFail === 0, "T5 sweep", "every tolerance ABOVE 0 bps floors a one-raw-unit output to zero; ONLY 0 bps preserves it (min = 1) — the precise statement the refusal text must carry");

// Positivity boundary per bps (row 3's lesson): the smallest pinned output
// that survives a given bps is exactly ceil(10_000 / (10_000 − bps)).
console.log("\nsweep: minimum viable pinned output per bps (min > 0 boundary)");
let boundaryFail = 0;
for (let bps = 1; bps <= 500; bps++) {
  const denom = 10_000 - bps;
  const smallestViable = BigInt(Math.ceil(10_000 / denom));
  if (!hasPositiveDerivedMinimum(smallestViable, bps)) {
    boundaryFail += 1;
    console.error(`  FAIL boundary bps=${bps}: smallest viable ${smallestViable.toString()} should floor positive`);
  }
  const below = smallestViable - 1n;
  if (below >= 1n && hasPositiveDerivedMinimum(below, bps)) {
    boundaryFail += 1;
    console.error(`  FAIL boundary bps=${bps}: ${below.toString()} (smallest viable − 1) should floor to zero`);
  }
}
check(boundaryFail === 0, "T6 boundary", "for every bps the positivity boundary is exactly ceil(10_000 / (10_000 − bps)) — rounding down can make EFFECTIVE slippage far larger than nominal for very small raw amounts (the minimum-trade-size motivation)");

// The floor never exceeds the pinned output (a minimum above pinned is
// nonsense; the tolerance only ever reduces).
let upperFail = 0;
for (const pinned of [1n, 2n, 9_999n, 10_000n, 1_000_000n, 10n ** 24n]) {
  for (let bps = 0; bps <= 500; bps += 50) {
    if (minOutFromPinned(pinned, bps) > pinned) upperFail += 1;
  }
}
check(upperFail === 0, "T7 monotone", "minOutFromPinned(pinned, bps) <= pinned across the sampled space — the floor only ever tightens");

const total = failures + sweepFail + boundaryFail + upperFail;
console.log(`\n${total === 0 ? "ALL CHECKS PASSED" : "BATTERY FAILED"} (${total} failure(s))`);
process.exit(total === 0 ? 0 : 1);
