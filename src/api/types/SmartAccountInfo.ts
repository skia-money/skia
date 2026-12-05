import * as core from '../../core';
import { SmartAccountInfoKind, smartAccountInfoKind } from './SmartAccountInfoKind';
import {
  SessionKeyInfo,
  sessionKeyInfo,
  sessionKeyInfoRequest,
  sessionKeyInfoResponse,
} from './SessionKeyInfo';

export interface SmartAccountInfo {
  kind: SmartAccountInfoKind;
  deployed: boolean;
  /** Canonical eth-infinitism EntryPoint v0.7 singleton. */
  entryPoint: string;
  accountFactory: string;
  paymaster: string;
  accountSalt: string;
  sessionKeys: SessionKeyInfo[];
}

export namespace SmartAccountInfo {
  export type Kind = SmartAccountInfoKind;
  export const Kind = SmartAccountInfoKind;
}

/**
 * Cast schema for the SmartAccountInfo model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const smartAccountInfo = core.cast.identity<SmartAccountInfo>();

/**
 * Cast schema for mapping API responses to the SmartAccountInfo application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const smartAccountInfoResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'kind',
      'deployed',
      'entryPoint',
      'accountFactory',
      'paymaster',
      'accountSalt',
      'sessionKeys',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      kind: raw['kind'],
      deployed: raw['deployed'],
      entryPoint: raw['entryPoint'],
      accountFactory: raw['accountFactory'],
      paymaster: raw['paymaster'],
      accountSalt: raw['accountSalt'],
      sessionKeys: Array.isArray(raw['sessionKeys'])
        ? (raw['sessionKeys'] as any[]).map((v: any) =>
            v == null ? v : sessionKeyInfoResponse.parse(v),
          )
        : (raw['sessionKeys'] as any),
    };
  },
  ['kind', 'deployed', 'entryPoint', 'accountFactory', 'paymaster', 'accountSalt', 'sessionKeys'],
);

/**
 * Cast schema for mapping the SmartAccountInfo application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const smartAccountInfoRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      kind: raw['kind'],
      deployed: raw['deployed'],
      entryPoint: raw['entryPoint'],
      accountFactory: raw['accountFactory'],
      paymaster: raw['paymaster'],
      accountSalt: raw['accountSalt'],
      sessionKeys: Array.isArray(raw['sessionKeys'])
        ? (raw['sessionKeys'] as any[]).map((v: any) =>
            v == null ? v : sessionKeyInfoRequest.parse(v),
          )
        : (raw['sessionKeys'] as any),
    };
  },
  ['kind', 'deployed', 'entryPoint', 'accountFactory', 'paymaster', 'accountSalt', 'sessionKeys'],
);
