import * as core from '../../core';

export interface SessionKeyIssuedPolicyTokenCapsItem {
  symbol?: string;
  dailyLimit?: string;
}

/**
 * Cast schema for the SessionKeyIssuedPolicyTokenCapsItem model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const sessionKeyIssuedPolicyTokenCapsItem =
  core.cast.identity<SessionKeyIssuedPolicyTokenCapsItem>();

/**
 * Cast schema for mapping API responses to the SessionKeyIssuedPolicyTokenCapsItem application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const sessionKeyIssuedPolicyTokenCapsItemResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['symbol', 'dailyLimit']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return { ...__extras, symbol: raw['symbol'], dailyLimit: raw['dailyLimit'] };
}, []);

/**
 * Cast schema for mapping the SessionKeyIssuedPolicyTokenCapsItem application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const sessionKeyIssuedPolicyTokenCapsItemRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return { symbol: raw['symbol'], dailyLimit: raw['dailyLimit'] };
}, []);
