import { SkiaChainId, skiaChainId } from '../../../../types/SkiaChainId';

export interface GetQuoteRequest {
  /** App-chain STRING key — never a numeric EIP-155 id on the REST surface. Twelve keys are wire-accepted: eight live (each backed by a canonical testnet deployment — ethereum/arbitrum/base/robinhood/mantle/ink/ xlayer/monad) + four dormant (taiko/bsc/polygon/hyperevm — kept for backward compatibility; status "dormant", no network backing, settle DB-simulated with honest labels; hyperevm is STAGED with its deployment pre-verified in simulation; the SDK refuses dormant keys client-side via assertQuoteInput). Round-13 (E), B-6: this count matches SkiaChainId (8 live + 4 dormant) and info.x-testnet — the pre-monad, pre-hyperevm "ten keys / seven live" fossil is retired. Numeric EIP-155 aliases are an MCP-layer convenience (CHAIN_INPUT enum), NOT a REST contract. ALIAS DISCIPLINE (R4-26): numeric aliases resolve to TESTNET settlementChainIdNumeric values ONLY; mainnet labels are forbidden pre-mainnet (MCP schema v0.1.2 carries the same sentence). (CR-3) */
  chainId: SkiaChainId;
  /** Symbol or token address; validated server-side. Accepted symbols: USDC, DAI, USDT, USDS, GHO, LUSD, PYUSD. Only USDC and DAI are canonically deployed (MockUSDC / MockDAI) — see info.x-token-tiers. Testnet "USDC" is MockUSDC, NOT Circle's USDC. */
  tokenIn: string;
  /** Same accepted set as tokenIn. */
  tokenOut: string;
  /** Decimal string (R4-25 pattern). */
  amountIn: string;
  /** Optional requested quote expiry (ISO date-time). Previously undocumented; now specced (CR-9). */
  expiry?: string;
}
