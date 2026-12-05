import * as core from '../../core';

/**
 * THE OPINION NAMESPACE (R-CG2 — facts-not-advice made structural): advisory content lives ONLY here, is dated (asOf REQUIRED, invariant-enforced), and is NEVER an input to quote construction, NEVER returned on quote/commit/reveal paths — quotes remain the only executable numbers (R5). Registry-reads-only. Coarse labels only — no deep scoring until real usage data exists. Every note begins 'DIRECTIONAL OPINION, NOT FACT'.
 */
export interface RegistryAssetOpinion {
  maturityNote: string | null;
  /** coarse label only — no taxonomy until usage data justifies one. */
  riskTier: string | null;
  /** tvl | audit-count | incident-history | ... — what the opinion rests on. */
  basis: string | null;
  /** unix-seconds string — opinion is dated, always. */
  asOf: string;
}

/**
 * Cast schema for the RegistryAssetOpinion model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAssetOpinion = core.cast.identity<RegistryAssetOpinion>();

/**
 * Cast schema for mapping API responses to the RegistryAssetOpinion application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetOpinionResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['maturityNote', 'riskTier', 'basis', 'asOf']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      maturityNote: raw['maturityNote'],
      riskTier: raw['riskTier'],
      basis: raw['basis'],
      asOf: raw['asOf'],
    };
  },
  ['maturityNote', 'riskTier', 'basis', 'asOf'],
);

/**
 * Cast schema for mapping the RegistryAssetOpinion application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetOpinionRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      maturityNote: raw['maturityNote'],
      riskTier: raw['riskTier'],
      basis: raw['basis'],
      asOf: raw['asOf'],
    };
  },
  ['maturityNote', 'riskTier', 'basis', 'asOf'],
);
