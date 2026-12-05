import * as core from '../../core';

export interface CommitmentHashResult {
  commitmentHash: string;
  commitNonce: string;
  /** e.g. 'keccak256(abi.encodePacked(address,address,uint256,address,address,uint256,bytes32,uint256)) [EVM]'. */
  algorithm: string;
}

/**
 * Cast schema for the CommitmentHashResult model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const commitmentHashResult = core.cast.identity<CommitmentHashResult>();

/**
 * Cast schema for mapping API responses to the CommitmentHashResult application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const commitmentHashResultResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['commitmentHash', 'commitNonce', 'algorithm']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      commitmentHash: raw['commitmentHash'],
      commitNonce: raw['commitNonce'],
      algorithm: raw['algorithm'],
    };
  },
  ['commitmentHash', 'commitNonce', 'algorithm'],
);

/**
 * Cast schema for mapping the CommitmentHashResult application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const commitmentHashResultRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      commitmentHash: raw['commitmentHash'],
      commitNonce: raw['commitNonce'],
      algorithm: raw['algorithm'],
    };
  },
  ['commitmentHash', 'commitNonce', 'algorithm'],
);
