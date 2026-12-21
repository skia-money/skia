/**
 * poros/execute.ts — the F-304 EXECUTION lane (chunk 5 part 2, 2026-12-09).
 *
 * Scoping: docs/ops/poros-f304-scoping.md (chunk 5 part 1). The quote lane is
 * live and honest (F-303); this module executes a STORED venue-route row
 * through the API — the relayer submits the venue swap (change-list §5 first
 * bullet) — under the three acceptance criteria, in this order:
 *
 *   AC-F304-c idempotency FIRST for replays: a stored outcome is returned
 *   verbatim and NEVER re-executed (a replay of an UNKNOWN submission is
 *   reconciled — receipt first, then nonce — never blind-resubmitted;
 *   SetPay's double-execution rule, §7). The key binds the QUOTE (a reused
 *   requestId across two quotes names two attempts), and the row is CLAIMED
 *   before submission — the unique constraint is the once-only gate for
 *   concurrent same-key requests (red-team hardening, 2026-12-10).
 *
 *   QUOTE_EXPIRED TTL gate BEFORE the anchor gate: the quote's wall-clock
 *   expiry refuses this path exactly as it refuses commit — the anchor
 *   gate's seconds axis is a freshness policy, never a de-facto TTL
 *   (red-team hardening, 2026-12-10).
 *
 *   AC-F304-a anchor freshness: the venue head is re-read at execution and the
 *   stored anchor's lag is measured on BOTH axes — blocks (head −
 *   route.blockNumber; the reorg-depth axis the clock cannot see) and seconds
 *   (now − quote createdAt; the axis that catches what a fast block cadence
 *   over-trusts). EITHER axis over its per-chain threshold refuses with the
 *   NEW retryable ANCHOR_STALE (503), naming both readings, and requires a
 *   re-quote. Distinct from QUOTE_EXPIRED (wall-clock commit deadline, live),
 *   NO_ROUTE (verified absence, live) and UPSTREAM_UNREACHABLE (venue UNKNOWN,
 *   live) — all §7 of the change list.
 *
 *   AC-F304-b degraded ceiling: when the stored route is degraded, the
 *   execution notional must be within the FIXED DUST BOUND
 *   (POROS_DEGRADED_CEILING_USD, default 10) computed from the quote's OWN
 *   quoted amounts (the stable leg prices the pair — no second price feed is
 *   introduced). A NON-degraded quote for the same (chain, tokenIn, tokenOut)
 *   lifts the ceiling (§8 recorded decision). The ceiling gates EXECUTION
 *   AUTHORIZATION only — never quote issuance (§8 scope bullet).
 *
 *   SP-05 (notional hygiene, 2026-12-18): the ceiling comparison is INTEGER
 *   base units end to end — the stable leg's RAW venue-side base units (exact
 *   BigInt) against the ceiling converted by pure string math with
 *   deterministic ROUND-DOWN truncation. No Number() float touches the
 *   authorization path (the §10 recorded hygiene debt, closed).
 *
 * Posture (all DESIGN INTENT, per the scoping):
 *   - The endpoint ships gated OFF (POROS_EXECUTE_ENABLED) — enablement is
 *     operator-gated on the funded desk run (scoping §8); the economics
 *     decision is recorded in scoping §7 (2026-12-10).
 *   - The Anvil dev relayer key refuses on the venue path (fail-closed,
 *     mirroring the dev-key-on-public-settlement-net refusal in
 *     order-crypto.ts — that guard keys off the SETTLEMENT network setting
 *     and does not cover the venue chain).
 *   - Venue-side inventory/allowance for SwapRouter02 is checked BEFORE
 *     submission (the funded-desk-run prerequisite, scoping §8) and refuses
 *     RELAYER_INVENTORY when unprovisioned — never signed blind.
 *   - SP-03 / MG1-5 (2026-12-19): amountOutMinimum is computed from the
 *     quote's OWN pinned amountOutRaw — floor(amountOutRaw · (10_000 − bps) /
 *     10_000), BigInt-exact, no second price feed — with the applied policy
 *     recorded in the evidence pack (slippageGate, MG1-8). Desk policy =
 *     POROS_SLIPPAGE_BPS, else 50 bps: it is BOTH the default (omitted
 *     override) AND the caller-override ceiling — tighten-only (SP-03b,
 *     Gemini post-merge audit): an override may never exceed the stated
 *     desk tolerance, so the 500 constant is the env's own validation cap,
 *     never a caller-reachable loosening window; out-of-range values are
 *     refused, never clamped.
 *   - SP-03 edge (PR #19 review): the floor is INTEGER division, so a dust
 *     pinned output (1 raw unit at any bps > 0) floors the DERIVED
 *     amountOutMinimum to ZERO — silently re-opening the any-fill-price
 *     blocker the gate exists to close. The derived minimum is
 *     positivity-checked AFTER the gate stack and BEFORE the idempotency
 *     claim (a refused request burns no key): minimum 0 refuses
 *     QUOTE_NOT_EXECUTABLE with a re-quote remedy — precisely (round-two
 *     correction): every tolerance ABOVE 0 bps floors a one-raw-unit
 *     output to zero; ONLY exactly 0 bps preserves the minimum (it stays
 *     the pinned unit itself) — the tightest possible tolerance, not a
 *     remedy for the dust magnitude.
 *   - SP-03b replay discipline (Gemini post-merge audit, condition 2): a
 *     replay is answered from the STORED row and never re-gated
 *     (AC-F304-c), so a re-presented slippageBps override — even a
 *     different or malformed one — cannot change execution. When a
 *     re-presentation carries an override that DIFFERS from the stored
 *     slippageGate.slippageBpsApplied, the answer gains an additive
 *     replaySlippageOverride note (presented vs applied); the stored
 *     evidence is never rewritten.
 *   - A transport fault AFTER a hash was observed (or before one was) is an
 *     UNKNOWN outcome: stored under the idempotency key with the submission
 *     nonce, answered UPSTREAM_UNREACHABLE (retryable), resolved by
 *     reconciliation — NEVER by a second submission.
 *
 * Nothing here touches commit/reveal (the rail keeps declining venue routes,
 * §5 second bullet) and no new on-chain surface is introduced (the swap
 * targets the EXISTING public SwapRouter02 pinned in the adapter config).
 */
import { Prisma } from "@prisma/client";
import { createWalletClient, defineChain, http, parseAbi, type Chain, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { db } from "@/lib/db";
import { ChainError } from "@/lib/server/chain/errors";
import { isDevRelayerKey, relayerAccount, relayerAddress } from "@/lib/server/order-crypto";
import { newId, sha256Hex } from "@/lib/server/ids";
import {
  venueExecutionConfig,
  venuePublicClient,
} from "@/lib/server/poros/uniswap-v3";
import { minOutFromPinned } from "@/lib/server/poros/min-out";
import { porosTokenDecimals } from "@/lib/server/poros/router";
import { fromBaseUnits, isValidDecimalAmount, toBaseUnits, truncateToDecimals } from "@/lib/server/quote-math";
import type { ChainId } from "@/lib/wallet-types";

/** SwapRouter02 exact-input (SwapRouter02 interface — no deadline parameter;
 *  deadline enforcement is not part of this round's design intent). */
const ROUTER_ABI = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
]);
const ERC20_ABI = parseAbi([
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
]);

