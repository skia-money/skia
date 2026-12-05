import * as core from '../../core';

/**
 * The per-chain row IS the reach record.
 */
export interface RegistryAssetReach {
  /** Informational Phase 2; executable Phase 3 (R2). */
  collateralVenues: string[];
  /** e.g. 'x402 services price in USDC on Base'. */
  paymentRailNote: string | null;
}

/**
 * Cast schema for the RegistryAssetReach model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAssetReach = core.cast.identity<RegistryAssetReach>();

/**
 * Cast schema for mapping API responses to the RegistryAssetReach application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetReachResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['collateralVenues', 'paymentRailNote']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      collateralVenues: raw['collateralVenues'],
      paymentRailNote: raw['paymentRailNote'],
    };
  },
  ['collateralVenues', 'paymentRailNote'],
);

/**
 * Cast schema for mapping the RegistryAssetReach application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetReachRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { collateralVenues: raw['collateralVenues'], paymentRailNote: raw['paymentRailNote'] };
  },
  ['collateralVenues', 'paymentRailNote'],
);
