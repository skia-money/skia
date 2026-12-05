import * as core from '../../core';

export interface CommitResponse {
  commitId: string;
  /** "committed". */
  status: string;
  /** The server's settlement window, INSIDE the commitment expiry. ORDERING INVARIANT (R4-14): revealDeadline ≤ commitmentExpiry == order.expiry. SV-8 verifies the server enforces the ordering and that expired-at-reveal maps to a real code (not a raw 500); the invariant sentence is pinned to that verification. */
  revealDeadline: string;
}

/**
 * Cast schema for the CommitResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const commitResponse = core.cast.identity<CommitResponse>();

/**
 * Cast schema for mapping API responses to the CommitResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const commitResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['commitId', 'status', 'revealDeadline']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      commitId: raw['commitId'],
      status: raw['status'],
      revealDeadline: raw['revealDeadline'],
    };
  },
  ['commitId', 'status', 'revealDeadline'],
);

/**
 * Cast schema for mapping the CommitResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const commitResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      commitId: raw['commitId'],
      status: raw['status'],
      revealDeadline: raw['revealDeadline'],
    };
  },
  ['commitId', 'status', 'revealDeadline'],
);