/** Symbols whose stored amount IS a USD notional (the stable leg prices the
 *  pair from the quote's OWN amounts — scoping §5, no second price feed).
 *  A pair without a stable leg cannot be ceiling-evaluated and refuses
 *  fail-closed rather than fetching an external price. */
const USD_REFERENCE_SYMBOLS = ["USDC", "USDT", "DAI"];

/** Unichain fee-tier bps → SwapRouter02 fee units (hundredths of a bip). */
function bpsToFeeUnits(bps: number): number {
  return bps * 100;
}

/** SP-05 (notional hygiene): the AC-F304-b ceiling is INTEGER base units end
 *  to end — the stable leg's RAW venue-side base units (exact BigInt, zero
 *  float) against the ceiling converted to the SAME units by pure string math
 *  (toBaseUnits) with deterministic ROUND-DOWN truncation at the leg's
 *  decimals: a ceiling may under-authorize by a sub-unit dust margin, never
 *  over-authorize. The old Number() float read of the stored DECIMAL strings
 *  (usdNotionalFromQuote + degradedCeilingUsd) was nil at dust scale but
 *  non-deterministic for large/precise strings (IEEE-754 round-trip) — the
 *  hygiene debt recorded in poros-fallback-change-list.md §10, now closed. */

/** Degraded-evidence ceiling in the stable leg's OWN base units (AC-F304-b).
 *  Default 10 per scoping §5; a malformed or non-positive override falls back
 *  to the recorded default (decimal-STRING law — the same isValidDecimalAmount
 *  predicate every surface validates amounts against; "1e1"-style floats and
 *  JSON-number semantics are refused, never parsed). */
function degradedCeilingUnits(decimals: number): bigint {
  // truncateToDecimals FIRST (explicit round-down): the ceiling may bind at
  // sub-unit dust — under-authorize, never over (the recorded semantics) —
  // while the strict parser behind it still refuses any shape it cannot
  // represent exactly.
  const fallback = () => BigInt(toBaseUnits(truncateToDecimals("10", decimals), decimals));
  const raw = (process.env.POROS_DEGRADED_CEILING_USD ?? "10").trim();
  if (!isValidDecimalAmount(raw)) return fallback();
  return BigInt(toBaseUnits(truncateToDecimals(raw, decimals), decimals));
}

/** ─── SP-03 / MG1-5: the fallback lane's slippage gate (2026-12-19) ─────
 *
 *  The Poros fallback lane submits exactInputSingle through SwapRouter02.
 *  Until now it sent amountOutMinimum: 0n — the recorded mainnet execution
 *  blocker: a zero minimum authorizes ANY fill price, bounded only by the
 *  anchor gate's freshness windows. SP-03 closes it with a policy computed
 *  from the quote's OWN pinned amountOutRaw (no second price feed — the
 *  same discipline as the AC-F304-b ceiling):
 *
 *    amountOutMinimum = floor(amountOutRaw · (10_000 − bps) / 10_000)
 *
 *  BigInt-exact; integer division on non-negative BigInt operands IS the
 *  deterministic round-down — no tolerance, no float on the authorization
 *  path (the SP-05 law).
 *
 *  PR #19 review edge: that round-down can land on 0 for a DUST pinned
 *  output (1 raw unit at any bps > 0) — the pinned value alone being
 *  positive is not enough; a DERIVED zero minimum is refused fail-closed
 *  after the gate stack and before the idempotency claim.
 *
 *  Policy surface (tighten-only override — SP-03b, Gemini post-merge audit):
 *    - Desk policy: POROS_SLIPPAGE_BPS, else SLIPPAGE_BPS_DEFAULT (50 bps).
 *      ONE knob, TWO roles: it is the DEFAULT applied when the caller omits
 *      the override AND the CEILING the caller may never exceed. The env is
 *      INTEGER-VALIDATED within [0, SLIPPAGE_BPS_CAP]: a malformed
 *      (fractional, negative, over-cap) env value refuses fail-closed 501
 *      NOT_IMPLEMENTED — an unstated or unparseable policy is never guessed
 *      (the anchor-policy precedent; the MIN_SPREAD_BPS lesson: a
 *      fractional override must not explode inside the math).
 *    - Caller override slippageBps (optional request field): TIGHTEN-ONLY —
 *      any integer in [0, desk policy]. Loosening beyond the desk tolerance
 *      (up to and including the 500 constant) requires an explicit operator
 *      env change, never a silent code default (the Gemini unblock
 *      condition: POROS_SLIPPAGE_BPS=25 must not be bypassable by a
 *      slippageBps: 500 request). Anything outside [0, desk policy] —
 *      fractional, negative, over-cap — is REFUSED 400 INVALID_PARAM
 *      (non-retryable), never clamped: the server does not rewrite a
 *      stated tolerance (the SP-05 rejection law), and the policy cannot
 *      be bypassed by submitting a larger tolerance.
 *    - Replay law (SP-03b): the early-replay path returns the STORED row
 *      BEFORE any re-gating (AC-F304-c), so a replayed override — different
 *      or even malformed — is never applied; it is only ANNOTATED when it
 *      differs from the stored slippageGate.slippageBpsApplied
 *      (replaySlippageOverride on the answer, stored row untouched).
 *    - The value law lives in this service layer so every surface inherits
 *      it through the route (the SP-05 choke placement). The MCP mini-
 *      service and SDK 0.4.2 have no execute surface today — they ride the
 *      desk default.
 *
 *  MG1-8 evidence: slippageGate rides the evidence pack alongside
 *  anchorGate on EVERY stored body (claim, unknown, pending, confirmed,
 *  failed) carrying slippageBpsApplied + amountOutMinimumRaw +
 *  pinnedAmountOutRaw, so a reviewer can recompute why a fill at the
 *  achieved price was allowed. */
const SLIPPAGE_BPS_DEFAULT = 50;
const SLIPPAGE_BPS_CAP = 500;

/** The pinned venue-side amountOut as an exact positive BigInt. The stored
 *  payload is venue-authored (QuoterV2's raw uint256), so a value that is
 *  not a canonical positive integer string is a payload-integrity violation,
 *  not caller input — refused fail-closed. Zero is refused for the same
 *  reason: minOut 0 would silently re-open the blocker this gate closes. */
function pinnedAmountOutRaw(payload: PorosRoutePayload): bigint {
  const raw = payload.amountOutRaw;
  if (!/^\d+$/.test(raw) || BigInt(raw) === 0n) {
    throw new ChainError(
      400,
      "QUOTE_NOT_EXECUTABLE",
      `Quote's stored venue amountOutRaw "${raw}" is not a canonical positive integer — payload integrity violation; refusing fail-closed rather than deriving amountOutMinimum from a corrupt or empty pinned value (SP-03/MG1-5).`,
      false
    );
  }
  return BigInt(raw);
}

