import * as core from '../../core';

export interface SkiaPaymentRequestAsset {
  tokenAddress: string;
  symbol: string;
  decimals: number;
}

/**
 * Cast schema for the SkiaPaymentRequestAsset model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const skiaPaymentRequestAsset = core.cast.identity<SkiaPaymentRequestAsset>();

/**
 * Cast schema for mapping API responses to the SkiaPaymentRequestAsset application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const skiaPaymentRequestAssetResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['tokenAddress', 'symbol', 'decimals']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      tokenAddress: raw['tokenAddress'],
      symbol: raw['symbol'],
      decimals: raw['decimals'],
    };
  },
  ['tokenAddress', 'symbol', 'decimals'],
);

/**
 * Cast schema for mapping the SkiaPaymentRequestAsset application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const skiaPaymentRequestAssetRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { tokenAddress: raw['tokenAddress'], symbol: raw['symbol'], decimals: raw['decimals'] };
  },
  ['tokenAddress', 'symbol', 'decimals'],
);
