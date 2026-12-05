import * as core from '../../core';

export interface SettlementNetworkInfoTokensItem {
  symbol: string;
  address: string;
  decimals: number;
}

/**
 * Cast schema for the SettlementNetworkInfoTokensItem model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const settlementNetworkInfoTokensItem =
  core.cast.identity<SettlementNetworkInfoTokensItem>();

/**
 * Cast schema for mapping API responses to the SettlementNetworkInfoTokensItem application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const settlementNetworkInfoTokensItemResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['symbol', 'address', 'decimals']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      symbol: raw['symbol'],
      address: raw['address'],
      decimals: raw['decimals'],
    };
  },
  ['symbol', 'address', 'decimals'],
);

/**
 * Cast schema for mapping the SettlementNetworkInfoTokensItem application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const settlementNetworkInfoTokensItemRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { symbol: raw['symbol'], address: raw['address'], decimals: raw['decimals'] };
  },
  ['symbol', 'address', 'decimals'],
);