/** 501 for a misconfigured desk policy (fail-closed under an unstated
 *  policy — the anchor-gate precedent). */
function unstatedSlippagePolicy(raw: string): ChainError {
  return new ChainError(
    501,
    "NOT_IMPLEMENTED",
    `POROS_SLIPPAGE_BPS "${raw}" is not a canonical integer in [0, ${SLIPPAGE_BPS_CAP}] — the slippage policy is misconfigured and execution refuses fail-closed under an unstated policy. Fix the env value or unset it for the ${SLIPPAGE_BPS_DEFAULT}-bps desk default.`,
    false
  );
}

/** Desk-default bps: POROS_SLIPPAGE_BPS (canonical integer string within
 *  [0, SLIPPAGE_BPS_CAP]) else SLIPPAGE_BPS_DEFAULT. */
function deskSlippageBps(): number {
  const raw = (process.env.POROS_SLIPPAGE_BPS ?? "").trim();
  if (raw === "") return SLIPPAGE_BPS_DEFAULT;
  if (!/^\d+$/.test(raw)) throw unstatedSlippagePolicy(raw);
  const v = BigInt(raw);
  if (v > BigInt(SLIPPAGE_BPS_CAP)) throw unstatedSlippagePolicy(raw);
  return Number(v);
}

/** 400 for a caller override outside the enforceable policy. The ceiling is
 *  the DESK POLICY (SP-03b) — tighten-only relative to POROS_SLIPPAGE_BPS,
 *  never the raw SLIPPAGE_BPS_CAP constant. */
function refusedSlippageOverride(submitted: unknown, deskBps: number): ChainError {
  return new ChainError(
    400,
    "INVALID_PARAM",
    `slippageBps ${JSON.stringify(submitted) ?? "unknown"} is outside the enforceable policy: an integer in [0, ${deskBps}] — tighten-only relative to the desk policy (POROS_SLIPPAGE_BPS, else ${SLIPPAGE_BPS_DEFAULT}); loosening beyond the desk tolerance requires an explicit operator env change (SP-03b). Out-of-policy values are REFUSED, never clamped (a caller cannot bypass the ceiling by submitting a bigger tolerance). Omit the field to ride the desk policy exactly.`,
    false
  );
}

/** Resolve the effective bps for this execution: the caller's override when
 *  one was submitted, else the desk policy (POROS_SLIPPAGE_BPS, else 50).
 *  SP-03b (Gemini post-merge audit, condition 1): the desk policy is BOTH
 *  the default AND the override ceiling — TIGHTEN-ONLY. A caller may never
 *  loosen beyond the stated desk tolerance; SLIPPAGE_BPS_CAP bounds the
 *  env's own validation, and a looser tolerance is reachable only by the
 *  operator setting the env explicitly (an explicit policy/config change,
 *  never a silent code default). Accepts a JSON number or a decimal-digit
 *  string (surfaces differ in how they carry integers); the VALUE law is
 *  identical. */
function effectiveSlippageBps(callerOverride: number | string | undefined): number {
  const deskBps = deskSlippageBps();
  if (callerOverride === undefined) return deskBps;
  if (typeof callerOverride === "number") {
    if (!Number.isSafeInteger(callerOverride) || callerOverride < 0 || callerOverride > deskBps) {
      throw refusedSlippageOverride(callerOverride, deskBps);
    }
    return callerOverride;
  }
  const raw = callerOverride.trim();
  if (!/^\d+$/.test(raw)) throw refusedSlippageOverride(callerOverride, deskBps);
  const v = BigInt(raw);
  if (v > BigInt(deskBps)) throw refusedSlippageOverride(callerOverride, deskBps);
  return Number(v);
}

/** minOut math note (round-two): minOutFromPinned =
 *  floor(pinned · (10_000 − bps) / 10_000) lives in
 *  src/lib/server/poros/min-out.ts — the PURE module: the execution lane
 *  imports the exact floor it authorizes against, and the regression battery
 *  (scripts/poros-min-out-regression.ts) tests that same module, never a
 *  copy. bps is guaranteed < 10_000 by construction (cap 500), so the factor
 *  is always positive; truncating integer division on non-negative operands
 *  is the deterministic ROUND-DOWN. PR #19 review edge: that round-down CAN
 *  land on 0 when the pinned output is smaller than the bps granularity (1
 *  raw unit at any bps > 0 floors to 0) — the positivity refusal lives HERE
 *  (Step 4.5), fail-closed before the idempotency claim. */

/** 400 for a DERIVED zero minimum (PR #19 review edge): the integer floor
 *  rounds a dust pinned output down to 0 — e.g. amountOutRaw 1 at any
 *  bps > 0 floors 0.9999… to 0. A zero minimum authorizes ANY fill price
 *  (the exact blocker the SP-03 gate closes), so the derived value is
 *  refused fail-closed. Mathematically precise (round-two correction): for
 *  a one-raw-unit pinned output, EVERY tolerance above 0 bps floors the
 *  minimum to zero; ONLY exactly 0 bps preserves it (the minimum stays the
 *  pinned unit itself) — and 0 bps is the TIGHTEST possible tolerance
 *  (demanding the exact pinned unit, zero slippage room), not a remedy for
 *  the dust magnitude. The honest remedy is a fresh quote with a larger
 *  pinned output, hence retryable=true (the QUOTE_EXPIRED precedent:
 *  re-quote is the recovery path). */
function zeroDerivedMinimum(quoteId: string, pinnedRaw: bigint, appliedBps: number): ChainError {
  return new ChainError(
    400,
    "QUOTE_NOT_EXECUTABLE",
    `Quote ${quoteId} derives amountOutMinimum 0 from its pinned amountOutRaw ${pinnedRaw.toString()} at ${appliedBps} bps — the integer floor rounded a dust output to zero, and a zero minimum authorizes any fill price (the blocker the SP-03 gate closes). The math, precisely: for a one-raw-unit pinned output, every tolerance above 0 bps floors to zero; only exactly 0 bps preserves the minimum (it stays the pinned unit itself) — and 0 bps is the TIGHTEST possible tolerance (demanding the exact pinned unit, zero slippage room), not a remedy for the dust magnitude. The remedy is a fresh quote with a larger pinned output, hence retryable=true (the QUOTE_EXPIRED precedent: re-quote is the recovery path).`,
    true
  );
}

/** The stored venue-route payload (quote-service.ts `routePayload`, §2). */
interface PorosRoutePayload {
  poros: true;
  adapter: string;
  venueChainIdNumeric: number;
  poolAddress: string | null;
  feeTierBps: number | null;
  tokenInAddress: string;
  tokenOutAddress: string;
  amountInRaw: string;
  amountOutRaw: string;
  blockNumber: number;
  degraded: boolean;
  probes: unknown[];
}

