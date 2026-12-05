import * as core from '../../core';

export interface SignedBuilderMessageVerificationHint {
  builderWallet: string;
  /** C7 POSTURE FLAG: advertised for removal/gating behind an authenticated ops surface — clients should not display. */
  nostrPubkey?: string;
  /** C7 POSTURE FLAG: same disposition as nostrPubkey. */
  ipfsCid?: string;
  /** C7 POSTURE FLAG: same disposition as nostrPubkey. */
  torOnionHash?: string;
  validUntil: string;
}

/**
 * Cast schema for the SignedBuilderMessageVerificationHint model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const signedBuilderMessageVerificationHint =
  core.cast.identity<SignedBuilderMessageVerificationHint>();

/**
 * Cast schema for mapping API responses to the SignedBuilderMessageVerificationHint application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const signedBuilderMessageVerificationHintResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'builderWallet',
      'nostrPubkey',
      'ipfsCid',
      'torOnionHash',
      'validUntil',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      builderWallet: raw['builderWallet'],
      nostrPubkey: raw['nostrPubkey'],
      ipfsCid: raw['ipfsCid'],
      torOnionHash: raw['torOnionHash'],
      validUntil: raw['validUntil'],
    };
  },
  ['builderWallet', 'validUntil'],
);

/**
 * Cast schema for mapping the SignedBuilderMessageVerificationHint application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const signedBuilderMessageVerificationHintRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      builderWallet: raw['builderWallet'],
      nostrPubkey: raw['nostrPubkey'],
      ipfsCid: raw['ipfsCid'],
      torOnionHash: raw['torOnionHash'],
      validUntil: raw['validUntil'],
    };
  },
  ['builderWallet', 'validUntil'],
);
