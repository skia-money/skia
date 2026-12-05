import * as core from '../../core';
import { SkiaChainId, skiaChainId } from './SkiaChainId';
import { QuoteResponseTier, quoteResponseTier } from './QuoteResponseTier';
import { QuoteResponseLayer, quoteResponseLayer } from './QuoteResponseLayer';
import {
  QuoteResponseSettlementMode,
  quoteResponseSettlementMode,
} from './QuoteResponseSettlementMode';
import {
  QuoteResponseSettlementNetwork,
  quoteResponseSettlementNetwork,
  quoteResponseSettlementNetworkRequest,
  quoteResponseSettlementNetworkResponse,
} from './QuoteResponseSettlementNetwork';
import {
  UnsignedIntent,
  unsignedIntent,
  unsignedIntentRequest,
  unsignedIntentResponse,
} from './UnsignedIntent';

export interface QuoteResponse {
  quoteId: string;
  /** App-chain key. 8 live + 4 dormant (taiko/bsc/polygon/hyperevm — wire-accepted only; no deployment; the SDK refuses them client-side; hyperevm is staged with its deployment pre-verified in simulation — mainnet id 999 probe-verified, testnet 998). monad joined LIVE in v0.4.5 via DEPLOYMENT REPRODUCTION (canonical set replayed from the recovered salts/initcodes by a non-original wallet, 2026-11-19, battery green): mainnet id 143, testnet id 10143 — both probe-verified via eth_chainId (rpc.monad.xyz / rpc-testnet.monadinfra.com). ROBINHOOD MAINNET FACT (probe-verified 2026-11-19): Robinhood Chain mainnet EXISTS — id 4663 (eth_chainId 0x1237); the testnet id 46630 remains the settlement + alias lane pre-mainnet-integration. ALIAS DISCIPLINE (R4-26): where numeric EIP-155 ids are accepted (MCP layer), they resolve to TESTNET settlementChainIdNumeric values only — mainnet labels are forbidden pre-mainnet (MCP schema v0.1.2 carries the same sentence); the MCP numeric alias additions (4663 / 143 / 10143 / 998 / 999) are queued for the v0.1.4 regen so runtime and docs move together. */
  chainId: SkiaChainId;
  tokenIn: string;
  tokenOut: string;
  /** Decimal string, echoed. */
  amountIn: string;
  /** Decimal string. */
  amountOut: string;
  rate: string;
  /** Spread in bps, e.g. '6'. */
  fee: string;
  /** Dynamic fee actually applied, e.g. '12.35 bps' (CR-8). */
  dynamicFeeApplied?: string;
  /** Caller tier at quote time. */
  tier?: QuoteResponseTier;
  layer?: QuoteResponseLayer;
  /** QUOTE-TIME honesty signal (R4-17; SHIPPED v0.4.5 — the prose promised it, the schema now carries it, the server emits it): "on-chain" = this quote settles through a REAL SwapERC20 transaction (chain-backed); "simulated" = DB-simulated. Same predicate reveal uses (isChainBacked); front ends MUST surface it and MUST NOT link a simulated result to an explorer. Clients on older specs derive it from onChain at reveal when absent. */
  settlementMode?: QuoteResponseSettlementMode;
  /** Echo when the quote is chain-backed (additive; CR-8). Same shape-lite as WalletSummary.settlementNetwork — the REAL chain facts for signing. */
  settlementNetwork?: QuoteResponseSettlementNetwork;
  expiry: string;
  /** The COMPLETE SwapERC20 order skeleton, signed by the maker (relayer) with EIP-712 (domain: SwapERC20, version 4, chainId, verifyingContract). This signature is the taker's exit capability: the order is verifiable and self-settleable on-chain. Reveal must echo these fields exactly. WIRE NAME STAYS `unsignedIntent` (R2-7 stability) even though the object CARRIES the maker's signature — the SDK type is honestly `MakerIntent`; the MCP surface already says signedOrder.
   */
  unsignedIntent: UnsignedIntent;
  /** MIRROR of unsignedIntent.signerWallet — the signed intent is authoritative. */
  signerWallet: string;
  /** MIRROR of unsignedIntent.signerToken (tokenOut as token address). */
  signerToken: string;
  /** MIRROR of unsignedIntent.signerAmount (tokenOut amount in base units). */
  signerAmount: string;
  /** MIRROR of unsignedIntent.senderToken (tokenIn as token address). */
  senderToken: string;
  /** MIRROR of unsignedIntent.senderAmount (tokenIn amount in base units). */
  senderAmount: string;
  /** MIRROR of unsignedIntent.protocolFee (AirSwap protocol fee bps for the order struct). */
  protocolFee: string;
}