export interface ExecuteVenueRouteParams {
  quoteId: string;
  recipient: string;
  requestId: string;
  /** SP-03 / MG1-5 optional caller override: slippage tolerance in bps for
   *  the fallback lane's amountOutMinimum. Integer in [0, desk policy]
   *  (number or digit string; SP-03b: the desk policy — POROS_SLIPPAGE_BPS,
   *  else 50 — is BOTH the default and the ceiling, tighten-only; loosening
   *  beyond it requires an explicit operator env change). Anything outside
   *  is refused INVALID_PARAM, never clamped. Omitted → the desk policy
   *  exactly. On a REPLAY, a presented override is never re-applied
   *  (AC-F304-c) — it is annotated when it differs from the stored
   *  slippageGate.slippageBpsApplied (replaySlippageOverride, SP-03b). */
  slippageBps?: number | string;
}

/** What the route answers: httpStatus + the exact body (the body is what gets
 *  stored under the idempotency key and replayed verbatim). */
export interface ExecuteAnswer {
  httpStatus: number;
  body: Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function venueChain(cfg: { venueChainIdNumeric: number; rpcUrl: string; nativeSymbol: string }): Chain {
  return defineChain({
    id: cfg.venueChainIdNumeric,
    name: `poros-venue-${cfg.venueChainIdNumeric}`,
    nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: [cfg.rpcUrl] } },
    testnet: true,
  });
}

/** Receipt-or-null with a bounded window: null means UNKNOWN (not mined within
 *  the window) — never a verified negative. */
async function awaitReceipt(
  client: PublicClient,
  hash: string,
  timeoutMs: number
): Promise<{ status: "success" | "reverted"; blockNumber: number } | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const receipt = await client.getTransactionReceipt({ hash: hash as `0x${string}` });
      return {
        status: receipt.status === "success" ? "success" : "reverted",
        blockNumber: Number(receipt.blockNumber),
      };
    } catch {
      await sleep(2_000);
    }
  }
  return null;
}

/** Parse + validate the stored row into a venue-route payload. Anything that
 *  is not a venue-route row is refused — one path per quote kind, the mirror
 *  of the rail's structural decline (§5 second bullet). */
function loadVenueRoutePayload(row: {
  id: string;
  chainId: string;
  tokenIn: string;
  tokenOut: string;
  unsignedIntent: string;
}): PorosRoutePayload {
  const refuse = (why: string): ChainError =>
    new ChainError(
      400,
      "QUOTE_NOT_EXECUTABLE",
      `Quote ${row.id} is not executable through the Poros execution path: ${why} The execute path accepts ONLY stored venue-route rows (the poros: true payload); relayer-signed quotes are refused — one path per quote kind.`,
      false
    );
  if (!row.unsignedIntent) throw refuse("no stored route payload");
  let payload: PorosRoutePayload;
  try {
    payload = JSON.parse(row.unsignedIntent) as PorosRoutePayload;
  } catch {
    throw refuse("stored payload is not a Poros route payload");
  }
  if (payload.poros !== true) {
    // Covers relayer-signed orders explicitly: a signed UnsignedIntent has no
    // poros marker — it belongs to the commit/reveal rail, not here.
    throw refuse("payload is a relayer-signed order, not a venue route");
  }
  if (
    typeof payload.venueChainIdNumeric !== "number" ||
    typeof payload.tokenInAddress !== "string" ||
    typeof payload.tokenOutAddress !== "string" ||
    typeof payload.amountInRaw !== "string" ||
    typeof payload.amountOutRaw !== "string" ||
    typeof payload.blockNumber !== "number" ||
    typeof payload.degraded !== "boolean" ||
    !Array.isArray(payload.probes)
  ) {
    throw refuse("stored route payload is incomplete or malformed");
  }
  return payload;
}

/** USD notional from the quote's OWN quoted amounts (scoping §5): the stable
 *  leg of the stored pair prices it — measured as the RAW VENUE-SIDE BASE
 *  UNITS carried in the stored payload (amountInRaw/amountOutRaw — the exact
 *  integers the QuoterV2 read and the swap will submit; SP-05 integer
 *  hygiene). Null when neither leg is a USD-reference stable, the stable
 *  leg's venue decimals are unresolvable (the same porosTokenDecimals table
 *  that priced the raws at quote time), or the stored raw is malformed —
 *  fail-closed; the caller refuses NOT_IMPLEMENTED. */
function stableLegUnits(
  chainId: ChainId,
  tokenIn: string,
  tokenOut: string,
  amountInRaw: string,
  amountOutRaw: string
): { units: bigint; decimals: number } | null {
  const inSym = tokenIn.toUpperCase();
  const outSym = tokenOut.toUpperCase();
  const stable = USD_REFERENCE_SYMBOLS.includes(inSym) ? inSym : USD_REFERENCE_SYMBOLS.includes(outSym) ? outSym : null;
  if (!stable) return null;
  const decimals = porosTokenDecimals(chainId, stable);
  if (decimals === null) return null;
  const raw = inSym === stable ? amountInRaw : amountOutRaw;
  try {
    const units = BigInt(raw);
    return units >= 0n ? { units, decimals } : null;
  } catch {
    return null;
  }
}

/** AC-F304-b lift check: a NON-degraded venue-route quote for the same
 *  (chain, tokenIn, tokenOut) lifts the dust ceiling (§8 recorded decision).
 *  The degraded flag lives inside the stored payload JSON, so the scan is a
 *  bounded recent-rows read + parse (SQLite has no JSON path filter; the take
 *  bound keeps the scan cheap). */
