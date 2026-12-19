import {
  CHAINS,
  CHAIN_IDS,
  ChainId,
  RELAYER_WALLET,
  SUPPORTED_TOKENS,
  TOKEN_DECIMALS,
  TOKEN_REFERENCE_RATE,
  TokenSymbol,
  tokenAddress,
} from "@/lib/wallet-types";
import { resolveTokenAddress } from "@/lib/server/chain/tokens";
import { BACKED_CHAIN, getNetwork } from "@/lib/server/chain/network";
import { ChainError } from "@/lib/server/chain/errors";

export interface TokenRef {
  chain: ChainId;
  symbol: TokenSymbol;
}

/** Reverse map: token address -> (chain, symbol). Includes BOTH the
 *  deterministic synthetic addresses AND the DEPLOYED mock addresses on the
 *  backed chain, so commit/reveal canonicalization resolves real contracts. */
const ADDRESS_INDEX = new Map<string, TokenRef>();
for (const chain of CHAIN_IDS) {
  for (const symbol of SUPPORTED_TOKENS) {
    ADDRESS_INDEX.set(tokenAddress(chain, symbol).toLowerCase(), { chain, symbol });
  }
}
try {
  const net = getNetwork();
  for (const t of Object.values(net.tokens)) {
    // Map to the ACTIVE network's backing label — NEVER a hardcoded chain.
    // (Pre-multichain this read "arbitrum" literally, which would mis-map the
    // deployed mock addresses of every other settlement chain.)
    ADDRESS_INDEX.set(t.address.toLowerCase(), { chain: BACKED_CHAIN, symbol: t.symbol as TokenSymbol });
  }
} catch {
  // Deployment registry unavailable (e.g. missing file) — synthetic addresses only.
}

/** Accepts a token symbol (case-insensitive) or a known token address. */
export function resolveTokenInput(input: string): TokenSymbol | null {
  const upper = input.toUpperCase();
  if ((SUPPORTED_TOKENS as readonly string[]).includes(upper)) return upper as TokenSymbol;
  const ref = ADDRESS_INDEX.get(input.toLowerCase());
  return ref ? ref.symbol : null;
}

export function resolveTokenRef(input: string, preferredChain?: ChainId): TokenRef | null {
  const lower = input.toLowerCase();
  const direct = ADDRESS_INDEX.get(lower);
  if (direct && (!preferredChain || direct.chain === preferredChain)) return direct;
  const upper = input.toUpperCase();
  if ((SUPPORTED_TOKENS as readonly string[]).includes(upper)) {
    const chain = preferredChain ?? "base";
    return { chain, symbol: upper as TokenSymbol };
  }
  for (const chain of CHAIN_IDS) {
    if (preferredChain && chain !== preferredChain) continue;
    if (ADDRESS_INDEX.has(resolveTokenAddress(chain, upper as TokenSymbol).toLowerCase())) {
      return { chain, symbol: upper as TokenSymbol };
    }
  }
  return null;
}

export function isChainId(value: string): value is ChainId {
  return (CHAIN_IDS as string[]).includes(value);
}

/** uint256 ceiling (2^256 − 1): every base-unit conversion must respect the
 *  order layer's widest integer. The commitment/signing layer
 *  (order-crypto.ts) enforces the same bound explicitly. */
const MAX_UINT256 = (1n << 256n) - 1n;

/** SP-05 amount law — DECIMAL STRING -> uint256 base-unit string. STRICT:
 *  the parser REFUSES (throws) anything it cannot represent EXACTLY — it
 *  never mutates, never strips, never rounds:
 *    - canonical shape only: /^\d+(\.\d+)?$/ — no sign, no exponent, no
 *      whitespace, no bare dot (callers trim; the parser never does);
 *    - fraction longer than `decimals` -> THROW: a monetary instruction the
 *      token cannot represent is refused, never silently rewritten (the
 *      old `.slice` truncation moved to truncateToDecimals — explicit,
 *      greppable, and reserved for internal draws/ceilings/records);
 *    - scaled value > MAX_UINT256 -> THROW (post-conversion uint256 bounds
 *      at quote time, before any signature or value moves);
 *    - "0"/"0.0" is representable and returns "0" — positivity is the
 *      SHARED predicate's job (isValidDecimalAmount), not the parser's.
 *  Why strict: the old parser silently stripped non-digits, so any
 *  exponent string that reached it ("1e+21") became digits ("121") — a
 *  1e21 quote priced as 121 atomic units, with neither the signing-time
 *  uint256 check nor the envelope gate catching it (a mangled amount reads
 *  as a ~100% POSITIVE spread: healthy, not corrupt). Throwing at the
 *  parser closes every corruption path — input AND output — instead of
 *  playing whack-a-mole at call sites. */
