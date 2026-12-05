import * as core from '../../core';
import { RegistryAssetBackingModel, registryAssetBackingModel } from './RegistryAssetBackingModel';

export interface RegistryAssetBacking {
  /** v0.2.0 adds native-gas (the chain's native gas asset — e.g. the X Layer ETH support row of a declared STAKE route). */
  model: RegistryAssetBackingModel;
  /** ERC-4626 asset() / LST underlying / wrap target. */
  underlyingSymbol: string | null;
  /** Citable: 'Sky', 'Coinbase Custody', 'Skia mock — testnet only'. */
  counterparty: string | null;
  note: string | null;
}

export namespace RegistryAssetBacking {
  export type Model = RegistryAssetBackingModel;
  export const Model = RegistryAssetBackingModel;
}

/**
 * Cast schema for the RegistryAssetBacking model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAssetBacking = core.cast.identity<RegistryAssetBacking>();

/**
 * Cast schema for mapping API responses to the RegistryAssetBacking application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetBackingResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['model', 'underlyingSymbol', 'counterparty', 'note']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      model: raw['model'],
      underlyingSymbol: raw['underlyingSymbol'],
      counterparty: raw['counterparty'],
      note: raw['note'],
    };
  },
  ['model', 'underlyingSymbol', 'counterparty', 'note'],
);

/**
 * Cast schema for mapping the RegistryAssetBacking application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetBackingRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      model: raw['model'],
      underlyingSymbol: raw['underlyingSymbol'],
      counterparty: raw['counterparty'],
      note: raw['note'],
    };
  },
  ['model', 'underlyingSymbol', 'counterparty', 'note'],
);
