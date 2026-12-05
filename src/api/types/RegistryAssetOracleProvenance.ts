import * as core from '../../core';
import {
  RegistryAssetOracleProvenanceSource,
  registryAssetOracleProvenanceSource,
} from './RegistryAssetOracleProvenanceSource';

/**
 * LIVE FIELD, re-attested on its OWN verifyCadenceSeconds (the Tydro rule, R-CG4): provenance is a property of a MOMENT, not a protocol — Tydro migrated Chaos->Chainlink within 7 months of launch. Past cadence, provenance DEGRADES to absent + a staleDetail breach at read (dormant rows carry the same clock as live ones — an attestation nobody re-verifies rots LOUDLY, not silently). feedAddress stays null until pinned by a real chain read at F1.
 */
export interface RegistryAssetOracleProvenance {
  /** chainlink | chaos | redstone | ... (extensible). */
  provider: string;
  /** null = pending-pin at F1 rehearsal — never fabricated. */
  feedAddress: string | null;
  redundancy: string[];
  /** unix-seconds string — the moment this was true. */
  asOf: string;
  /** re-attestation cadence; the read-time staleness clock. */
  verifyCadenceSeconds: number;
  source: RegistryAssetOracleProvenanceSource;
  /** same shape as legalClassCitations items. */
  citation: Record<string, unknown> | null;
}

export namespace RegistryAssetOracleProvenance {
  export type Source = RegistryAssetOracleProvenanceSource;
  export const Source = RegistryAssetOracleProvenanceSource;
}

/**
 * Cast schema for the RegistryAssetOracleProvenance model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAssetOracleProvenance = core.cast.identity<RegistryAssetOracleProvenance>();

/**
 * Cast schema for mapping API responses to the RegistryAssetOracleProvenance application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetOracleProvenanceResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'provider',
      'feedAddress',
      'redundancy',
      'asOf',
      'verifyCadenceSeconds',
      'source',
      'citation',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      provider: raw['provider'],
      feedAddress: raw['feedAddress'],
      redundancy: raw['redundancy'],
      asOf: raw['asOf'],
      verifyCadenceSeconds: raw['verifyCadenceSeconds'],
      source: raw['source'],
      citation: raw['citation'],
    };
  },
  ['provider', 'feedAddress', 'redundancy', 'asOf', 'verifyCadenceSeconds', 'source', 'citation'],
);

/**
 * Cast schema for mapping the RegistryAssetOracleProvenance application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetOracleProvenanceRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      provider: raw['provider'],
      feedAddress: raw['feedAddress'],
      redundancy: raw['redundancy'],
      asOf: raw['asOf'],
      verifyCadenceSeconds: raw['verifyCadenceSeconds'],
      source: raw['source'],
      citation: raw['citation'],
    };
  },
  ['provider', 'feedAddress', 'redundancy', 'asOf', 'verifyCadenceSeconds', 'source', 'citation'],
);