export function toBaseUnits(amount: string, decimals: number): string {
  if (!/^\d+(\.\d+)?$/.test(amount)) {
    throw new RangeError(
      `toBaseUnits: "${amount}" is not a canonical unsigned decimal string (digits, optional fraction — no sign, exponent, or whitespace).`
    );
  }
  const [int, frac = ""] = amount.split(".");
  if (frac.length > decimals) {
    throw new RangeError(
      `toBaseUnits: "${amount}" carries ${frac.length} fraction digits beyond the token's ${decimals} decimals — refusing to silently truncate (SP-05 precision law; internal draws/ceilings/records round down EXPLICITLY via truncateToDecimals first).`
    );
  }
  const digits = `${int}${(frac + "0".repeat(decimals)).slice(0, decimals)}`.replace(/^0+(?=\d)/, "");
  if (BigInt(digits) > MAX_UINT256) {
    throw new RangeError(
      `toBaseUnits: "${amount}" scales beyond uint256 at ${decimals} decimals — refusing (post-conversion bounds; ${digits.length} digits > 78).`
    );
  }
  return digits;
}

/** SP-05 — deterministic ROUND-DOWN of a canonical unsigned decimal string
 *  to at most `decimals` fraction digits (pure string math, byte-exact
 *  prefix). The EXPLICIT rounding gate for the conversions that legitimately
 *  cannot preserve every digit: the envelope draw's sub-atomic dust, the
 *  operator ceiling, stored records. Shape-strict — refuses sign/exponent/
 *  non-canonical forms (never strips; that stripping IS the corruption
 *  class SP-05 closed). Caller-supplied amounts never pass through here:
 *  they go strict toBaseUnits and are REFUSED, not rounded. */
export function truncateToDecimals(amount: string, decimals: number): string {
  if (!/^\d+(\.\d+)?$/.test(amount)) {
    throw new RangeError(
      `truncateToDecimals: "${amount}" is not a canonical unsigned decimal string (no sign, exponent, or whitespace).`
    );
  }
  const [int, frac = ""] = amount.split(".");
  const cut = frac.slice(0, decimals);
  return cut ? `${int}.${cut}` : int;
}

/** SP-05 token-aware choke: REFUSE a caller amount the token cannot
 *  represent EXACTLY (more fraction digits than `decimals`) or that scales
 *  beyond uint256 — BEFORE any quote is priced or any order signed. Throws
 *  ChainError(400, INVALID_AMOUNT) so every surface answers identically
 *  (the API enforces it where the token is resolved; the SDK and both MCP
 *  surfaces inherit through the API — parity by construction). */
export function assertAmountConvertsToBaseUnits(amount: string, decimals: number, field = "amountIn"): void {
  if (!isValidDecimalAmount(amount)) {
    throw new ChainError(
      400,
      "INVALID_AMOUNT",
      `${field} must be a positive decimal string (digits, optional fraction — e.g. "100", "0.0001").`,
      false
    );
  }
  try {
    toBaseUnits(amount, decimals);
  } catch (err) {
    throw new ChainError(
      400,
      "INVALID_AMOUNT",
      `${field} cannot be represented in this token's base units: ${err instanceof Error ? err.message : String(err)}`,
      false
    );
  }
}

