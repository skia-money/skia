import * as core from '../../core';
import {
  SessionKeyIssuedPolicy,
  sessionKeyIssuedPolicy,
  sessionKeyIssuedPolicyRequest,
  sessionKeyIssuedPolicyResponse,
} from './SessionKeyIssuedPolicy';
import { SessionKeyIssuedPolicyTokenCaps } from './SessionKeyIssuedPolicyTokenCaps';
import { SessionKeyIssuedPolicyTokenCapsItem } from './SessionKeyIssuedPolicyTokenCapsItem';

export interface SessionKeyIssued {
  id: string;
  address: string;
  /** Returned ONCE. TESTNET CUSTODIAL: key material is also stored server-side (dev storage). */
  privateKey: string;
  expiry: string;
  dailyLimit: string;
  /** HUMAN-units per-token 24h outflow cap echoed back (the request's dailyTokenLimit; default 250.0). Raw-unit caps per token live in policy.tokenCaps. */
  dailyTokenLimit: string;
  policy: SessionKeyIssuedPolicy;
}

export namespace SessionKeyIssued {
  export interface Policy {
    targets?: SessionKeyIssuedPolicy['targets'];
    selectors?: SessionKeyIssuedPolicy['selectors'];
    makers?: SessionKeyIssuedPolicy['makers'];
    tokenCaps?: SessionKeyIssuedPolicy['tokenCaps'];
    note?: SessionKeyIssuedPolicy['note'];
  }
  export namespace Policy {
    export type TokenCaps = SessionKeyIssuedPolicyTokenCaps;
    export namespace TokenCaps {
      export type Item = SessionKeyIssuedPolicyTokenCapsItem;
    }
  }
}

/**
 * Cast schema for the SessionKeyIssued model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const sessionKeyIssued = core.cast.identity<SessionKeyIssued>();

/**
 * Cast schema for mapping API responses to the SessionKeyIssued application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const sessionKeyIssuedResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'id',
      'address',
      'privateKey',
      'expiry',
      'dailyLimit',
      'dailyTokenLimit',
      'policy',
    ]);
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
      privateKey: raw['privateKey'],
      expiry: raw['expiry'],
      dailyLimit: raw['dailyLimit'],
      dailyTokenLimit: raw['dailyTokenLimit'],
      policy:
        raw['policy'] == null ? raw['policy'] : sessionKeyIssuedPolicyResponse.parse(raw['policy']),
    };
  },
  ['id', 'address', 'privateKey', 'expiry', 'dailyLimit', 'dailyTokenLimit', 'policy'],
);

/**
 * Cast schema for mapping the SessionKeyIssued application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const sessionKeyIssuedRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      id: raw['id'],
      address: raw['address'],
      privateKey: raw['privateKey'],
      expiry: raw['expiry'],
      dailyLimit: raw['dailyLimit'],
      dailyTokenLimit: raw['dailyTokenLimit'],
      policy:
        raw['policy'] == null ? raw['policy'] : sessionKeyIssuedPolicyRequest.parse(raw['policy']),
    };
  },
  ['id', 'address', 'privateKey', 'expiry', 'dailyLimit', 'dailyTokenLimit', 'policy'],
);
