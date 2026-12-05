import * as core from '../../core';
import {
  PaymentVerificationCurrency,
  paymentVerificationCurrency,
  paymentVerificationCurrencyRequest,
  paymentVerificationCurrencyResponse,
} from './PaymentVerificationCurrency';
import { PaymentVerificationStatus, paymentVerificationStatus } from './PaymentVerificationStatus';

export interface PaymentVerification {
  paymentId: string;
  payer: string;
  amount: string;
  currency: PaymentVerificationCurrency;
  status: PaymentVerificationStatus;
  timestamp: string;
  validatedAgainstSupportedTokens: boolean;
}

export namespace PaymentVerification {
  export interface Currency {
    tokenAddress: PaymentVerificationCurrency['tokenAddress'];
    symbol: PaymentVerificationCurrency['symbol'];
  }
  export type Status = PaymentVerificationStatus;
  export const Status = PaymentVerificationStatus;
}

/**
 * Cast schema for the PaymentVerification model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const paymentVerification = core.cast.identity<PaymentVerification>();

/**
 * Cast schema for mapping API responses to the PaymentVerification application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const paymentVerificationResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'paymentId',
      'payer',
      'amount',
      'currency',
      'status',
      'timestamp',
      'validatedAgainstSupportedTokens',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      paymentId: raw['paymentId'],
      payer: raw['payer'],
      amount: raw['amount'],
      currency:
        raw['currency'] == null
          ? raw['currency']
          : paymentVerificationCurrencyResponse.parse(raw['currency']),
      status: raw['status'],
      timestamp: raw['timestamp'],
      validatedAgainstSupportedTokens: raw['validatedAgainstSupportedTokens'],
    };
  },
  [
    'paymentId',
    'payer',
    'amount',
    'currency',
    'status',
    'timestamp',
    'validatedAgainstSupportedTokens',
  ],
);

/**
 * Cast schema for mapping the PaymentVerification application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const paymentVerificationRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      paymentId: raw['paymentId'],
      payer: raw['payer'],
      amount: raw['amount'],
      currency:
        raw['currency'] == null
          ? raw['currency']
          : paymentVerificationCurrencyRequest.parse(raw['currency']),
      status: raw['status'],
      timestamp: raw['timestamp'],
      validatedAgainstSupportedTokens: raw['validatedAgainstSupportedTokens'],
    };
  },
  [
    'paymentId',
    'payer',
    'amount',
    'currency',
    'status',
    'timestamp',
    'validatedAgainstSupportedTokens',
  ],
);
