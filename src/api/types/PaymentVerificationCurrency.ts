import * as core from '../../core';

export interface PaymentVerificationCurrency {
  tokenAddress: string;
  symbol: string;
}

/**
 * Cast schema for the PaymentVerificationCurrency model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const paymentVerificationCurrency = core.cast.identity<PaymentVerificationCurrency>();

/**
 * Cast schema for mapping API responses to the PaymentVerificationCurrency application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const paymentVerificationCurrencyResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['tokenAddress', 'symbol']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return { ...__extras, tokenAddress: raw['tokenAddress'], symbol: raw['symbol'] };
  },
  ['tokenAddress', 'symbol'],
);

/**
 * Cast schema for mapping the PaymentVerificationCurrency application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const paymentVerificationCurrencyRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { tokenAddress: raw['tokenAddress'], symbol: raw['symbol'] };
  },
  ['tokenAddress', 'symbol'],
);
