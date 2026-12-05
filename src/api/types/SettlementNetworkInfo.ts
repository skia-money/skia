import * as core from '../../core';
import { SkiaChainId, skiaChainId } from './SkiaChainId';
import {
  SettlementNetworkInfoTokensItem,
  settlementNetworkInfoTokensItem,
  settlementNetworkInfoTokensItemRequest,
  settlementNetworkInfoTokensItemResponse,
} from './SettlementNetworkInfoTokensItem';
import { SettlementNetworkInfoTokens } from './SettlementNetworkInfoTokens';

/**
 * The REAL chain facts: chainIdNumeric here is the EIP-155 id the EIP-712 domain is built from — PREFER over label ids (R2-2).
 */
export interface SettlementNetworkInfo {
  /** e.g. 'arbitrum-sepolia'. */
  key: string;
  chainIdNumeric: number;
  /** App-chain key. 8 live + 4 dormant (taiko/bsc/polygon/hyperevm — wire-accepted only; no deployment; the SDK refuses them client-side; hyperevm is staged with its deployment pre-verified in simulation — mainnet id 999 probe-verified, testnet 998). monad joined LIVE in v0.4.5 via DEPLOYMENT REPRODUCTION (canonical set replayed from the recovered salts/initcodes by a non-original wallet, 2026-11-19, battery green): mainnet id 143, testnet id 10143 — both probe-verified via eth_chainId (rpc.monad.xyz / rpc-testnet.monadinfra.com). ROBINHOOD MAINNET FACT (probe-verified 2026-11-19): Robinhood Chain mainnet EXISTS — id 4663 (eth_chainId 0x1237); the testnet id 46630 remains the settlement + alias lane pre-mainnet-integration. ALIAS DISCIPLINE (R4-26): where numeric EIP-155 ids are accepted (MCP layer), they resolve to TESTNET settlementChainIdNumeric values only — mainnet labels are forbidden pre-mainnet (MCP schema v0.1.2 carries the same sentence); the MCP numeric alias additions (4663 / 143 / 10143 / 998 / 999) are queued for the v0.1.4 regen so runtime and docs move together. */
  backedChain: SkiaChainId;
  explorerUrl?: string | null;
  swapErc20: string;
  tokens: SettlementNetworkInfoTokensItem[];
  /** Live RPC reachability probe at read time. */
  reachable: boolean;
}

export namespace SettlementNetworkInfo {
  export type Tokens = SettlementNetworkInfoTokens;
  export namespace Tokens {
    export type Item = SettlementNetworkInfoTokensItem;
  }
}

/**
 * Cast schema for the SettlementNetworkInfo model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const settlementNetworkInfo = core.cast.identity<SettlementNetworkInfo>();

/**
 * Cast schema for mapping API responses to the SettlementNetworkInfo application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const settlementNetworkInfoResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'key',
      'chainIdNumeric',
      'backedChain',
      'explorerUrl',
      'swapErc20',
      'tokens',
      'reachable',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      key: raw['key'],
      chainIdNumeric: raw['chainIdNumeric'],
      backedChain: raw['backedChain'],
      explorerUrl: raw['explorerUrl'],
      swapErc20: raw['swapErc20'],
      tokens: Array.isArray(raw['tokens'])
        ? (raw['tokens'] as any[]).map((v: any) =>
            v == null ? v : settlementNetworkInfoTokensItemResponse.parse(v),
          )
        : (raw['tokens'] as any),
      reachable: raw['reachable'],
    };
  },
  ['key', 'chainIdNumeric', 'backedChain', 'swapErc20', 'tokens', 'reachable'],
);

/**
 * Cast schema for mapping the SettlementNetworkInfo application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const settlementNetworkInfoRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      key: raw['key'],
      chainIdNumeric: raw['chainIdNumeric'],
      backedChain: raw['backedChain'],
      explorerUrl: raw['explorerUrl'],
      swapErc20: raw['swapErc20'],
      tokens: Array.isArray(raw['tokens'])
        ? (raw['tokens'] as any[]).map((v: any) =>
            v == null ? v : settlementNetworkInfoTokensItemRequest.parse(v),
          )
        : (raw['tokens'] as any),
      reachable: raw['reachable'],
    };
  },
  ['key', 'chainIdNumeric', 'backedChain', 'swapErc20', 'tokens', 'reachable'],
);
