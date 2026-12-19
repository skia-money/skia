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

/** Decimal string/number -> uint256 base-unit string (pure string math, no float loss). */
export function toBaseUnits(amount: string | number, decimals: number): string {
  const s = String(amount);
  const negative = s.startsWith("-");
  const clean = negative ? s.slice(1) : s;
  const [intRaw, fracRaw = ""] = clean.split(".");
  const int = (intRaw || "0").replace(/[^0-9]/g, "") || "0";
  const frac = fracRaw.replace(/[^0-9]/g, "");
  const scaled = (frac + "0".repeat(decimals)).slice(0, decimals);
  const digits = `${int}${scaled}`.replace(/^0+(?=\d)/, "");
  return (negative ? "-" : "") + digits;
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

/** Trim to a stable display precision without float dust. */
export function formatDecimal(n: number): string {
  if (!Number.isFinite(n)) return "0";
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

/** Float tolerance for the wei-exact re-verification (formatDecimal trims at
 *  12dp ⇒ worst-case drift ~1e-8 bps; 1e-4 bps leaves four orders of slack). */
const ENVELOPE_TOLERANCE_BPS = 1e-4;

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
 *  valueIn × 1e4. This is the desk's P&L measure — pair-independent. */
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
 *  inexpressible; buildQuoteFields re-verifies it fail-closed. */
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
  const decimalsIn = TOKEN_DECIMALS[params.tokenIn];
  const decimalsOut = TOKEN_DECIMALS[params.tokenOut];
  const amountOut = formatDecimal(params.amountOut);
  const signerAmount = toBaseUnits(amountOut, decimalsOut);

  // Envelope enforcement, FAIL-CLOSED (Task 22): re-verify the net spread from
  // the FINAL base-unit integers — the last line of defense against any future
  // edit to the math, per-chain fee overrides, or a new rounding path. A quote
  // below the revenue floor is refused, never issued at a subsidy.
  const realizedBps = realizedNetSpreadBps({
    amountInDisplay: Number(params.amountIn),
    signerAmount,
    protocolFeeBps: PROTOCOL_FEE_BPS,
    decimalsOut,
  });
  if (realizedBps < MIN_SPREAD_BPS - ENVELOPE_TOLERANCE_BPS) {
    throw new ChainError(
      500,
      "QUOTE_BELOW_SPREAD_FLOOR",
      `Built quote nets ${realizedBps.toFixed(4)} bps, below the ${MIN_SPREAD_BPS} bps revenue floor — quote refused (fail-closed envelope).`,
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
    senderAmount: toBaseUnits(params.amountIn, decimalsIn),
    protocolFee: String(PROTOCOL_FEE_BPS),
  };
}

export function relayerWallet(): string {
  return RELAYER_WALLET;
}

export const chainNames = CHAINS;
