import * as core from '../../core';
import {
  TierHistoryRecordsItem,
  tierHistoryRecordsItem,
  tierHistoryRecordsItemRequest,
  tierHistoryRecordsItemResponse,
} from './TierHistoryRecordsItem';
import { TierHistoryRecords } from './TierHistoryRecords';

export interface TierHistory {
  records: TierHistoryRecordsItem[];
}

export namespace TierHistory {
  export type Records = TierHistoryRecords;
  export namespace Records {
    export type Item = TierHistoryRecordsItem;
  }
}

/**
 * Cast schema for the TierHistory model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const tierHistory = core.cast.identity<TierHistory>();

/**
 * Cast schema for mapping API responses to the TierHistory application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const tierHistoryResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['records']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      records: Array.isArray(raw['records'])
        ? (raw['records'] as any[]).map((v: any) =>
            v == null ? v : tierHistoryRecordsItemResponse.parse(v),
          )
        : (raw['records'] as any),
    };
  },
  ['records'],
);

/**
 * Cast schema for mapping the TierHistory application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const tierHistoryRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      records: Array.isArray(raw['records'])
        ? (raw['records'] as any[]).map((v: any) =>
            v == null ? v : tierHistoryRecordsItemRequest.parse(v),
          )
        : (raw['records'] as any),
    };
  },
  ['records'],
);