/** SP-05 amount law (notional hygiene): TRUE iff `s` is a positive decimal
 *  amount string — digits only, at most one dot, at least one nonzero digit.
 *  THE one predicate every surface (API / SDK / both MCP servers) validates
 *  amounts against, so a given input is accepted or refused IDENTICALLY
 *  everywhere and reaches the quote row byte-exact. Callers trim whitespace
 *  before calling; the predicate never mutates its input.
 *
 *  Why this is a CORRUPTION fix, not just hygiene: /api/quote used to
 *  validate with Number() and forward String(Number(raw.amountIn)) — values
 *  ≥ 1e21 normalize to SCIENTIFIC NOTATION ("1e+21"), which toBaseUnits then
 *  silently mangles by stripping non-digits ("1e+21" → int "121" → base
 *  units "121000000"): a 1e21 quote priced as 121 atomic units. "1e-7"
 *  became 17 USDC. Exponent forms, signs, and bare-dot shapes are refused
 *  here so no float ever touches the wire.
 *
 *  Bounds: 1–77 integer digits (a 77-digit integer always fits uint256's
 *  78-digit budget, so BigInt parsing stays bounded) and 1–36 fraction
 *  digits (2× the widest supported decimals, 18 — deeper precision is
 *  sub-base-unit dust that toBaseUnits would truncate deterministically
 *  anyway). uint256 fit for the SPECIFIC token stays the order-signing
 *  fail-closed check (unchanged).
 *  Rejected shapes: "1e5", "1e+21", ".5", "100.", "+1", "-1", "0x10", "",
 *  "0", "00.000" (non-positive). Accepted: "100", "100.5", "0100", "0.0001". */
export function isValidDecimalAmount(s: string): boolean {
  return /^\d{1,77}(\.\d{1,36})?$/.test(s) && /[1-9]/.test(s);
}

/** uint256 base-unit string -> exact decimal string (pure string math, no float loss). */
export function fromBaseUnits(units: string, decimals: number): string {
  const negative = units.startsWith("-");
  const digits = (negative ? units.slice(1) : units).replace(/[^0-9]/g, "") || "0";
  const padded = digits.padStart(decimals + 1, "0");
  const intPart = decimals > 0 ? padded.slice(0, padded.length - decimals) : padded;
  const fracPart = decimals > 0 ? padded.slice(padded.length - decimals).replace(/0+$/, "") : "";
  const result = fracPart ? `${intPart}.${fracPart}` : intPart;
  return negative && parseFloat(result) !== 0 ? `-${result}` : result;
}

/** Trim to a stable display precision without float dust. NEVER emits
 *  scientific notation: for n ≥ 1e21, Number#toFixed returns EXPONENTIAL
 *  form ("1e+21"), which used to flow into buildQuoteFields and corrupt the
 *  OUTPUT path (toBaseUnits used to strip "1e+21" -> "121" — the mangled
 *  signerAmount the merged review caught; the strict parser now throws on
 *  it, and this fix removes the source).
 *  Precision boundary (the merged review's exactness check): this renders
 *  the float's ACTUAL precision, not more. BigInt(Math.round(n)) is the
 *  float's exact integer VALUE — e.g. the double nearest 1e30 is
 *  ...0019884624838656, low-order digits the float does not meaningfully
 *  carry — so the ≥1e21 branch trims to 15 significant digits (pure string
 *  math: a float round-trip here would re-emit exponential form, since
 *  String() of anything ≥ 1e21 is exponential). Trailing zeros are
 *  VALUE-BEARING in an integer string and are never stripped. */
export function formatDecimal(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1e21 || n <= -1e21) {
    const exact = BigInt(Math.round(n)).toString();
    const neg = exact.startsWith("-");
    const digits = neg ? exact.slice(1) : exact;
    const trimmed = digits.length <= 15 ? digits : digits.slice(0, 15) + "0".repeat(digits.length - 15);
    return neg ? `-${trimmed}` : trimmed;
  }
  return String(parseFloat(n.toFixed(12)));
}

export function formatUsd(n: number): string {
  return n.toFixed(2);
}

export function usdValue(amount: number, symbol: TokenSymbol): number {
  return amount * TOKEN_REFERENCE_RATE[symbol];
}

