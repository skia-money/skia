import * as core from '../../../../core';
import { DisputeInvoiceRequest } from '../client/requests/DisputeInvoiceRequest';

export type { DisputeInvoiceRequest };

/**
 * Cast schema for the DisputeInvoiceRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const disputeInvoiceRequest = core.cast.identity<DisputeInvoiceRequest>();

/**
 * Cast schema for mapping API responses to the DisputeInvoiceRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const disputeInvoiceRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['disputedAmount', 'reason', 'debtorSignature']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      disputedAmount: raw['disputedAmount'],
      reason: raw['reason'],
      debtorSignature: raw['debtorSignature'],
    };
  },
  ['disputedAmount', 'debtorSignature'],
);

/**
 * Cast schema for mapping the DisputeInvoiceRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const disputeInvoiceRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      disputedAmount: raw['disputedAmount'],
      reason: raw['reason'],
      debtorSignature: raw['debtorSignature'],
    };
  },
  ['disputedAmount', 'debtorSignature'],
);
