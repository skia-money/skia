import * as core from '../../core';

export interface RegistryResponseStaleDetailItem {
  /** Which property group breached (backing / control / reach / yield / …). */
  group: string;
  ageSeconds: number;
  breach: boolean;
}

/**
 * Cast schema for the RegistryResponseStaleDetailItem model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryResponseStaleDetailItem =
  core.cast.identity<RegistryResponseStaleDetailItem>();

/**
 * Cast schema for mapping API responses to the RegistryResponseStaleDetailItem application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryResponseStaleDetailItemResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['group', 'ageSeconds', 'breach']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      group: raw['group'],
      ageSeconds: raw['ageSeconds'],
      breach: raw['breach'],
    };
  },
  ['group', 'ageSeconds', 'breach'],
);

/**
 * Cast schema for mapping the RegistryResponseStaleDetailItem application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryResponseStaleDetailItemRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { group: raw['group'], ageSeconds: raw['ageSeconds'], breach: raw['breach'] };
  },
  ['group', 'ageSeconds', 'breach'],
);