/* ------------------------------------------------------------------ */
/* THE QUOTING ENVELOPE (hardening, worklog Task 22)                   */
/*                                                                     */
/* ECONOMIC CONTRACT (docs/economics-audit.md §1): every quote must    */
/* net the desk a POSITIVE spread of 4–8 bps ON TOP of the 7 bps       */
/* protocol fee — taker cost vs reference = protocolFee + spread.      */
/*                                                                     */
/* PRE-HARDENING DEFECT: the dynamic fee (4–8 bps) and the market      */
/* jitter (±4 bps) were drawn INDEPENDENTLY. Worst case (fee 4,        */
/* jitter +4) the taker received more value than the desk gave up,     */
/* and after the on-top protocol fee the desk NET SUBSIDIZED the       */
/* fill: −0.6 bps observed in the wild (worklog Task 20, money-path    */
/* "machine subsidized 0.006 DAI"); band floor −2.0 bps. The fee       */
/* and the net spread are not the same object.                         */
/*                                                                     */
/* THE ENVELOPE: the desk draws a TARGET NET SPREAD s and DERIVES the  */
/* dynamic fee that realizes it against the realized jitter, in        */
/* reference-rate (USD) terms:                                         */
/*                                                                     */
/*   (1 + j)·(1 − f/1e4)·(1 + pf/1e4) = 1 − s/1e4                      */
/*   ⇒  f = 1e4·(1 − (1 − s/1e4)/((1 + j)(1 + pf/1e4)))                */
/*                                                                     */
/* j = market jitter (bps), f = dynamic fee (bps), pf = protocol fee   */
/* (charged on top of signerAmount). By construction the realized net  */
/* spread equals s EXACTLY — a subsidizing quote is not expressible.   */
/* buildQuoteFields then re-verifies the envelope from the final       */
/* base-unit integers and throws QUOTE_BELOW_SPREAD_FLOOR              */
/* (fail-closed) if any future edit, per-chain override, or rounding   */
/* path ever breaks the invariant.                                     */
/*                                                                     */
/* SECOND LATENT BUG FOUND BY THE ENVELOPE (resolved here): the base rate      */
/* was refOut/refIn while TOKEN_REFERENCE_RATE is USD-per-unit everywhere      */
/* else (usdValue, wallet-service, reveal notional) — the fair rate is         */
/* refIn/refOut, so every pair was quoted off fair, hiding phantom per-pair    */
/* edges (~+10 bps on USDC→DAI) while the on-chain 1:1 money-path measure      */
/* simultaneously showed subsidies: the quoted shape and the desk's P&L        */
/* measure disagreed about what a dollar is. RESOLUTION — DESK MODEL v2:       */
/* the supported set is ALL stables, so the desk quotes AT PAR (1 unit of      */
/* any supported stable = $1) and the envelope is measured in exactly the      */
/* units the chain and treasury reconcile (taker cost vs 1:1 = fee + spread).  */
/* The reference-rate table stays display-only (tier volume, portfolio); a     */
/* per-pair ref mark can layer ON TOP of the envelope later without touching    */
/* the envelope itself. One numéraire, zero phantom edges, sweeps always       */
/* positive.                                                                   */
/* ------------------------------------------------------------------ */

/** Protocol fee carried in the signed Order (SwapERC20, charged on top of
 *  signerAmount). Single source of truth for quote math + order fields. */
export const PROTOCOL_FEE_BPS = 7;

/** Market drift band (bps): the ±0.04% rate jitter, retained. */
export const JITTER_BPS = 4;

const DESIGNED_SPREAD_MIN_BPS = 4;
const DESIGNED_SPREAD_MAX_BPS = 8;

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/** SKIA_MIN_SPREAD_BPS — the revenue floor (bps of notional, reference-rate
 *  terms). Hard lower bound: clamps the target-spread draw AND the fail-closed
 *  assertion in buildQuoteFields. Default = the designed 4 bps minimum. */
export const MIN_SPREAD_BPS: number = Math.min(
  1000,
  Math.max(0, envNumber("SKIA_MIN_SPREAD_BPS", DESIGNED_SPREAD_MIN_BPS))
);

