import * as core from '../../../../core';

export interface RevokeSessionKeyResponse {
  revoked?: boolean;
  txHash?: string | null;
}

/**
 * Cast schema for the RevokeSessionKeyResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const revokeSessionKeyResponse = core.cast.identity<RevokeSessionKeyResponse>();

/**
 * Cast schema for mapping API responses to the RevokeSessionKeyResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const revokeSessionKeyResponseResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['revoked', 'txHash']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return { ...__extras, revoked: raw['revoked'], txHash: raw['txHash'] };
}, []);

/**
 * Cast schema for mapping the RevokeSessionKeyResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const revokeSessionKeyResponseRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return { revoked: raw['revoked'], txHash: raw['txHash'] };
}, []);
