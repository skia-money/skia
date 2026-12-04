/**
 * poros/router.ts — the Poros fallback-router registry (F-303, 2026-12-03).
 *
 * Relayer-first routing lives in quote-service.ts; this module owns the
 * ADAPTER registry and the venue-route resolution. Registering a new adapter
 * (mock CoW for AC-F303-03, 1inch later) is a one-line addition here — zero
 * changes to core quote logic.
 *
 * Honest failure semantics: a route that cannot be verified on-chain is NOT a
 * route. findPorosRoute returns null and the caller keeps its pre-Poros
 * behavior (relayer lane or the honest DB-simulated quote).
 */
import type { AdapterRoute, RouteAdapter } from "@/lib/server/poros/route-adapter";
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

/** Resolve the best executable venue route across adapters, or null. */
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
    // An adapter failure is an honest no-route, never a fabricated price.
    console.error(`[poros] adapter ${adapter.name} failed on ${input.chainId}:`, err);
    return null;
  }
}