/** Target net-spread draw band. The floor can only tighten it, never widen. */
export const SPREAD_TARGET_MIN_BPS = Math.max(DESIGNED_SPREAD_MIN_BPS, MIN_SPREAD_BPS);
export const SPREAD_TARGET_MAX_BPS = Math.max(DESIGNED_SPREAD_MAX_BPS, SPREAD_TARGET_MIN_BPS);

/** Dynamic fee (bps) that realizes `targetSpreadBps` net spread given the
 *  realized market jitter — the envelope equation solved for f. */
export function deriveFeeBpsForTargetSpread(
  targetSpreadBps: number,
  jitterBps: number
): number {
  const denom = (1 + jitterBps / 10_000) * (1 + PROTOCOL_FEE_BPS / 10_000);
  return 10_000 * (1 - (1 - targetSpreadBps / 10_000) / denom);
}

export interface SpreadEnvelopeInput {
  /** tokenIn amount in whole display units (e.g. "100" USDC). */
  amountInDisplay: number;
  /** tokenOut base units actually signed into the order (what the desk pays). */
  signerAmount: string;
  protocolFeeBps: number;
  decimalsOut: number;
}

/** Realized net spread of a BUILT quote, in bps of notional, par-stable
 *  numéraire (1 unit of any supported stable = $1 — the same units the
 *  money-path E2E reconciles on-chain): (valueIn − valueOut − fee) /
 *  valueIn × 1e4. This is the desk's P&L measure — pair-independent.
 *  DIAGNOSTIC ONLY since SP-05: the authorization DECISION is the INTEGER
 *  gate in buildQuoteFields (exact BigInt cross-multiplication, zero
 *  tolerance); this float estimate renders error messages and off-path
 *  diagnostics only — it is never the authorization. */
export function realizedNetSpreadBps(p: SpreadEnvelopeInput): number {
  const inValue = p.amountInDisplay;
  const outValue = Number(fromBaseUnits(p.signerAmount, p.decimalsOut));
  if (!(inValue > 0) || !Number.isFinite(inValue) || !Number.isFinite(outValue)) {
    return Number.NEGATIVE_INFINITY; // fail-closed on malformed input
  }
  const feeValue = outValue * (p.protocolFeeBps / 10_000);
  return ((inValue - outValue - feeValue) / inValue) * 10_000;
}

export interface QuoteMathResult {
  amountOut: number;
  rate: number;
  feeBps: number;
  targetSpreadBps: number;
}

/** Desk quoting model — THE ENVELOPE (see the block comment above):
 *  rate = par with ±4 bps market jitter; the dynamic fee is DERIVED from a
 *  drawn 4–8 bps target net spread so the desk's realized spread is the
 *  target exactly. A negative-spread (subsidizing) quote is structurally
 *  inexpressible; buildQuoteFields re-verifies it fail-closed.
 *
 *  PRECISION BOUNDARY (SP-05 record — the merged review's exactness check):
 *  the DRAW stays float (Task 22 design). IEEE-754 carries ~15–17
 *  significant digits, so — precisely:
 *    - The CALLER's instruction never passes through the draw:
 *      senderAmount is strict toBaseUnits over the caller's exact STRING
 *      and the quote row stores it byte-exact — no amount-dependent step
 *      can silently alter the economic value the agent requested.
 *    - The desk's OFFER (amountOut → signerAmount) is base-unit exact
 *      while the amount stays under ~2^50 base units (~1.1e15 — for
 *      6-decimals stables, ≈ $1.1B notional, four orders above the
 *      institutional $5M bar); beyond that, signerAmount carries float
 *      noise bounded at ~3e-16 RELATIVE. For 18-decimals tokens the
 *      12-dp display render quantizes the output at 1e6-wei granules —
 *      deterministic and pre-existing (this is why a blanket "refuse
 *      imprecise amounts" bound would break every DAI quote: the render
 *      resolution IS the honest precision boundary, recorded here).
 *    - AUTHORIZATION is immune to all of the above: the integer gate
 *      decides on the FINAL base units, and float noise (~3e-16
 *      relative) sits twelve orders of magnitude below the 4-bps floor
 *      (~4e-4 relative) — no honest quote can flip on draw dust.
 *    - SP-05 therefore claims exactness of INSTRUCTIONS, STORAGE and
 *      AUTHORIZATION — not of the float draw. Named economics
 *      follow-up: an integer envelope engine (Task 22 scope), at which
 *      point this boundary closes.
 *
 *  PAR BASIS BOUNDARY (SP-05 record — the merged review's parity check):
 *  the envelope prices on the desk-model-v2 PAR basis (1 unit of any
 *  supported stable = $1). buildQuoteFields REFUSES any pair outside
 *  SUPPORTED_TOKENS (fail-closed 501) so the formula can never price a
 *  pair without an approved common valuation basis. The par basis is a
 *  DESK MODEL for the stable set — off-peg marks (LUSD/GHO/USDS/PYUSD
 *  trade away from $1 in the wild) are the named economics follow-up:
 *  per-pair ref marks layer ON TOP of the envelope, outside it. The
 *  narrower USD_REFERENCE_SYMBOLS (USDC/USDT/DAI) in poros/execute.ts is
 *  a DIFFERENT law — the degraded ceiling's USD-notional measure — not
 *  the pricing basis. */
