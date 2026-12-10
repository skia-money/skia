/**
 * poros/route-adapter.ts — the Poros fallback-router adapter contract (F-303).
 *
 * Poros makes "never a black hole for flow" a protocol property: every quote
 * tries the Skia relayer/maker network first, and anything the relayer lane
 * cannot fill (no deployment on the chain, no inventory, no counterparty)
 * routes to venue inventory through adapters. Adapters are per-chain,
 * config-driven, and produce executable venue routes. Never an invented price:
 * every number an adapter returns comes from a live venue read at quote time,
 * and every address it uses is pinned to a documented source.
 *
 * Lane-honest failure semantics (2026-12-04, SetPay/Uniswap feedback round):
 * adapters produce THREE outcomes, never two:
 *   - AdapterRoute              — a verified executable route;
 *   - null                      — a VERIFIED absence (every probed tier
 *                                 answered on-chain: no pool / zero liquidity /
 *                                 verified revert / amountOut 0);
 *   - UpstreamUnreachableError  — the venue upstream (RPC/transport) failed
 *                                 and the result is UNKNOWN. A transport
 *                                 timeout must never launder into a verified
 *                                 negative, and an unreachable tier must never
 *                                 be silently dropped from a best-pool
 *                                 comparison.
 *
 * AC-F303-03: adapters register into the router registry; a second adapter
 * (e.g. a mock CoW) drops in with zero changes to core quote logic.
 */
import type { ChainId } from "@/lib/wallet-types";

export interface AdapterToken {
  /** Quote-plane symbol accepted on the fallback lane (UPPERCASE key). */
  symbol: string;
  /** The venue-side contract the route actually touches (checksummed). */
  address: string;
  decimals: number;
  /** Where the address is pinned (docs page / registry file). Never invented. */
  source: string;
}

export interface AdapterChainConfig {
  /** Quote-plane app-chain label (the API's chainId on the wire). */
  chainId: ChainId;
  /** EIP-155 id the venue settles on (1301 for Unichain Sepolia). */
  venueChainIdNumeric: number;
  rpcUrl: string;
  explorerUrl: string | null;
  nativeSymbol: string;
  /** Venue tokens by UPPER symbol. */
  tokens: Record<string, AdapterToken>;
  /** Documentation pins for every hardcoded address in this config. */
  sources: string[];
  /**
   * AC-F304-a anchor-freshness policy for the EXECUTION lane (F-304,
   * docs/ops/poros-f304-scoping.md §4). At execution the venue head is
   * re-read and the stored anchor's lag is measured on BOTH axes — blocks
   * (head − route.blockNumber, the reorg-depth axis the clock cannot see)
   * and seconds (now − quote createdAt, the axis that catches what a fast
   * block cadence over-trusts). EITHER axis over its threshold refuses
   * execution with the retryable ANCHOR_STALE (503) and requires a re-quote.
   *
   * OPTIONAL so a quote-only chain config stays valid; the executor refuses
   * fail-closed (NOT_IMPLEMENTED, 501) for a chain whose policy is not
   * pinned — execution is never authorized under an unstated staleness
   * policy.
   *
   * PROPOSED values (unichain: 30 blocks / 45 seconds) — to be confirmed or
   * replaced by the MEASURED venue cadence at the funded desk run BEFORE the
   * first live execution (scoping §4/§8; the ~1s relayed cadence is an
   * estimate, not a measurement).
   */
  anchorMaxLagBlocks?: number;
  anchorMaxLagSeconds?: number;
}

/** One probe row of the route-decision evidence pack (2026-12-04). Every tier
 *  an adapter checks lands here with its outcome AT the anchor block, so the
 *  fallback decision is reproducible and auditable: re-run the probes at the
 *  same block and the evidence must come back the same. */
export interface AdapterRouteProbe {
  /** Which read the row records: pool discovery or the venue quote call. */
  stage: "discovery" | "quote";
  /** Fee tier probed, TRUE bps. */
  feeTierBps: number;
  /** Pool probed (null when discovery could not resolve one). */
  pool: string | null;
  /** Verified outcome at the anchor block — or "unreachable" when the probe
   *  failed for transport/state reasons and the answer is UNKNOWN. */
  outcome:
    | "liquid" // pool exists with liquidity > 0
    | "no_pool" // factory.getPool → 0x0 (verified absent)
    | "zero_liquidity" // pool exists, liquidity() = 0 (verified empty)
    | "quoted" // venue quoter answered amountOut > 0
    | "zero_quote" // venue quoter answered amountOut = 0 (verified can't fill)
    | "reverted" // venue quoter verified on-chain revert (verified can't fill)
    | "unreachable"; // UNKNOWN — transport/state failure, never a negative
  /** Short reason string for non-clear outcomes (revert data / transport error). */
  detail?: string;
}

