import * as core from '../../../../core';
import {
  QuoteResponse,
  quoteResponse,
  quoteResponseRequest,
  quoteResponseResponse,
} from '../../../types/QuoteResponse';
import {
  PaymentVerification,
  paymentVerification,
  paymentVerificationRequest,
  paymentVerificationResponse,
} from '../../../types/PaymentVerification';

export interface PostPaidQuoteResponse {
  quote?: QuoteResponse;
  payment?: PaymentVerification;
}

/**
 * Cast schema for the PostPaidQuoteResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const postPaidQuoteResponse = core.cast.identity<PostPaidQuoteResponse>();

/**
 * Cast schema for mapping API responses to the PostPaidQuoteResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const postPaidQuoteResponseResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['quote', 'payment']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return {
    ...__extras,
    quote: raw['quote'] == null ? raw['quote'] : quoteResponseResponse.parse(raw['quote']),
    payment:
      raw['payment'] == null ? raw['payment'] : paymentVerificationResponse.parse(raw['payment']),
  };
}, []);

/**
 * Cast schema for mapping the PostPaidQuoteResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const postPaidQuoteResponseRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return {
    quote: raw['quote'] == null ? raw['quote'] : quoteResponseRequest.parse(raw['quote']),
    payment:
      raw['payment'] == null ? raw['payment'] : paymentVerificationRequest.parse(raw['payment']),
  };
}, []);
