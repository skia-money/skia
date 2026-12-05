import * as core from '../../../../core';
import {
  PaymentIntentRequestTemplateId,
  paymentIntentRequestTemplateId,
} from './PaymentIntentRequestTemplateId';
import { PaymentIntentRequest } from '../client/requests/PaymentIntentRequest';

export type { PaymentIntentRequest };

/**
 * Cast schema for the PaymentIntentRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const paymentIntentRequest = core.cast.identity<PaymentIntentRequest>();

/**
 * Cast schema for mapping API responses to the PaymentIntentRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const paymentIntentRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'templateId',
      'paymentCurrency',
      'amount',
      'attemptSeq',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      templateId: raw['templateId'],
      paymentCurrency: raw['paymentCurrency'],
      amount: raw['amount'],
      attemptSeq: raw['attemptSeq'],
    };
  },
  ['templateId'],
);

/**
 * Cast schema for mapping the PaymentIntentRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const paymentIntentRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      templateId: raw['templateId'],
      paymentCurrency: raw['paymentCurrency'],
      amount: raw['amount'],
      attemptSeq: raw['attemptSeq'],
    };
  },
  ['templateId'],
);