/** Thrown ONLY when the venue upstream is unreachable and the route result is
 *  UNKNOWN (RPC timeout / 5xx / connection fault / decode failure after one
 *  same-origin retry). Deliberately distinct from null ("verified no route"):
 *  the SetPay rule — treating a transport timeout as "no route" produces a
 *  wrong lane decision; treating it as UNKNOWN produces a retry. */
export class UpstreamUnreachableError extends Error {
  readonly stage: string;
  readonly detail: string;
  /** Venue chain id when the adapter knows it; null when the failure happens
   *  at the registry level before a chain config resolved. */
  readonly venueChainIdNumeric: number | null;

  constructor(args: {
    venueChainIdNumeric?: number;
    stage: string;
    detail: string;
    cause?: unknown;
  }) {
    super(`venue upstream unreachable (${args.stage}): ${args.detail}`);
    this.name = "UpstreamUnreachableError";
    this.stage = args.stage;
    this.detail = args.detail;
    this.venueChainIdNumeric = args.venueChainIdNumeric ?? null;
    if (args.cause !== undefined) {
      Object.assign(this, { cause: args.cause });
    }
  }
}

export interface AdapterRoute {
  /** Adapter name, echoed as QuoteResponse.routeSource ("uniswap-v3"). */
  adapter: string;
  venueChainIdNumeric: number;
  tokenInAddress: string;
  tokenOutAddress: string;
  /** Exact venue-quoted output in tokenOut base units (integer, never a float). */
  amountOutRaw: bigint;
  /** Pool the route clears through (null = venue-level route without one pool). */
  poolAddress: string | null;
  /** Pool fee tier in TRUE bps (uniswap-v3: 1 | 5 | 30 | 100), null when unknown. */
  feeTierBps: number | null;
  /** Anchor block: EVERY probe read was PINNED to it. Re-running the probes at
   *  this block must reproduce the evidence (reproducible fallback decision). */
  blockNumber: number;
  /** Advisory (2026-12-07, precursory to AC-F304-a): venue head re-read at
   *  probe-sweep completion minus the anchor — how far the pin had drifted by
   *  the time the evidence pack was complete. ADVISORY ONLY: nothing in the
   *  server gates on it; the F-304 executor consumes it. Absent when the
   *  advisory re-read failed or came back non-positive (a lagging RPC node is
   *  omitted, never clamped into a fabricated 0) — the route result stands on
   *  its own anchor evidence. */
  anchorLagBlocks?: number;
  /** The route-decision evidence pack: every tier probed with its outcome. */
  probes: AdapterRouteProbe[];
  /** True when at least one probe was "unreachable" — the best-pool comparison
   *  was INCOMPLETE even though a route was found. Honest-but-partial. */
  degraded: boolean;
  sources: string[];
}

export interface RouteAdapter {
  readonly name: string;
  /** Quote-plane chains this adapter can serve. */
  readonly chains: readonly ChainId[];
  /** Venue tokens this adapter can serve on a chain (UPPER symbols). */
  tokens(chainId: ChainId): AdapterToken[];
  /** Decimals for a venue symbol on a chain, null when not covered. */
  tokenDecimals(chainId: ChainId, symbol: string): number | null;
  /**
   * Resolve an executable venue route. Implementations must be READ-ONLY
   * (quote = eth_call only). Three outcomes, never two:
   *   - AdapterRoute             — verified route (see blockNumber/probes);
 *   - null                     — VERIFIED no route: every probed tier
 *                                answered on-chain with a negative;
 *   - throw UpstreamUnreachableError — result UNKNOWN (venue upstream
 *                                unreachable). NEVER throw for a verified
 *                                absence, and NEVER return null when the
 *                                probes did not all complete.
   */
  quote(input: {
    chainId: ChainId;
    tokenIn: string;
    tokenOut: string;
    amountInRaw: bigint;
  }): Promise<AdapterRoute | null>;
}
