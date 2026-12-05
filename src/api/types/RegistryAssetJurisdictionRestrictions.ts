import * as core from '../../core';

/**
 * Issuer-disclosure offering restrictions ENCODED AS DATA. POSTURE STATEMENT (read once, believe it everywhere): the registry ENCODES restrictions; it does NOT ENFORCE them — enforcement is a distribution-layer concern and this field is never a compliance promise.
 */
export interface RegistryAssetJurisdictionRestrictions {
  /** ISO-3166 codes excluded per issuer disclosure (Reg S: US/CA/GB/CH for RHJ Stock Tokens). */
  codes: string[];
  source: string;
  /** unix-seconds string. */
  asOf: string;
}

/**
 * Cast schema for the RegistryAssetJurisdictionRestrictions model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAssetJurisdictionRestrictions =
  core.cast.identity<RegistryAssetJurisdictionRestrictions>();

/**
 * Cast schema for mapping API responses to the RegistryAssetJurisdictionRestrictions application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetJurisdictionRestrictionsResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['codes', 'source', 'asOf']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return { ...__extras, codes: raw['codes'], source: raw['source'], asOf: raw['asOf'] };
  },
  ['codes', 'source', 'asOf'],
);

/**
 * Cast schema for mapping the RegistryAssetJurisdictionRestrictions application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetJurisdictionRestrictionsRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { codes: raw['codes'], source: raw['source'], asOf: raw['asOf'] };
  },
  ['codes', 'source', 'asOf'],
);
