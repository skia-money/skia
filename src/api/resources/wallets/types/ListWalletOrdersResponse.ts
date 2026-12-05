import * as core from '../../../../core';
import {
  TradeRecord,
  tradeRecord,
  tradeRecordRequest,
  tradeRecordResponse,
} from '../../../types/TradeRecord';

export interface ListWalletOrdersResponse {
  trades: TradeRecord[];
}

/**
 * Cast schema for the ListWalletOrdersResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const listWalletOrdersResponse = core.cast.identity<ListWalletOrdersResponse>();

/**
 * Cast schema for mapping API responses to the ListWalletOrdersResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const listWalletOrdersResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['trades']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      trades: Array.isArray(raw['trades'])
        ? (raw['trades'] as any[]).map((v: any) => (v == null ? v : tradeRecordResponse.parse(v)))
        : (raw['trades'] as any),
    };
  },
  ['trades'],
);

/**
 * Cast schema for mapping the ListWalletOrdersResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const listWalletOrdersResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      trades: Array.isArray(raw['trades'])
        ? (raw['trades'] as any[]).map((v: any) => (v == null ? v : tradeRecordRequest.parse(v)))
        : (raw['trades'] as any),
    };
  },
  ['trades'],
);