export function computeQuoteMath(
  tokenIn: TokenSymbol,
  tokenOut: TokenSymbol,
  amountIn: number
): QuoteMathResult {
  // Desk model v2: supported stables are quoted AT PAR (1 unit of any
  // supported stable = $1). TOKEN_REFERENCE_RATE stays display-only
  // (usdValue / tier volume / portfolio) — folding it into pricing created
  // the phantom per-pair edges documented in the block comment. A per-pair
  // ref mark can layer on top of the envelope later, outside the envelope.
  const baseRate = 1;
  const jitterBps = (Math.random() * 2 - 1) * JITTER_BPS;
  const rate = baseRate * (1 + jitterBps / 10_000);
  const targetSpreadBps =
    SPREAD_TARGET_MIN_BPS +
    Math.random() * (SPREAD_TARGET_MAX_BPS - SPREAD_TARGET_MIN_BPS);
  const feeBps = deriveFeeBpsForTargetSpread(targetSpreadBps, jitterBps);
  const amountOut = amountIn * rate * (1 - feeBps / 10_000);
  return { amountOut, rate, feeBps, targetSpreadBps };
}

export interface BuiltQuote {
  chainId: ChainId;
  tokenIn: TokenSymbol;
  tokenOut: TokenSymbol;
  amountIn: string;
  amountOut: string;
  rate: string;
  feeBps: number;
  signerToken: string;
  signerAmount: string;
  senderToken: string;
  senderAmount: string;
  protocolFee: string;
}

