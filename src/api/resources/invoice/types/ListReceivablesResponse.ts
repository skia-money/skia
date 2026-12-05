import * as core from '../../../../core';
import {
  Receivable,
  receivable,
  receivableRequest,
  receivableResponse,
} from '../../../types/Receivable';

export interface ListReceivablesResponse {
  receivables: Receivable[];
  nextCursor?: string;
}

/**
 * Cast schema for the ListReceivablesResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const listReceivablesResponse = core.cast.identity<ListReceivablesResponse>();

/**
 * Cast schema for mapping API responses to the ListReceivablesResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const listReceivablesResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['receivables', 'nextCursor']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      receivables: Array.isArray(raw['receivables'])
        ? (raw['receivables'] as any[]).map((v: any) =>
            v == null ? v : receivableResponse.parse(v),
          )
        : (raw['receivables'] as any),
      nextCursor: raw['nextCursor'],
    };
  },
  ['receivables'],
);

/**
 * Cast schema for mapping the ListReceivablesResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const listReceivablesResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      receivables: Array.isArray(raw['receivables'])
        ? (raw['receivables'] as any[]).map((v: any) =>
            v == null ? v : receivableRequest.parse(v),
          )
        : (raw['receivables'] as any),
      nextCursor: raw['nextCursor'],
    };
  },
  ['receivables'],
);