async function ceilingLiftedByCleanQuote(chainId: string, tokenIn: string, tokenOut: string): Promise<boolean> {
  const rows = await db.quote.findMany({
    where: { chainId, tokenIn, tokenOut },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  for (const row of rows) {
    try {
      const payload = JSON.parse(row.unsignedIntent) as { poros?: boolean; degraded?: boolean };
      if (payload.poros === true && payload.degraded === false) return true;
    } catch {
      continue; // non-Poros row (relayer-signed order) — not evidence for the lift
    }
  }
  return false;
}

/**
 * Execute a stored venue-route quote through SwapRouter02 (F-304).
 * Throws ChainError for every refusal (the route maps them 1:1 into the
 * contract error taxonomy); returns { httpStatus, body } for resolved or
 * unknown outcomes. See the module header for the ordering rationale.
 */
export async function executeVenueRoute(params: ExecuteVenueRouteParams): Promise<ExecuteAnswer> {
  // Posture gate FIRST: nothing runs until the operator economics decision
  // (scoping §7) and the funded desk run (scoping §8) land. Fail-closed.
  const executeEnabled = /^(1|true|yes)$/i.test(process.env.POROS_EXECUTE_ENABLED ?? "");
  if (!executeEnabled) {
    throw new ChainError(
      501,
      "NOT_IMPLEMENTED",
      "The F-304 execute path ships gated OFF: the operator economics decision (poros-f304-scoping.md §7) and the funded desk run (§8) are still OPEN. No economics code is decided by this implementation. Set POROS_EXECUTE_ENABLED=1 on an operator-controlled deployment to enable.",
      false
    );
  }
  // Dev-key refusal, venue-side (fail-closed; mirrors order-crypto.ts — its
  // guard keys off the SETTLEMENT network setting and does not cover 1301).
  if (isDevRelayerKey()) {
    throw new ChainError(
      403,
      "FORBIDDEN",
      "REFUSING_DEV_RELAYER_ON_PUBLIC_VENUE_NET: the Poros execution lane refuses the Anvil dev relayer key on a public venue chain. Set SKIA_RELAYER_KEY (the operator relayer key) before enabling execution.",
      false
    );
  }

  // Step 1 — load the stored row; refuse anything that is not a venue-route row.
  const row = await db.quote.findUnique({ where: { id: params.quoteId } });
  if (!row) {
    throw new ChainError(404, "QUOTE_NOT_FOUND", `Quote ${params.quoteId} does not exist.`, false);
  }
  const payload = loadVenueRoutePayload(row);
  const cfg = venueExecutionConfig(row.chainId as ChainId);
  if (!cfg || cfg.venueChainIdNumeric !== payload.venueChainIdNumeric) {
    throw new ChainError(
      400,
      "QUOTE_NOT_EXECUTABLE",
      `Quote ${row.id} routes through venue chain ${payload.venueChainIdNumeric}, which the execution lane does not cover for app chain ${row.chainId}.`,
      false
    );
  }
  if (payload.feeTierBps === null) {
    throw new ChainError(
      400,
      "QUOTE_NOT_EXECUTABLE",
      `Quote ${row.id} carries no pool fee tier — it cannot be submitted through SwapRouter02 exact-input.`,
      false
    );
  }

  const sender = relayerAddress();
  const amountInRaw = BigInt(payload.amountInRaw);
  // AC-F304-c key: sha256(sender + quoteId + recipient + amountInRaw + requestId)
  // (SetPay's pattern, §7; red-team hardening: the QUOTE is bound into the
  // preimage — a reused requestId across two quotes names two attempts, and a
  // replay's stored outcome can only ever be the presented quote's outcome).
  // Delimited concat — deterministic by construction.
  const idempotencyKey = sha256Hex(
    `${sender}:${params.quoteId}:${params.recipient}:${amountInRaw.toString()}:${params.requestId}`
  );

  const client = venuePublicClient(row.chainId as ChainId);
  if (!client) {
    throw new ChainError(
      503,
      "UPSTREAM_UNREACHABLE",
      `Venue client unavailable for ${row.chainId} — the venue lane is UNKNOWN, not a verified refusal; retry with backoff.`,
      true
    );
  }

  const storedRow = await db.porosExecution.findUnique({ where: { idempotencyKey } });

  // AC-F304-c FIRST for replays: a stored outcome is returned verbatim —
  // never re-executed, never re-gated (the gates authorized that submission).
  // SP-03b: the presented override rides along ONLY as a mismatch annotation
  // (replaySlippageOverride) — it is never re-applied on a replay.
  if (storedRow) {
    return replayStoredRow(client, sender, storedRow, params.slippageBps);
  }

  // Step 2 — wall-clock TTL gate (QUOTE_EXPIRED), BEFORE the anchor gate: the
  // anchor gate's seconds axis is a freshness policy, never a de-facto TTL —
  // with the proposed 45s threshold the two coincide, and an operator who
  // later pins a looser lagSeconds must not silently legalize expired quotes
  // (red-team hardening: uniform with the commit path — same code, same
  // field, same re-quote recovery).
  if (row.expiry.getTime() < Date.now()) {
    throw new ChainError(
      400,
      "QUOTE_EXPIRED",
      `Quote ${row.id} expired at ${row.expiry.toISOString()} — a commitment cannot outlive its evidence. Request a fresh quote; a fresh quote re-anchors every probe read.`,
      true
    );
  }

  // Step 3 — AC-F304-a anchor gate (§4).
  const maxLagBlocks = cfg.anchorMaxLagBlocks;
  const maxLagSeconds = cfg.anchorMaxLagSeconds;
  if (!maxLagBlocks || !maxLagSeconds) {
    throw new ChainError(
      501,
      "NOT_IMPLEMENTED",
      `No anchor-freshness policy is pinned for venue chain ${payload.venueChainIdNumeric} (anchorMaxLagBlocks/anchorMaxLagSeconds in the adapter chain config) — execution refuses fail-closed under an unstated staleness policy.`,
      false
    );
  }
  let head: number;
  try {
    head = Number(await client.getBlockNumber());
  } catch (err) {
    throw new ChainError(
      503,
      "UPSTREAM_UNREACHABLE",
      `Venue head read failed during the AC-F304-a gate on ${row.chainId}: ${
        err instanceof Error ? err.message : String(err)
      }. The anchor state is UNKNOWN, not stale — retry with backoff.`,
      true
    );
  }
  const lagBlocks = head - payload.blockNumber;
  const lagSeconds = Math.floor((Date.now() - row.createdAt.getTime()) / 1000);
  if (lagBlocks < 0 || lagBlocks > maxLagBlocks || lagSeconds > maxLagSeconds) {
    throw new ChainError(
      503,
      "ANCHOR_STALE",
      `Anchor stale for quote ${row.id}: venue head ${head} vs anchor block ${payload.blockNumber} (lagBlocks ${lagBlocks}, max ${maxLagBlocks}); quote age ${lagSeconds}s (max ${maxLagSeconds}s) on ${row.chainId}.${
        lagBlocks < 0 ? " NOTE: the venue head went BACKWARD past the anchor — possible reorg across the anchor; treat the stored evidence as superseded." : ""
      } Re-quote required: a fresh quote re-anchors every probe read.`,
      true
    );
  }

  // Step 4 — AC-F304-b ceiling gate, degraded routes only (§5). SP-05: the
  // comparison is INTEGER base units end to end — the stable leg's raw
  // venue-side base units (exact BigInt) against the ceiling converted by
  // pure string math (deterministic ROUND-DOWN) — no float anywhere.
  if (payload.degraded) {
    const lifted = await ceilingLiftedByCleanQuote(row.chainId, row.tokenIn, row.tokenOut);
    if (!lifted) {
      const leg = stableLegUnits(row.chainId as ChainId, row.tokenIn, row.tokenOut, payload.amountInRaw, payload.amountOutRaw);
      if (leg === null) {
        throw new ChainError(
          501,
          "NOT_IMPLEMENTED",
          `Degraded-evidence ceiling cannot be evaluated for ${row.tokenIn} -> ${row.tokenOut} on ${row.chainId}: neither leg is a USD-reference stable (${USD_REFERENCE_SYMBOLS.join(", ")}), or the stable leg's venue decimals/raw units are unresolvable — and no second price feed is introduced (scoping §5). Refusing fail-closed.`,
          false
        );
      }
      const ceilingUnits = degradedCeilingUnits(leg.decimals);
      if (leg.units > ceilingUnits) {
        throw new ChainError(
          400,
          "CEILING_EXCEEDED",
          `Degraded-route execution notional ${leg.units} ${row.tokenIn.toUpperCase()} base units (${fromBaseUnits(leg.units.toString(), leg.decimals)} USD-equivalent) exceeds the dust ceiling ${fromBaseUnits(ceilingUnits.toString(), leg.decimals)} USD-equivalent for ${row.tokenIn} -> ${row.tokenOut} on ${row.chainId}. Reduce the amount, or obtain a NON-degraded quote for the pair — a clean quote lifts the ceiling (§8).`,
          false
        );
      }
    }
  }

  // Step 4.5 — SP-03 / MG1-5 slippage-gate inputs, computed from the quote's
  // OWN pinned amountOutRaw AFTER the TTL/anchor/ceiling gates and BEFORE the
  // idempotency claim: a refused request burns no idempotency key, and the
  // claim/unknown/pending bodies all carry the same authorization inputs
  // (MG1-8). The pinned value is validated here — a corrupt or zero stored
  // amountOutRaw refuses fail-closed before any authorization is derived.
  const pinnedAmountOut = pinnedAmountOutRaw(payload);
  const slippageBps = effectiveSlippageBps(params.slippageBps);
  const amountOutMinimum = minOutFromPinned(pinnedAmountOut, slippageBps);
  // SP-03 edge (PR #19 review): the DERIVED minimum, not just the pinned
  // value, must be positive — the integer floor can land on 0 for a dust
  // pinned output (1 raw unit at any bps > 0 → floor(0.9999…) = 0), and a
  // zero minimum authorizes any fill price. Checked HERE: after the gate
  // stack and BEFORE the idempotency claim (a refused request burns no key)
  // and before any signature.
  if (amountOutMinimum <= 0n) {
    throw zeroDerivedMinimum(row.id, pinnedAmountOut, slippageBps);
  }

  // Step 5 pre-flight — venue-side inventory + SwapRouter02 allowance BEFORE
  // any signature (never sign blind; the funded-desk-run prerequisite, §8).
  const router = cfg.swapRouter02 as `0x${string}`;
  const tokenInAddress = payload.tokenInAddress as `0x${string}`;
  const account = relayerAccount();
  let allowance: bigint;
  let balance: bigint;
  try {
    [allowance, balance] = await Promise.all([
      client.readContract({
        address: tokenInAddress,
        abi: ERC20_ABI,
        functionName: "allowance",
        args: [account.address, router],
      }),
      client.readContract({
        address: tokenInAddress,
        abi: ERC20_ABI,
        functionName: "balanceOf",
        args: [account.address],
      }),
    ]);
  } catch (err) {
    throw new ChainError(
      503,
      "UPSTREAM_UNREACHABLE",
      `Venue inventory/allowance read failed on ${row.chainId}: ${
        err instanceof Error ? err.message : String(err)
      }. The pre-flight state is UNKNOWN — refusing rather than signing blind; retry with backoff.`,
      true
    );
  }
  if (balance < amountInRaw) {
    throw new ChainError(
      503,
      "RELAYER_INVENTORY",
      `Relayer venue-side balance for ${payload.tokenInAddress} is below amountInRaw on chain ${payload.venueChainIdNumeric} — complete the funded desk run prerequisites (scoping §8) before executing. Retryable after provisioning.`,
      true
    );
  }
  if (allowance < amountInRaw) {
    throw new ChainError(
      503,
      "RELAYER_INVENTORY",
      `SwapRouter02 allowance for ${payload.tokenInAddress} is below amountInRaw on chain ${payload.venueChainIdNumeric} — allowance provisioning for the executing wallet is a funded-desk-run prerequisite (scoping §8). Retryable after provisioning.`,
      true
    );
  }

  // Step 5 — submit SwapRouter02 exact-input from the relayer operational key.
  // SP-03 / MG1-5: amountOutMinimum is floor(pinned · (10_000 − bps) / 10_000)
  // — no longer 0; the applied bps and the resulting minimum ride the evidence
  // pack (slippageGate, MG1-8) on every stored body.
  const walletClient = createWalletClient({
    account,
    chain: venueChain(cfg),
    transport: http(cfg.rpcUrl),
  });
  const submitNonce = await client.getTransactionCount({ address: account.address, blockTag: "pending" });
  const executeId = newId("px");

  // CLAIM-FIRST (red-team hardening — closes the check-then-insert race): the
  // idempotency row is created BEFORE the submission, so the unique constraint
  // on idempotencyKey is the once-only gate. Two concurrent same-key requests
  // can no longer both pass a findUnique-and-submit race: the loser's create
  // conflicts (P2002) and takes the replay path against the winner's stored
  // row — the claim discipline of the reveal lane's guarded updateMany (SV-2),
  // shaped for a create-gated key. Gates stay AHEAD of the claim, so a refused
  // request burns no idempotency key. A claim that never submits (crash before
  // writeContract) answers UNKNOWN forever — never a verified negative; the
  // caller re-presents with a NEW requestId.
  const claimBody = unknownBody(executeId, params, payload, row, {
    txHash: null,
    submitNonce,
    detail: "idempotency claim registered — submission in flight; if this row never resolves, re-present with a NEW requestId",
    sender,
    router,
    maxLagBlocks,
    maxLagSeconds,
    lagBlocks,
    lagSeconds,
    slippageBps,
    amountOutMinimum: amountOutMinimum.toString(),
  });
  try {
    await db.porosExecution.create({
      data: {
        idempotencyKey,
        quoteId: row.id,
        chainId: row.chainId,
        tokenIn: row.tokenIn,
        tokenOut: row.tokenOut,
        recipient: params.recipient,
        requestId: params.requestId,
        submitNonce,
        status: "pending",
        txHash: null,
        detail: claimBody.detail as string,
        response: JSON.stringify(claimBody),
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      // Lost the claim race to a concurrent same-key request: its row is the
      // replay source. Reconcile against it — never a second submission.
      // SP-03b: the loser's presented override annotates only, never re-gates.
      const winnersRow = await db.porosExecution.findUnique({ where: { idempotencyKey } });
      if (winnersRow) {
        return replayStoredRow(client, sender, winnersRow, params.slippageBps);
      }
    }
    throw err;
  }

  let txHash: string | null = null;
  try {
    txHash = await walletClient.writeContract({
      address: router,
      abi: ROUTER_ABI,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: payload.tokenInAddress as `0x${string}`,
          tokenOut: payload.tokenOutAddress as `0x${string}`,
          fee: bpsToFeeUnits(payload.feeTierBps),
          recipient: params.recipient as `0x${string}`,
          amountIn: amountInRaw,
          amountOutMinimum,
          sqrtPriceLimitX96: 0n,
        },
      ],
      chain: venueChain(cfg),
      account,
    });
  } catch (err) {
    // Pre-hash transport fault: the submission outcome is UNKNOWN — nothing is
    // confirmed, nothing is denied. Store the evidence, answer UNKNOWN
    // (retryable). Reconciliation, never a blind second submission (§7).
    const detail = err instanceof Error ? err.message : String(err);
    const body = unknownBody(executeId, params, payload, row, {
      txHash: null,
      submitNonce,
      detail: `submission fault before any hash was observed: ${detail}`,
      sender,
      router,
      maxLagBlocks,
      maxLagSeconds,
      lagBlocks,
      lagSeconds,
      slippageBps,
      amountOutMinimum: amountOutMinimum.toString(),
    });
    await db.porosExecution.update({
      where: { idempotencyKey },
      data: { status: "unknown", detail: body.detail as string, response: JSON.stringify(body) },
    });
    throw new ChainError(
      503,
      "UPSTREAM_UNREACHABLE",
      `Venue submission UNKNOWN for quote ${row.id}: no transaction hash was observed (${detail}). Execution evidence is stored under the idempotency key — re-present the SAME request to reconcile (receipt/nonce), never blind-resubmit (AC-F304-c, §7).`,
      true
    );
  }

  // Hash observed: record the hash + the pending evidence body on the claim
  // row BEFORE reconciling, so a crash leaves a reconcilable record (the
  // replay path resolves it — never re-executes).
  await db.porosExecution.update({
    where: { idempotencyKey },
    data: {
      txHash,
      detail: null,
      response: JSON.stringify(
        pendingBody(executeId, params, payload, row, { txHash, submitNonce, sender, router, maxLagBlocks, maxLagSeconds, lagBlocks, lagSeconds, head, slippageBps, amountOutMinimum: amountOutMinimum.toString() })
      ),
    },
  });

  // Step 6 — reconcile the receipt (bounded window), then answer.
  const receipt = await awaitReceipt(client, txHash, 12_000);
  if (!receipt) {
    // Still UNKNOWN after the window: nonce evidence decides nothing here —
    // keep the row unknown and answer UNKNOWN (retryable). The replay path
    // reconciles again (receipt, then nonce) — never re-submits.
    const nonceNow = await client.getTransactionCount({ address: account.address, blockTag: "latest" });
    const nonceAdvanced = nonceNow > submitNonce;
    const body = unknownBody(executeId, params, payload, row, {
      txHash,
      submitNonce,
      detail: `not mined within the reconciliation window; nonce ${nonceAdvanced ? "advanced since submission (the tx may still land)" : "unchanged since submission (the tx is not included yet)"}`,
      sender,
      router,
      maxLagBlocks,
      maxLagSeconds,
      lagBlocks,
      lagSeconds,
      head,
      slippageBps,
      amountOutMinimum: amountOutMinimum.toString(),
    });
    await db.porosExecution.update({
      where: { idempotencyKey },
      data: { status: "unknown", detail: body.detail as string, response: JSON.stringify(body) },
    });
    return {
      httpStatus: 503,
      body,
    };
  }
  if (receipt.status === "reverted") {
    const body = {
      ...pendingBody(executeId, params, payload, row, { txHash, submitNonce, sender, router, maxLagBlocks, maxLagSeconds, lagBlocks, lagSeconds, head, slippageBps, amountOutMinimum: amountOutMinimum.toString() }),
      status: "failed",
      blockNumber: receipt.blockNumber,
      detail: "venue swap reverted on-chain — no funds moved; the anchor evidence and gate readings below remain the audit record",
    };
    await db.porosExecution.update({
      where: { idempotencyKey },
      data: { status: "failed", blockNumber: receipt.blockNumber, detail: body.detail as string, response: JSON.stringify(body) },
    });
    return { httpStatus: 200, body };
  }
  const body = {
    ...pendingBody(executeId, params, payload, row, { txHash, submitNonce, sender, router, maxLagBlocks, maxLagSeconds, lagBlocks, lagSeconds, head, slippageBps, amountOutMinimum: amountOutMinimum.toString() }),
    status: "confirmed",
    blockNumber: receipt.blockNumber,
  };
  await db.porosExecution.update({
    where: { idempotencyKey },
    data: { status: "confirmed", blockNumber: receipt.blockNumber, response: JSON.stringify(body) },
  });
  return { httpStatus: 200, body };
}

/** The pending/confirmed/failed answer body — route facts + tx hash + evidence
 *  pack (scoping §3 step 6). This exact object is stored and replayed. */
function pendingBody(
  executeId: string,
  params: ExecuteVenueRouteParams,
  payload: PorosRoutePayload,
  row: { id: string; chainId: string; tokenIn: string; tokenOut: string },
  extra: {
    txHash: string;
    submitNonce: number;
    sender: string;
    router: string;
    maxLagBlocks: number;
    maxLagSeconds: number;
    lagBlocks: number;
    lagSeconds: number;
    slippageBps: number;
    amountOutMinimum: string;
    head?: number;
  }
): Record<string, unknown> {
  return {
    executeId,
    quoteId: row.id,
    requestId: params.requestId,
    status: "pending",
    txHash: extra.txHash,
    venueChainId: payload.venueChainIdNumeric,
    executor: extra.sender,
    router: extra.router,
    amounts: { amountInRaw: payload.amountInRaw, amountOutRaw: payload.amountOutRaw },
    route: {
      adapter: payload.adapter,
      tokenInAddress: payload.tokenInAddress,
      tokenOutAddress: payload.tokenOutAddress,
      poolAddress: payload.poolAddress,
      feeTierBps: payload.feeTierBps,
      blockNumber: payload.blockNumber,
      degraded: payload.degraded,
      probes: payload.probes,
    },
    anchorGate: {
      headAtExecution: extra.head ?? null,
      anchorBlock: payload.blockNumber,
      lagBlocks: extra.lagBlocks,
      maxLagBlocks: extra.maxLagBlocks,
      lagSeconds: extra.lagSeconds,
      maxLagSeconds: extra.maxLagSeconds,
    },
    // SP-03 / MG1-5 (MG1-8 evidence): why a fill at the achieved price was
    // allowed — recompute amountOutMinimumRaw as
    // floor(pinnedAmountOutRaw · (10_000 − slippageBpsApplied) / 10_000).
    slippageGate: {
      slippageBpsApplied: extra.slippageBps,
      amountOutMinimumRaw: extra.amountOutMinimum,
      pinnedAmountOutRaw: payload.amountOutRaw,
    },
    note: "F-304 execution lane (design intent, scoping §3): the relayer submitted the stored venue route through SwapRouter02 after the AC-F304-a anchor gate, the AC-F304-b degraded ceiling (degraded routes only), the AC-F304-c idempotency registration, and the SP-03/MG1-5 slippage gate — amountOutMinimum computed from the quote's own pinned amountOutRaw (the slippageGate block records the applied bps and the resulting minimum; MG1-8).",
    recipient: params.recipient,
  };
}

/** The UNKNOWN answer body — carries every reconciliation input (txHash,
 *  submission nonce, gate readings) so the replay path can resolve WITHOUT a
 *  second submission. */
function unknownBody(
  executeId: string,
  params: ExecuteVenueRouteParams,
  payload: PorosRoutePayload,
  row: { id: string; chainId: string; tokenIn: string; tokenOut: string },
  extra: {
    txHash: string | null;
    submitNonce: number;
    detail: string;
    sender: string;
    router: string;
    maxLagBlocks: number;
    maxLagSeconds: number;
    lagBlocks: number;
    lagSeconds: number;
    slippageBps: number;
    amountOutMinimum: string;
    head?: number;
  }
): Record<string, unknown> {
  return {
    // pendingBody's txHash slot is immediately overwritten by the nullable
    // one below (UNKNOWN may carry no hash at all) — the "" keeps the
    // pendingBody signature honest for the resolved paths that do carry one.
    ...pendingBody(executeId, params, payload, row, { ...extra, txHash: extra.txHash ?? "" }),
    status: "unknown",
    txHash: extra.txHash,
    submitNonce: extra.submitNonce,
    detail: extra.detail,
  };
}

/** SP-03b (Gemini post-merge audit, condition 2): a replay is NEVER re-gated
 *  (AC-F304-c) — the stored row's authorization inputs govern, so a
 *  re-presented slippageBps override cannot change execution. When a
 *  re-presentation carries an override that DIFFERS from the stored
 *  slippageGate.slippageBpsApplied, the ANSWER gains an additive
 *  replaySlippageOverride note (presented vs applied) — ignore-and-surface,
 *  not 409: a 409 on a retry would break the re-present-the-same-request
 *  reconciliation posture. The STORED row is never rewritten (stored
 *  evidence is immutable; the annotation rides the answer only). Pre-SP-03
 *  stored rows carry no slippageGate — they replay verbatim, no note. */
function replaySlippageOverrideNote(
  storedResponse: Record<string, unknown>,
  presentedSlippageBps: number | string | undefined
): Record<string, unknown> | null {
  if (presentedSlippageBps === undefined) return null;
  const gate = storedResponse.slippageGate as { slippageBpsApplied?: number } | undefined;
  const applied = gate?.slippageBpsApplied;
  if (typeof applied !== "number") return null;
  const same =
    typeof presentedSlippageBps === "string"
      ? presentedSlippageBps.trim() === String(applied)
      : presentedSlippageBps === applied;
  if (same) return null; // identical override re-presented — the ordinary retry; no note
  return {
    presented: presentedSlippageBps,
    appliedBps: applied,
    note: "the presented slippageBps override did NOT re-gate this replay (AC-F304-c): the stored row's authorization governs — the applied policy is slippageGate.slippageBpsApplied and the presented value was ignored; a replay answers verbatim, never re-executes",
  };
}

/** Replay a stored execution row: reconcile when unresolved, then answer the
 *  STORED outcome — never a re-execution, never re-gated (AC-F304-c). Used by
 *  the early-replay path AND by the claim-race loser (P2002). The presented
 *  slippageBps override (SP-03b) rides along only as a mismatch annotation —
 *  it never re-gates. */
async function replayStoredRow(
  client: PublicClient,
  sender: string,
  storedRow: {
    idempotencyKey: string;
    status: string;
    txHash: string | null;
    submitNonce: number | null;
    response: string;
  },
  presentedSlippageBps?: number | string
): Promise<ExecuteAnswer> {
  const annotate = (parsed: Record<string, unknown>): Record<string, unknown> => {
    const note = replaySlippageOverrideNote(parsed, presentedSlippageBps);
    return note === null ? parsed : { ...parsed, replaySlippageOverride: note };
  };
  if (storedRow.status === "confirmed" || storedRow.status === "failed") {
    return { httpStatus: 200, body: { ...annotate(JSON.parse(storedRow.response)), replayed: true } };
  }
  // UNKNOWN outcome replay: receipt reconciliation, then nonce — NEVER a
  // blind second submission (AC-F304-c; SetPay's double-execution rule).
  const evidence = await reconcileStoredRow(client, sender, storedRow);
  if (evidence.status === "confirmed" || evidence.status === "failed") {
    return { httpStatus: 200, body: { ...annotate(JSON.parse(evidence.response)), replayed: true } };
  }
  return {
    httpStatus: 503,
    body: { ...annotate(JSON.parse(evidence.response)), replayed: true },
  };
}

/** Reconcile a stored pending/unknown row: receipt FIRST (txHash when one was
 *  observed), then the nonce reading as evidence. Updates the stored row in
 *  place and returns it — never re-submits (AC-F304-c). */
async function reconcileStoredRow(
  client: PublicClient,
  sender: string,
  storedRow: {
    idempotencyKey: string;
    txHash: string | null;
    submitNonce: number | null;
    response: string;
  }
): Promise<{ status: string; response: string }> {
  if (storedRow.txHash) {
    const receipt = await awaitReceipt(client, storedRow.txHash, 12_000);
    if (receipt) {
      const prior = JSON.parse(storedRow.response) as Record<string, unknown>;
      const resolved =
        receipt.status === "success"
          ? { ...prior, status: "confirmed", blockNumber: receipt.blockNumber, txHash: storedRow.txHash }
          : {
              ...prior,
              status: "failed",
              blockNumber: receipt.blockNumber,
              txHash: storedRow.txHash,
              detail: "venue swap reverted on-chain (resolved by receipt reconciliation)",
            };
      await db.porosExecution.update({
        where: { idempotencyKey: storedRow.idempotencyKey },
        data: { status: receipt.status === "success" ? "confirmed" : "failed", blockNumber: receipt.blockNumber, response: JSON.stringify(resolved) },
      });
      return { status: resolved.status as string, response: JSON.stringify(resolved) };
    }
  }
  if (storedRow.submitNonce !== null) {
    const nonceNow = await client.getTransactionCount({ address: sender as `0x${string}`, blockTag: "latest" });
    if (nonceNow <= storedRow.submitNonce) {
      // The nonce has NOT advanced: nothing from this sender has been included
      // since submission — honest evidence the tx is not on chain YET.
      const prior = JSON.parse(storedRow.response) as Record<string, unknown>;
      const refreshed = {
        ...prior,
        status: "unknown",
        detail: `${(prior.detail as string) ?? ""} | reconciled: nonce unchanged at ${nonceNow} — the submission is not included yet; keep re-presenting the same request to reconcile, never blind-resubmit (AC-F304-c).`,
      };
      await db.porosExecution.update({
        where: { idempotencyKey: storedRow.idempotencyKey },
        data: { response: JSON.stringify(refreshed) },
      });
      return { status: "unknown", response: JSON.stringify(refreshed) };
    }
  }
  return { status: "unknown", response: storedRow.response };
}
