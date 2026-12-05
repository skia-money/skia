import * as core from '../../../../core';
import {
  CreditNotice,
  creditNotice,
  creditNoticeRequest,
  creditNoticeResponse,
} from '../../../types/CreditNotice';
import { CreditNoteRequest } from '../client/requests/CreditNoteRequest';

export type { CreditNoteRequest };

/**
 * Cast schema for the CreditNoteRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const creditNoteRequest = core.cast.identity<CreditNoteRequest>();

/**
 * Cast schema for mapping API responses to the CreditNoteRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const creditNoteRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['creditNotice', 'issuerSignature']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      creditNotice:
        raw['creditNotice'] == null
          ? raw['creditNotice']
          : creditNoticeResponse.parse(raw['creditNotice']),
      issuerSignature: raw['issuerSignature'],
    };
  },
  ['creditNotice', 'issuerSignature'],
);

/**
 * Cast schema for mapping the CreditNoteRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const creditNoteRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      creditNotice:
        raw['creditNotice'] == null
          ? raw['creditNotice']
          : creditNoticeRequest.parse(raw['creditNotice']),
      issuerSignature: raw['issuerSignature'],
    };
  },
  ['creditNotice', 'issuerSignature'],
);
