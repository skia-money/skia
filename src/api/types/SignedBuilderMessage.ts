import * as core from '../../core';
import {
  SignedBuilderMessageVerificationHint,
  signedBuilderMessageVerificationHint,
  signedBuilderMessageVerificationHintRequest,
  signedBuilderMessageVerificationHintResponse,
} from './SignedBuilderMessageVerificationHint';

/**
 * Builder attestation. The registry reuses this mechanism VERBATIM (same signer, same verification path — no new trust root; RFC §6.5).
 */
export interface SignedBuilderMessage {
  message: string;
  signature: string;
  verificationHint: SignedBuilderMessageVerificationHint;
}

export namespace SignedBuilderMessage {
  export interface VerificationHint {
    builderWallet: SignedBuilderMessageVerificationHint['builderWallet'];
    nostrPubkey?: SignedBuilderMessageVerificationHint['nostrPubkey'];
    ipfsCid?: SignedBuilderMessageVerificationHint['ipfsCid'];
    torOnionHash?: SignedBuilderMessageVerificationHint['torOnionHash'];
    validUntil: SignedBuilderMessageVerificationHint['validUntil'];
  }
}

/**
 * Cast schema for the SignedBuilderMessage model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const signedBuilderMessage = core.cast.identity<SignedBuilderMessage>();

/**
 * Cast schema for mapping API responses to the SignedBuilderMessage application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const signedBuilderMessageResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['message', 'signature', 'verificationHint']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      message: raw['message'],
      signature: raw['signature'],
      verificationHint:
        raw['verificationHint'] == null
          ? raw['verificationHint']
          : signedBuilderMessageVerificationHintResponse.parse(raw['verificationHint']),
    };
  },
  ['message', 'signature', 'verificationHint'],
);

/**
 * Cast schema for mapping the SignedBuilderMessage application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const signedBuilderMessageRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      message: raw['message'],
      signature: raw['signature'],
      verificationHint:
        raw['verificationHint'] == null
          ? raw['verificationHint']
          : signedBuilderMessageVerificationHintRequest.parse(raw['verificationHint']),
    };
  },
  ['message', 'signature', 'verificationHint'],
);
