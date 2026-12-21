/**
 * poros/min-out.ts — the SP-03 minimum-output math, extracted PURE (PR #27
 * round-two review): no imports, no env, no DB — the exact BigInt integer
 * floor the execution lane (execute.ts) authorizes against, isolated so the
 * regression battery (scripts/poros-min-out-regression.ts) tests the REAL
 * math the lane uses, never a copy of it.
 *
 * minOut = floor(pinned · (10_000 − bps) / 10_000) — BigInt-exact; truncating
 * integer division on non-negative BigInt operands IS the deterministic
 * round-down (the SP-05 law: no float anywhere on the authorization path).
 * bps is bounded < 10_000 by the caller (cap 500 in execute.ts), so the
 * factor is always positive.
 *
 * Positivity contract (PR #19 review edge; round-two-precise):
 *   - for a pinned output of 1 raw unit, EVERY tolerance above 0 bps floors
 *     the minimum to 0 (0.9999… → 0 at 50 bps);
 *   - ONLY 0 bps preserves it (the minimum stays the pinned unit itself) —
 *     the old refusal text ("no tolerance in [0, cap] expresses a non-zero
 *     floor") was mathematically wrong at exactly 0 bps and is corrected in
 *     execute.ts's zeroDerivedMinimum + the battery;
 *   - 0 bps is the TIGHTEST possible tolerance (it demands the exact pinned
 *     unit, zero slippage room), not a remedy for the dust magnitude — the
 *     honest remedy is a fresh quote with a larger pinned output;
 *   - the smallest pinned output that survives a given bps is
 *     ceil(10_000 / (10_000 − bps)) — rounding down can make the EFFECTIVE
 *     slippage far larger than the nominal tolerance for very small raw
 *     amounts (the minimum-trade-size motivation, review table row 3).
 *
 * The execution lane refuses a derived zero minimum fail-closed
 * (QUOTE_NOT_EXECUTABLE, retryable re-quote) AFTER the gate stack and
 * BEFORE the idempotency claim — a refused request burns no key.
 */

/** Slippage denominator: 10_000 bps = 100%. */
export const BPS_DENOMINATOR = 10_000n;

/** The minimum-output floor: floor(pinned · (10_000 − bps) / 10_000). */
export function minOutFromPinned(amountOutRaw: bigint, slippageBps: number): bigint {
  return (amountOutRaw * (BPS_DENOMINATOR - BigInt(slippageBps))) / BPS_DENOMINATOR;
}

/** The positivity predicate the execution lane enforces (Step 4.5): a DERIVED
 *  minimum of 0 refuses — the pinned value alone being positive is not
 *  enough. Kept next to the math so the guard and the floor cannot drift. */
export function hasPositiveDerivedMinimum(amountOutRaw: bigint, slippageBps: number): boolean {
  return minOutFromPinned(amountOutRaw, slippageBps) > 0n;
}
