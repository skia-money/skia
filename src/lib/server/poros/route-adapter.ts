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
   * Resolve an executable venue route, or null when this adapter has none.
   * Implementations must be READ-ONLY (quote = eth_call only) and must never
   * throw for "no route" — null IS the honest no-route answer.
   */
  quote(input: {
    chainId: ChainId;
    tokenIn: string;
    tokenOut: string;
    amountInRaw: bigint;
  }): Promise<AdapterRoute | null>;
}
