import * as core from '../../../../core';

export interface CreateSmartWalletRequest {
  label?: string;
}

/**
 * Cast schema for the CreateSmartWalletRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const createSmartWalletRequest = core.cast.identity<CreateSmartWalletRequest>();

/**
 * Cast schema for mapping API responses to the CreateSmartWalletRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const createSmartWalletRequestResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['label']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return { ...__extras, label: raw['label'] };
}, []);

/**
 * Cast schema for mapping the CreateSmartWalletRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const createSmartWalletRequestRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return { label: raw['label'] };
}, []);
