/**
 * poros/uniswap-v3.ts — Poros adapter #1: direct Uniswap v3 quoting (S-1 spike
 * proven live on Unichain Sepolia, 2026-12-03).
 *
 * How a quote is produced (read-only, eth_call only):
 *   1. factory.getPool(tokenIn, tokenOut, fee) across the configured tiers;
 *   2. skip pools with zero liquidity;
 *   3. QuoterV2.quoteExactInputSingle per surviving pool — the venue's OWN
 *      exact quote, price impact included;
 *   4. best amountOut wins; the response names the pool + fee tier.
 *
 * Every address below is pinned to a documented source (the Uniswap docs
 * repository); nothing is invented. Contract "fee" units are hundredths of a
 * bip (500 = 0.05% = 5 bps); the adapter reports TRUE bps.
 */
import { createPublicClient, defineChain, http, parseAbi, type Chain, type PublicClient } from "viem";
import {
  AdapterChainConfig,
  AdapterRoute,
  AdapterToken,
  RouteAdapter,
} from "@/lib/server/poros/route-adapter";
import type { ChainId } from "@/lib/wallet-types";

const FACTORY_ABI = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const POOL_ABI = parseAbi(["function liquidity() view returns (uint128)"]);
const QUOTER_ABI = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

/** Uniswap v3 contract fee units (hundredths of a bip) → true bps. */
function feeUnitToBps(feeUnits: number): number {
  return feeUnits / 100;
}

interface UniswapChainConfig extends AdapterChainConfig {
  /** Uniswap v3 contract fee units (100 | 500 | 3000 | 10000). */
  feeTiers: number[];
  factory: string;
  quoterV2: string;
}

const UNICHAIN_SEPOLIA: UniswapChainConfig = {
  chainId: "unichain",
  venueChainIdNumeric: 1301,
  rpcUrl: "https://sepolia.unichain.org",
  explorerUrl: "https://sepolia.uniscan.xyz",
  nativeSymbol: "ETH",
  feeTiers: [100, 500, 3000, 10000],
  tokens: {
    USDC: {
      symbol: "USDC",
      address: "0x31d0220469e10c4E71834a79b1f276d740d3768F",
      decimals: 6,
      source:
        "Circle USDC on Unichain Sepolia — Uniswap docs repo, content/unichain/technical-information/contract-addresses.mdx (and content/unichain/guides/transfer-usdc.mdx)",
    },
    WETH: {
      symbol: "WETH",
      address: "0x4200000000000000000000000000000000000006",
      decimals: 18,
      source:
        "Wrapped native on Unichain Sepolia — Uniswap docs repo, content/protocols/v3/deployments/v3-unichain-deployments.mdx",
    },
  },
  factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
  quoterV2: "0x6Dd37329A1A225a6Fca658265D460423DCafBF89",
  sources: [
    "Uniswap docs repo, content/protocols/v3/deployments/v3-unichain-deployments.mdx — Factory 0x1F98431c8aD98523631AE4a59f267346ea31F984, QuoterV2 0x6Dd37329A1A225a6Fca658265D460423DCafBF89, WETH 0x4200000000000000000000000000000000000006 (Unichain Sepolia column)",
    "Uniswap docs repo, content/unichain/technical-information/contract-addresses.mdx — Circle USDC 0x31d0220469e10c4E71834a79b1f276d740d3768F (Unichain Sepolia)",
    "S-1 spike (2026-12-03): all four USDC/WETH pools liquid on 1301; QuoterV2 quoted 10 USDC -> 0.000333 WETH and 1 WETH -> 17835.950862 USDC live",
  ],
};

/** Per-venue config: add a chain by appending here (AC-F303-03). */
const CHAIN_CONFIGS: Record<string, UniswapChainConfig> = {
  unichain: UNICHAIN_SEPOLIA,
};

const clientCache = new Map<number, PublicClient>();

