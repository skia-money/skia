import * as core from '../../core';

/**
 * Time-anchored, per-route — never 'blocks' (R4).
 */
export interface RegistryRouteLatencySeconds {
  typical: number;
  /** null = unbounded queue — the honest shape for exit queues (R4-20). */
  worst: number | null;
}

/**
 * Cast schema for the RegistryRouteLatencySeconds model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryRouteLatencySeconds = core.cast.identity<RegistryRouteLatencySeconds>();

/**
 * Cast schema for mapping API responses to the RegistryRouteLatencySeconds application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryRouteLatencySecondsResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['typical', 'worst']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return { ...__extras, typical: raw['typical'], worst: raw['worst'] };
  },
  ['typical', 'worst'],
);

/**
 * Cast schema for mapping the RegistryRouteLatencySeconds application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryRouteLatencySecondsRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { typical: raw['typical'], worst: raw['worst'] };
  },
  ['typical', 'worst'],
);
