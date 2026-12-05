import * as core from '../../../../core';

export interface VerifyPaymentRequest {
  paymentId: string;
}

/**
 * Cast schema for the VerifyPaymentRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const verifyPaymentRequest = core.cast.identity<VerifyPaymentRequest>();

/**
 * Cast schema for mapping API responses to the VerifyPaymentRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const verifyPaymentRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['paymentId']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return { ...__extras, paymentId: raw['paymentId'] };
  },
  ['paymentId'],
);

/**
 * Cast schema for mapping the VerifyPaymentRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const verifyPaymentRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { paymentId: raw['paymentId'] };
  },
  ['paymentId'],
);
