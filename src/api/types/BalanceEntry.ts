import * as core from '../../core';
import { SkiaChainId, skiaChainId } from './SkiaChainId';
import { BalanceEntrySource, balanceEntrySource } from './BalanceEntrySource';

export interface BalanceEntry {
  /** App-chain key. 8 live + 4 dormant (taiko/bsc/polygon/hyperevm — wire-accepted only; no deployment; the SDK refuses them client-side; hyperevm is staged with its deployment pre-verified in simulation — mainnet id 999 probe-verified, testnet 998). monad joined LIVE in v0.4.5 via DEPLOYMENT REPRODUCTION (canonical set replayed from the recovered salts/initcodes by a non-original wallet, 2026-11-19, battery green): mainnet id 143, testnet id 10143 — both probe-verified via eth_chainId (rpc.monad.xyz / rpc-testnet.monadinfra.com). ROBINHOOD MAINNET FACT (probe-verified 2026-11-19): Robinhood Chain mainnet EXISTS — id 4663 (eth_chainId 0x1237); the testnet id 46630 remains the settlement + alias lane pre-mainnet-integration. ALIAS DISCIPLINE (R4-26): where numeric EIP-155 ids are accepted (MCP layer), they resolve to TESTNET settlementChainIdNumeric values only — mainnet labels are forbidden pre-mainnet (MCP schema v0.1.2 carries the same sentence); the MCP numeric alias additions (4663 / 143 / 10143 / 998 / 999) are queued for the v0.1.4 regen so runtime and docs move together. */
  chain: SkiaChainId;
  token: string;
  /** Decimal string. */
  amount: string;
  /** Computed at the $1.00 testnet peg — a FICTION for mock tokens, not a price oracle; never displayed as market value (R4-27). */
  usdValue: string;
  tokenAddress: string;
  source?: BalanceEntrySource;
}

export namespace BalanceEntry {
  export type Source = BalanceEntrySource;
  export const Source = BalanceEntrySource;
}

/**
 * Cast schema for the BalanceEntry model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const balanceEntry = core.cast.identity<BalanceEntry>();

/**
 * Cast schema for mapping API responses to the BalanceEntry application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const balanceEntryResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'chain',
      'token',
      'amount',
      'usdValue',
      'tokenAddress',
      'source',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      chain: raw['chain'],
      token: raw['token'],
      amount: raw['amount'],
      usdValue: raw['usdValue'],
      tokenAddress: raw['tokenAddress'],
      source: raw['source'],
    };
  },
  ['chain', 'token', 'amount', 'usdValue', 'tokenAddress'],
);

/**
 * Cast schema for mapping the BalanceEntry application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const balanceEntryRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      chain: raw['chain'],
      token: raw['token'],
      amount: raw['amount'],
      usdValue: raw['usdValue'],
      tokenAddress: raw['tokenAddress'],
      source: raw['source'],
    };
  },
  ['chain', 'token', 'amount', 'usdValue', 'tokenAddress'],
);
