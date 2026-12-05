import * as core from '../../../../core';

export interface CommitmentParts {
  signerWallet: string;
  signerToken: string;
  signerAmount: string;
  senderWallet: string;
  senderToken: string;
  senderAmount: string;
  commitNonce: string;
  /** unix-seconds string (canonical) or ISO date-time — both canonicalize to uint256 seconds. */
  commitmentExpiry: string;
}

/**
 * Cast schema for the CommitmentParts model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const commitmentParts = core.cast.identity<CommitmentParts>();

/**
 * Cast schema for mapping API responses to the CommitmentParts application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const commitmentPartsResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'signerWallet',
      'signerToken',
      'signerAmount',
      'senderWallet',
      'senderToken',
      'senderAmount',
      'commitNonce',
      'commitmentExpiry',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      senderWallet: raw['senderWallet'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      commitNonce: raw['commitNonce'],
      commitmentExpiry: raw['commitmentExpiry'],
    };
  },
  [
    'signerWallet',
    'signerToken',
    'signerAmount',
    'senderWallet',
    'senderToken',
    'senderAmount',
    'commitNonce',
    'commitmentExpiry',
  ],
);

/**
 * Cast schema for mapping the CommitmentParts application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const commitmentPartsRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      senderWallet: raw['senderWallet'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      commitNonce: raw['commitNonce'],
      commitmentExpiry: raw['commitmentExpiry'],
    };
  },
  [
    'signerWallet',
    'signerToken',
    'signerAmount',
    'senderWallet',
    'senderToken',
    'senderAmount',
    'commitNonce',
    'commitmentExpiry',
  ],
);
