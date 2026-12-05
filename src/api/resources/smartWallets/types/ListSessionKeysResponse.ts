import * as core from '../../../../core';
import {
  SessionKeyInfo,
  sessionKeyInfo,
  sessionKeyInfoRequest,
  sessionKeyInfoResponse,
} from '../../../types/SessionKeyInfo';

export interface ListSessionKeysResponse {
  sessionKeys?: SessionKeyInfo[];
}

/**
 * Cast schema for the ListSessionKeysResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const listSessionKeysResponse = core.cast.identity<ListSessionKeysResponse>();

/**
 * Cast schema for mapping API responses to the ListSessionKeysResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const listSessionKeysResponseResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['sessionKeys']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return {
    ...__extras,
    sessionKeys: Array.isArray(raw['sessionKeys'])
      ? (raw['sessionKeys'] as any[]).map((v: any) =>
          v == null ? v : sessionKeyInfoResponse.parse(v),
        )
      : (raw['sessionKeys'] as any),
  };
}, []);

/**
 * Cast schema for mapping the ListSessionKeysResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const listSessionKeysResponseRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return {
    sessionKeys: Array.isArray(raw['sessionKeys'])
      ? (raw['sessionKeys'] as any[]).map((v: any) =>
          v == null ? v : sessionKeyInfoRequest.parse(v),
        )
      : (raw['sessionKeys'] as any),
  };
}, []);
