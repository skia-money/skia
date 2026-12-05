import * as core from '../../../../core';
import { SkiaChainId, skiaChainId } from '../../../types/SkiaChainId';
import { CommitRequest } from '../client/requests/CommitRequest';

export type { CommitRequest };

/**
 * Cast schema for the CommitRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const commitRequest = core.cast.identity<CommitRequest>();

/**
 * Cast schema for mapping API responses to the CommitRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const commitRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'commitmentHash',
      'commitNonce',
      'signerWallet',
      'signerToken',
      'signerAmount',
      'senderWallet',
      'senderToken',
      'senderAmount',
      'commitmentExpiry',
      'chainId',
      'quoteId',
    ]);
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
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      senderWallet: raw['senderWallet'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      commitmentExpiry: raw['commitmentExpiry'],
      chainId: raw['chainId'],
      quoteId: raw['quoteId'],
    };
  },
  [
    'commitmentHash',
    'commitNonce',
    'signerWallet',
    'signerToken',
    'signerAmount',
    'senderWallet',
    'senderToken',
    'senderAmount',
    'commitmentExpiry',
  ],
);

/**
 * Cast schema for mapping the CommitRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const commitRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      commitmentHash: raw['commitmentHash'],
      commitNonce: raw['commitNonce'],
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      senderWallet: raw['senderWallet'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      commitmentExpiry: raw['commitmentExpiry'],
      chainId: raw['chainId'],
      quoteId: raw['quoteId'],
    };
  },
  [
    'commitmentHash',
    'commitNonce',
    'signerWallet',
    'signerToken',
    'signerAmount',
    'senderWallet',
    'senderToken',
    'senderAmount',
    'commitmentExpiry',
  ],
);
