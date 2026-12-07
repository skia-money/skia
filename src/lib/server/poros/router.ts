/**
 * poros/router.ts — the Poros fallback-router registry (F-303, 2026-12-03).
 *
 * Relayer-first routing lives in quote-service.ts; this module owns the
 * ADAPTER registry and the venue-route resolution. Registering a new adapter
 * (mock CoW for AC-F303-03, 1inch later) is a one-line addition here — zero
 * changes to core quote logic.
 *
 * Lane-honest failure semantics (2026-12-04): a route that cannot be verified
 * on-chain is NOT a route — and an adapter that cannot REACH the venue is NOT
 * a verified no-route. findPorosRoute returns null only for a verified
 * absence; an unreachable upstream (or an unexpected adapter fault) throws
 * UpstreamUnreachableError so the caller can answer UNKNOWN (retryable)
 * instead of a laundered NO_ROUTE.
 */
import {
  type AdapterRoute,
  type RouteAdapter,
  UpstreamUnreachableError,
} from "@/lib/server/poros/route-adapter";
import { UniswapV3Adapter } from "@/lib/server/poros/uniswap-v3";
import type { ChainId } from "@/lib/wallet-types";

const adapters: RouteAdapter[] = [new UniswapV3Adapter()];

/** AC-F303-03: second adapters drop in without touching core quote logic. */
export function registerAdapter(adapter: RouteAdapter): void {
  adapters.push(adapter);
}

function adapterFor(chainId: ChainId): RouteAdapter | null {
  return adapters.find((a) => (a.chains as readonly string[]).includes(chainId)) ?? null;
}

/** True when some adapter covers the chain (the Poros lane exists there). */
export function porosCoversChain(chainId: ChainId): boolean {
  return adapterFor(chainId) !== null;
}

/** UPPER symbols the Poros lane can serve on a chain (route-plane extension). */
export function porosSymbolsFor(chainId: ChainId): string[] {
  const adapter = adapterFor(chainId);
  return adapter ? adapter.tokens(chainId).map((t) => t.symbol.toUpperCase()) : [];
}

/** Venue-token decimals for a symbol on a chain, null when not covered. */
export function porosTokenDecimals(chainId: ChainId, symbol: string): number | null {
  const adapter = adapterFor(chainId);
  return adapter ? adapter.tokenDecimals(chainId, symbol) : null;
}

/**
 * Resolve the best executable venue route across adapters. Three outcomes,
 * never two:
 *   - AdapterRoute — verified route (block-anchored probe evidence attached);
 *   - null         — VERIFIED no route (the adapter completed its probes);
 *   - throws UpstreamUnreachableError — result UNKNOWN. An unexpected adapter
 *     fault is WRAPPED into it too, never laundered into null: a broken
 *     adapter must not read as "no route exists".
 */
export async function findPorosRoute(input: {
  chainId: ChainId;
  tokenIn: string;
  tokenOut: string;
  amountInRaw: bigint;
}): Promise<AdapterRoute | null> {
  const adapter = adapterFor(input.chainId);
  if (!adapter) return null;
  try {
    return await adapter.quote(input);
  } catch (err) {
    if (err instanceof UpstreamUnreachableError) {
      // Result UNKNOWN — propagate; never launder into NO_ROUTE.
      console.error(
        `[poros] adapter ${adapter.name} upstream unreachable on ${input.chainId} (${err.stage}): ${err.detail}`
      );
      throw err;
    }
    console.error(`[poros] adapter ${adapter.name} failed on ${input.chainId}:`, err);
    throw new UpstreamUnreachableError({
      stage: "adapter",
      detail: `adapter ${adapter.name} threw an unexpected fault: ${
        err instanceof Error ? err.message : String(err)
      } — result UNKNOWN, not a verified no-route.`,
      cause: err,
    });
  }
}