export function buildQuoteFields(params: {
  chainId: ChainId;
  tokenIn: TokenSymbol;
  tokenOut: TokenSymbol;
  amountIn: string;
  amountOut: number;
  rate: number;
  feeBps: number;
}): BuiltQuote {
  // SP-05 valuation-basis guard (the merged review's parity check): the
  // envelope — float draw AND integer gate — prices on the PAR basis
  // (1 unit of any supported stable = $1, desk model v2). Exact arithmetic
  // over a wrong valuation assumption is still wrong, so the gate REFUSES
  // any pair outside the approved stable set, fail-closed: 501
  // NOT_IMPLEMENTED (the same code the degraded ceiling uses for "cannot be
  // evaluated"). Today only SUPPORTED_TOKENS stables reach the relayer lane
  // (issueQuote's isSupportedToken fall-through) and the Poros venue lane
  // bypasses the envelope entirely (the pool price IS the quote; no parity
  // assumed) — this is the math-layer backstop that keeps it that way: any
  // future non-stable pair must bring an approved valuation method BEFORE
  // this gate can price it (recorded execution-enablement blocker).
  if (
    !(SUPPORTED_TOKENS as readonly string[]).includes(params.tokenIn) ||
    !(SUPPORTED_TOKENS as readonly string[]).includes(params.tokenOut)
  ) {
    throw new ChainError(
      501,
      "NOT_IMPLEMENTED",
      `The parity envelope prices the supported USD-stable set only (${SUPPORTED_TOKENS.join(", ")}); ${params.tokenIn} -> ${params.tokenOut} has no approved common valuation basis — refusing fail-closed until a valuation method exists (desk model v2).`,
      false
    );
  }

  const decimalsIn = TOKEN_DECIMALS[params.tokenIn];
  const decimalsOut = TOKEN_DECIMALS[params.tokenOut];
  // SP-05: the draw's sub-atomic dust is rounded DOWN EXPLICITLY at the draw
  // site, so the display amountOut and the signed signerAmount are the SAME
  // number — the old formatDecimal tail ("100.123456789012" on a 6-decimals
  // token) carried digits the signed amount never reflected.
  const amountOut = truncateToDecimals(formatDecimal(params.amountOut), decimalsOut);
  // STRICT conversions — precision/uint256 violations THROW here as the last
  // line of defense (the lane chokes assert first and answer 400).
  const signerAmount = toBaseUnits(amountOut, decimalsOut);
  const senderAmount = toBaseUnits(params.amountIn, decimalsIn);

  // Envelope enforcement, FAIL-CLOSED and INTEGER-EXACT (SP-05): the
  // authorization decision is pure BigInt cross-multiplication over the
  // FINAL base units — no float, no tolerance (the old 1e-4 bps tolerance
  // existed only for float drift, which exact integers do not have; the
  // honest path always lands ≥ floor, so no previously-issuing quote can
  // flip). Par numéraire: 1 display unit of any supported stable = $1, so
  // value ratios are display-unit ratios — both legs scaled to a common
  // decimals count S and cross-multiplied (NO division anywhere, so no
  // truncation):
  //
  //   realized ≥ floor  ⇔  (IN − OUT·(1e4+pf)/1e4)·1e4 ≥ IN·floor
  //                     ⇔  IN·(1e4 − floor) ≥ OUT·(1e4 + pf)
  //
  // where IN/OUT are the FINAL base units scaled to S — the exact arithmetic
  // realizedNetSpreadBps expressed in floats, now exact. The valuation basis
  // is the PAR basis guarded above (desk model v2).
  const S = Math.max(decimalsIn, decimalsOut);
  const inScaled = BigInt(senderAmount) * 10n ** BigInt(S - decimalsIn);
  const outScaled = BigInt(signerAmount) * 10n ** BigInt(S - decimalsOut);
  if (
    inScaled === 0n ||
    inScaled * BigInt(10_000 - MIN_SPREAD_BPS) < outScaled * BigInt(10_000 + PROTOCOL_FEE_BPS)
  ) {
    // Diagnostic estimate ONLY — the DECISION above is the integer gate.
    const diagnosticBps = realizedNetSpreadBps({
      amountInDisplay: Number(params.amountIn),
      signerAmount,
      protocolFeeBps: PROTOCOL_FEE_BPS,
      decimalsOut,
    });
    throw new ChainError(
      500,
      "QUOTE_BELOW_SPREAD_FLOOR",
      `Built quote nets ${Number.isFinite(diagnosticBps) ? `${diagnosticBps.toFixed(4)} bps` : "a non-finite float estimate (integer gate verdict: below floor)"}, below the ${MIN_SPREAD_BPS} bps revenue floor — quote refused (fail-closed integer envelope).`,
      false
    );
  }

  return {
    chainId: params.chainId,
    tokenIn: params.tokenIn,
    tokenOut: params.tokenOut,
    amountIn: params.amountIn,
    amountOut,
    rate: params.rate.toFixed(6),
    feeBps: params.feeBps,
    // Network-aware: DEPLOYED mock addresses on the backed chain, synthetic elsewhere.
    signerToken: resolveTokenAddress(params.chainId, params.tokenOut),
    signerAmount,
    senderToken: resolveTokenAddress(params.chainId, params.tokenIn),
    senderAmount,
    protocolFee: String(PROTOCOL_FEE_BPS),
  };
}

export function relayerWallet(): string {
  return RELAYER_WALLET;
}

export const chainNames = CHAINS;