export namespace QuoteResponse {
  export type Tier = QuoteResponseTier;
  export const Tier = QuoteResponseTier;
  export type Layer = QuoteResponseLayer;
  export const Layer = QuoteResponseLayer;
  export type SettlementMode = QuoteResponseSettlementMode;
  export const SettlementMode = QuoteResponseSettlementMode;
  export interface SettlementNetwork {
    key?: QuoteResponseSettlementNetwork['key'];
    chainIdNumeric?: QuoteResponseSettlementNetwork['chainIdNumeric'];
    explorerUrl?: QuoteResponseSettlementNetwork['explorerUrl'];
  }
}

/**
 * Cast schema for the QuoteResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const quoteResponse = core.cast.identity<QuoteResponse>();

/**
 * Cast schema for mapping API responses to the QuoteResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const quoteResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'quoteId',
      'chainId',
      'tokenIn',
      'tokenOut',
      'amountIn',
      'amountOut',
      'rate',
      'fee',
      'dynamicFeeApplied',
      'tier',
      'layer',
      'settlementMode',
      'settlementNetwork',
      'expiry',
      'unsignedIntent',
      'signerWallet',
      'signerToken',
      'signerAmount',
      'senderToken',
      'senderAmount',
      'protocolFee',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      quoteId: raw['quoteId'],
      chainId: raw['chainId'],
      tokenIn: raw['tokenIn'],
      tokenOut: raw['tokenOut'],
      amountIn: raw['amountIn'],
      amountOut: raw['amountOut'],
      rate: raw['rate'],
      fee: raw['fee'],
      dynamicFeeApplied: raw['dynamicFeeApplied'],
      tier: raw['tier'],
      layer: raw['layer'],
      settlementMode: raw['settlementMode'],
      settlementNetwork:
        raw['settlementNetwork'] == null
          ? raw['settlementNetwork']
          : quoteResponseSettlementNetworkResponse.parse(raw['settlementNetwork']),
      expiry: raw['expiry'],
      unsignedIntent:
        raw['unsignedIntent'] == null
          ? raw['unsignedIntent']
          : unsignedIntentResponse.parse(raw['unsignedIntent']),
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      protocolFee: raw['protocolFee'],
    };
  },
  [
    'quoteId',
    'chainId',
    'tokenIn',
    'tokenOut',
    'amountIn',
    'amountOut',
    'rate',
    'fee',
    'expiry',
    'unsignedIntent',
    'signerWallet',
    'signerToken',
    'signerAmount',
    'senderToken',
    'senderAmount',
    'protocolFee',
  ],
);

/**
 * Cast schema for mapping the QuoteResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const quoteResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      quoteId: raw['quoteId'],
      chainId: raw['chainId'],
      tokenIn: raw['tokenIn'],
      tokenOut: raw['tokenOut'],
      amountIn: raw['amountIn'],
      amountOut: raw['amountOut'],
      rate: raw['rate'],
      fee: raw['fee'],
      dynamicFeeApplied: raw['dynamicFeeApplied'],
      tier: raw['tier'],
      layer: raw['layer'],
      settlementMode: raw['settlementMode'],
      settlementNetwork:
        raw['settlementNetwork'] == null
          ? raw['settlementNetwork']
          : quoteResponseSettlementNetworkRequest.parse(raw['settlementNetwork']),
      expiry: raw['expiry'],
      unsignedIntent:
        raw['unsignedIntent'] == null
          ? raw['unsignedIntent']
          : unsignedIntentRequest.parse(raw['unsignedIntent']),
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      protocolFee: raw['protocolFee'],
    };
  },
  [
    'quoteId',
    'chainId',
    'tokenIn',
    'tokenOut',
    'amountIn',
    'amountOut',
    'rate',
    'fee',
    'expiry',
    'unsignedIntent',
    'signerWallet',
    'signerToken',
    'signerAmount',
    'senderToken',
    'senderAmount',
    'protocolFee',
  ],
);
