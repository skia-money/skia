import * as core from '../../../../core';
import { AckInvoiceRequestDecision, ackInvoiceRequestDecision } from './AckInvoiceRequestDecision';
import { AckInvoiceRequest } from '../client/requests/AckInvoiceRequest';

export type { AckInvoiceRequest };

/**
 * Cast schema for the AckInvoiceRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const ackInvoiceRequest = core.cast.identity<AckInvoiceRequest>();

/**
 * Cast schema for mapping API responses to the AckInvoiceRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const ackInvoiceRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['decision', 'debtorSignature']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return { ...__extras, decision: raw['decision'], debtorSignature: raw['debtorSignature'] };
  },
  ['decision', 'debtorSignature'],
);

/**
 * Cast schema for mapping the AckInvoiceRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const ackInvoiceRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { decision: raw['decision'], debtorSignature: raw['debtorSignature'] };
  },
  ['decision', 'debtorSignature'],
);
