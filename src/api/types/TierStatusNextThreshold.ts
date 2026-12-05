import * as core from '../../core';

export interface TierStatusNextThreshold {
  tier?: string;
  threshold?: number;
  rebateRate?: string;
}

/**
 * Cast schema for the TierStatusNextThreshold model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const tierStatusNextThreshold = core.cast.identity<TierStatusNextThreshold>();

/**
 * Cast schema for mapping API responses to the TierStatusNextThreshold application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const tierStatusNextThresholdResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['tier', 'threshold', 'rebateRate']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return {
    ...__extras,
    tier: raw['tier'],
    threshold: raw['threshold'],
    rebateRate: raw['rebateRate'],
  };
}, []);

/**
 * Cast schema for mapping the TierStatusNextThreshold application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const tierStatusNextThresholdRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return { tier: raw['tier'], threshold: raw['threshold'], rebateRate: raw['rebateRate'] };
}, []);
