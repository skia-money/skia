import * as core from '../../core';

export interface SessionKeyInfo {
  id: string;
  address: string;
  expiry: string;
  /** Decimal ETH amount (native cap). */
  dailyLimit: string;
  revoked: boolean;
}

/**
 * Cast schema for the SessionKeyInfo model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const sessionKeyInfo = core.cast.identity<SessionKeyInfo>();

/**
 * Cast schema for mapping API responses to the SessionKeyInfo application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const sessionKeyInfoResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['id', 'address', 'expiry', 'dailyLimit', 'revoked']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      id: raw['id'],
      address: raw['address'],
      expiry: raw['expiry'],
      dailyLimit: raw['dailyLimit'],
      revoked: raw['revoked'],
    };
  },
  ['id', 'address', 'expiry', 'dailyLimit', 'revoked'],
);

/**
 * Cast schema for mapping the SessionKeyInfo application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const sessionKeyInfoRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      id: raw['id'],
      address: raw['address'],
      expiry: raw['expiry'],
      dailyLimit: raw['dailyLimit'],
      revoked: raw['revoked'],
    };
  },
  ['id', 'address', 'expiry', 'dailyLimit', 'revoked'],
);
