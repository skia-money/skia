import * as core from '../../core';
import { RegistryAssetYieldAccrual, registryAssetYieldAccrual } from './RegistryAssetYieldAccrual';

/**
 * Selection-grade, never executable — quotes remain the only executable numbers (R5: integer bps + asOf, no floats).
 */
export interface RegistryAssetYield {
  /** 'Sky Savings Rate', 'validator rewards', … */
  source: string | null;
  accrual: RegistryAssetYieldAccrual;
  /** Integer bps (520 = 5.20%) — NEVER a float. */
  rateBps: number | null;
  /** unix-seconds string. */
  asOf: string | null;
}

export namespace RegistryAssetYield {
  export type Accrual = RegistryAssetYieldAccrual;
  export const Accrual = RegistryAssetYieldAccrual;
}

/**
 * Cast schema for the RegistryAssetYield model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAssetYield = core.cast.identity<RegistryAssetYield>();

/**
 * Cast schema for mapping API responses to the RegistryAssetYield application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetYieldResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['source', 'accrual', 'rateBps', 'asOf']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      source: raw['source'],
      accrual: raw['accrual'],
      rateBps: raw['rateBps'],
      asOf: raw['asOf'],
    };
  },
  ['source', 'accrual', 'rateBps', 'asOf'],
);

/**
 * Cast schema for mapping the RegistryAssetYield application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetYieldRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      source: raw['source'],
      accrual: raw['accrual'],
      rateBps: raw['rateBps'],
      asOf: raw['asOf'],
    };
  },
  ['source', 'accrual', 'rateBps', 'asOf'],
);
