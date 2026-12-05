import * as core from '../../core';

/**
 * What the settlement engine MUST know — a machine, not metadata.
 */
export interface RegistryAssetMechanics {
  /** Required when deployed. */
  decimals: number | null;
  /** true ⇒ exact-amount commit/reveal MUST refuse-or-wrap. */
  rebasing: boolean;
  /** > 0 ⇒ hard-refuse for exact-amount settlement. */
  transferFeeBps: number;
  /** ERC-777-style transfer hooks break reentrancy assumptions. */
  hooked: boolean;
  permitSupported: boolean;
}

/**
 * Cast schema for the RegistryAssetMechanics model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAssetMechanics = core.cast.identity<RegistryAssetMechanics>();

/**
 * Cast schema for mapping API responses to the RegistryAssetMechanics application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetMechanicsResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'decimals',
      'rebasing',
      'transferFeeBps',
      'hooked',
      'permitSupported',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      decimals: raw['decimals'],
      rebasing: raw['rebasing'],
      transferFeeBps: raw['transferFeeBps'],
      hooked: raw['hooked'],
      permitSupported: raw['permitSupported'],
    };
  },
  ['decimals', 'rebasing', 'transferFeeBps', 'hooked', 'permitSupported'],
);

/**
 * Cast schema for mapping the RegistryAssetMechanics application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetMechanicsRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      decimals: raw['decimals'],
      rebasing: raw['rebasing'],
      transferFeeBps: raw['transferFeeBps'],
      hooked: raw['hooked'],
      permitSupported: raw['permitSupported'],
    };
  },
  ['decimals', 'rebasing', 'transferFeeBps', 'hooked', 'permitSupported'],
);
