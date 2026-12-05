import * as core from '../../core';
import {
  SessionKeyIssuedPolicyTokenCapsItem,
  sessionKeyIssuedPolicyTokenCapsItem,
  sessionKeyIssuedPolicyTokenCapsItemRequest,
  sessionKeyIssuedPolicyTokenCapsItemResponse,
} from './SessionKeyIssuedPolicyTokenCapsItem';
import { SessionKeyIssuedPolicyTokenCaps } from './SessionKeyIssuedPolicyTokenCaps';

export interface SessionKeyIssuedPolicy {
  /** SwapERC20 + every settlement-token address. */
  targets?: string[];
  /** swap + swapAnySender ONLY (approve deliberately excluded — the owner op grants the settlement allowance once). */
  selectors?: string[];
  /** v4 P0-3: the ONLY makers whose orders this key may settle — the server binds [canonical relayer] at issuance (default-relayer posture). Enforced on-chain by v4 accounts (setSessionMakers + _enforceOrderConstraints in validateUserOp); SHAPE-ONLY on v3-generation accounts until the repin wave. */
  makers?: string[];
  /** Per-token 24h outflow caps echoed back (symbol + human-units dailyLimit; raw units are bound on-chain via setSessionTokenCaps). */
  tokenCaps?: SessionKeyIssuedPolicyTokenCapsItem[];
  /** Server-emitted; regenerated v0.4.5 from the contract's actual capability: bounds (native cap + per-token caps + maker allowlist) are enforced in SkiaAccount.validateUserOp on v4 accounts — deployed fleet factories are v3-generation until the REQUIRED repin wave, and on v3 the allowlist is SHAPE-ONLY (relayer-only holds via ops composition, not on-chain). Known v1.5 limitations ride the note: revoke-instead-of-regrant (rows only ever set true) and budget charged at validation (no postOp refund — failed swaps burn cap). */
  note?: string;
}

export namespace SessionKeyIssuedPolicy {
  export type TokenCaps = SessionKeyIssuedPolicyTokenCaps;
  export namespace TokenCaps {
    export type Item = SessionKeyIssuedPolicyTokenCapsItem;
  }
}

/**
 * Cast schema for the SessionKeyIssuedPolicy model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const sessionKeyIssuedPolicy = core.cast.identity<SessionKeyIssuedPolicy>();

/**
 * Cast schema for mapping API responses to the SessionKeyIssuedPolicy application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const sessionKeyIssuedPolicyResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['targets', 'selectors', 'makers', 'tokenCaps', 'note']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return {
    ...__extras,
    targets: raw['targets'],
    selectors: raw['selectors'],
    makers: raw['makers'],
    tokenCaps: Array.isArray(raw['tokenCaps'])
      ? (raw['tokenCaps'] as any[]).map((v: any) =>
          v == null ? v : sessionKeyIssuedPolicyTokenCapsItemResponse.parse(v),
        )
      : (raw['tokenCaps'] as any),
    note: raw['note'],
  };
}, []);

/**
 * Cast schema for mapping the SessionKeyIssuedPolicy application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const sessionKeyIssuedPolicyRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return {
    targets: raw['targets'],
    selectors: raw['selectors'],
    makers: raw['makers'],
    tokenCaps: Array.isArray(raw['tokenCaps'])
      ? (raw['tokenCaps'] as any[]).map((v: any) =>
          v == null ? v : sessionKeyIssuedPolicyTokenCapsItemRequest.parse(v),
        )
      : (raw['tokenCaps'] as any),
    note: raw['note'],
  };
}, []);
