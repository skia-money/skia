import * as core from '../../core';

/**
 * C3b (ADDITIVE): binds the payment to the exact HTTP request it pays for — closes the cross-request replay gap. Validated when present.
 */
export interface SkiaPaymentRequestRequestBinding {
  method: string;
  path: string;
  bodyHash: string;
}

/**
 * Cast schema for the SkiaPaymentRequestRequestBinding model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const skiaPaymentRequestRequestBinding =
  core.cast.identity<SkiaPaymentRequestRequestBinding>();

/**
 * Cast schema for mapping API responses to the SkiaPaymentRequestRequestBinding application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const skiaPaymentRequestRequestBindingResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['method', 'path', 'bodyHash']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return { ...__extras, method: raw['method'], path: raw['path'], bodyHash: raw['bodyHash'] };
  },
  ['method', 'path', 'bodyHash'],
);

/**
 * Cast schema for mapping the SkiaPaymentRequestRequestBinding application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const skiaPaymentRequestRequestBindingRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { method: raw['method'], path: raw['path'], bodyHash: raw['bodyHash'] };
  },
  ['method', 'path', 'bodyHash'],
);
