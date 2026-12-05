import * as core from '../../core';

/**
 * Echo when the quote is chain-backed (additive; CR-8). Same shape-lite as WalletSummary.settlementNetwork — the REAL chain facts for signing.
 */
export interface QuoteResponseSettlementNetwork {
  key?: string;
  /** REAL EIP-155 id inside the EIP-712 domain. */
  chainIdNumeric?: number;
  explorerUrl?: string | null;
}

/**
 * Cast schema for the QuoteResponseSettlementNetwork model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const quoteResponseSettlementNetwork = core.cast.identity<QuoteResponseSettlementNetwork>();

/**
 * Cast schema for mapping API responses to the QuoteResponseSettlementNetwork application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const quoteResponseSettlementNetworkResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['key', 'chainIdNumeric', 'explorerUrl']);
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
    explorerUrl: raw['explorerUrl'],
  };
}, []);

/**
 * Cast schema for mapping the QuoteResponseSettlementNetwork application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const quoteResponseSettlementNetworkRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return {
    key: raw['key'],
    chainIdNumeric: raw['chainIdNumeric'],
    explorerUrl: raw['explorerUrl'],
  };
}, []);