function clientFor(cfg: UniswapChainConfig): PublicClient {
  const key = cfg.venueChainIdNumeric;
  let client = clientCache.get(key);
  if (!client) {
    const chain: Chain = defineChain({
      id: cfg.venueChainIdNumeric,
      name: `poros-venue-${cfg.venueChainIdNumeric}`,
      nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
      rpcUrls: { default: { http: [cfg.rpcUrl] } },
      testnet: true,
    });
    client = createPublicClient({ chain, transport: http(cfg.rpcUrl) });
    clientCache.set(key, client);
  }
  return client;
}

export class UniswapV3Adapter implements RouteAdapter {
  readonly name = "uniswap-v3";
  readonly chains: readonly ChainId[] = Object.values(CHAIN_CONFIGS).map((c) => c.chainId);

  tokens(chainId: ChainId): AdapterToken[] {
    const cfg = CHAIN_CONFIGS[chainId];
    return cfg ? Object.values(cfg.tokens) : [];
  }

  tokenDecimals(chainId: ChainId, symbol: string): number | null {
    const cfg = CHAIN_CONFIGS[chainId];
    const token = cfg?.tokens[symbol.toUpperCase()];
    return token ? token.decimals : null;
  }

  private venueAddress(chainId: ChainId, symbol: string): AdapterToken | null {
    const cfg = CHAIN_CONFIGS[chainId];
    return cfg?.tokens[symbol.toUpperCase()] ?? null;
  }

  async quote(input: {
    chainId: ChainId;
    tokenIn: string;
    tokenOut: string;
    amountInRaw: bigint;
  }): Promise<AdapterRoute | null> {
    const cfg = CHAIN_CONFIGS[input.chainId];
    if (!cfg) return null;
    const tokenIn = this.venueAddress(input.chainId, input.tokenIn);
    const tokenOut = this.venueAddress(input.chainId, input.tokenOut);
    if (!tokenIn || !tokenOut || input.amountInRaw <= 0n) return null;
    if (tokenIn.address.toLowerCase() === tokenOut.address.toLowerCase()) return null;

    const client = clientFor(cfg);
    const ZERO = "0x0000000000000000000000000000000000000000";

    // 1-2. discover liquid pools across the configured tiers
    const candidates: { pool: string; feeUnits: number }[] = [];
    for (const feeUnits of cfg.feeTiers) {
      try {
        const pool = await client.readContract({
          address: cfg.factory as `0x${string}`,
          abi: FACTORY_ABI,
          functionName: "getPool",
          args: [tokenIn.address as `0x${string}`, tokenOut.address as `0x${string}`, feeUnits],
        });
        if (pool === ZERO) continue;
        const liquidity = await client.readContract({
          address: pool as `0x${string}`,
          abi: POOL_ABI,
          functionName: "liquidity",
        });
        if (liquidity === 0n) continue;
        candidates.push({ pool, feeUnits });
      } catch {
        // a chain RPC hiccup on one tier must not kill the quote — skip the tier
        continue;
      }
    }
    if (candidates.length === 0) return null;

    // 3-4. the venue's own exact quote per pool; best amountOut wins
    let best: { out: bigint; pool: string; feeUnits: number } | null = null;
    for (const candidate of candidates) {
      try {
        const result = (await client.readContract({
          address: cfg.quoterV2 as `0x${string}`,
          abi: QUOTER_ABI,
          functionName: "quoteExactInputSingle",
          args: [
            {
              tokenIn: tokenIn.address as `0x${string}`,
              tokenOut: tokenOut.address as `0x${string}`,
              amountIn: input.amountInRaw,
              fee: candidate.feeUnits,
              sqrtPriceLimitX96: 0n,
            },
          ],
        })) as readonly [bigint, bigint, number, bigint];
        const out = result[0];
        if (out > 0n && (!best || out > best.out)) {
          best = { out, pool: candidate.pool, feeUnits: candidate.feeUnits };
        }
      } catch {
        // thin/one-sided pool reverts the simulation — skip it honestly
        continue;
      }
    }
    if (!best) return null;

    return {
      adapter: this.name,
      venueChainIdNumeric: cfg.venueChainIdNumeric,
      tokenInAddress: tokenIn.address,
      tokenOutAddress: tokenOut.address,
      amountOutRaw: best.out,
      poolAddress: best.pool,
      feeTierBps: feeUnitToBps(best.feeUnits),
      sources: cfg.sources,
    };
  }
}
