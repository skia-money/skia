import * as core from '../../core';
import { UserOpResultOnChain, userOpResultOnChain } from './UserOpResultOnChain';

export interface UserOpResult {
  userOpHash: string;
  txHash: string | null;
  blockNumber?: number | null;
  success: boolean;
  /** Constant (R4-23): these lanes are ALWAYS real EntryPoint ops on the active network — labeled for pattern consistency with onChain:false surfaces, not duality. SV-10 wires the echo. */
  onChain?: UserOpResultOnChain;
  /** Actual sponsored gas cost, formatted ETH. */
  gasSponsoredEth: string;
  /** Normalized echo of the submitted calls. */
  calls: Record<string, unknown>[];
}

export namespace UserOpResult {
  export type OnChain = UserOpResultOnChain;
}

/**
 * Cast schema for the UserOpResult model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const userOpResult = core.cast.identity<UserOpResult>();

/**
 * Cast schema for mapping API responses to the UserOpResult application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const userOpResultResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'userOpHash',
      'txHash',
      'blockNumber',
      'success',
      'onChain',
      'gasSponsoredEth',
      'calls',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      userOpHash: raw['userOpHash'],
      txHash: raw['txHash'],
      blockNumber: raw['blockNumber'],
      success: raw['success'],
      onChain: raw['onChain'],
      gasSponsoredEth: raw['gasSponsoredEth'],
      calls: raw['calls'],
    };
  },
  ['userOpHash', 'txHash', 'success', 'gasSponsoredEth', 'calls'],
);

/**
 * Cast schema for mapping the UserOpResult application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const userOpResultRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      userOpHash: raw['userOpHash'],
      txHash: raw['txHash'],
      blockNumber: raw['blockNumber'],
      success: raw['success'],
      onChain: raw['onChain'],
      gasSponsoredEth: raw['gasSponsoredEth'],
      calls: raw['calls'],
    };
  },
  ['userOpHash', 'txHash', 'success', 'gasSponsoredEth', 'calls'],
);
