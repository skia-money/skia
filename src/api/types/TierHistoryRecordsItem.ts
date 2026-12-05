import * as core from '../../core';

export interface TierHistoryRecordsItem {
  auditId: string;
  agentId: string;
  oldTier: string;
  newTier: string;
  reason: string;
  metricsSnapshot?: Record<string, unknown> | null;
  effectiveAt: string;
}

/**
 * Cast schema for the TierHistoryRecordsItem model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const tierHistoryRecordsItem = core.cast.identity<TierHistoryRecordsItem>();

/**
 * Cast schema for mapping API responses to the TierHistoryRecordsItem application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const tierHistoryRecordsItemResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'auditId',
      'agentId',
      'oldTier',
      'newTier',
      'reason',
      'metricsSnapshot',
      'effectiveAt',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      auditId: raw['auditId'],
      agentId: raw['agentId'],
      oldTier: raw['oldTier'],
      newTier: raw['newTier'],
      reason: raw['reason'],
      metricsSnapshot: raw['metricsSnapshot'],
      effectiveAt: raw['effectiveAt'],
    };
  },
  ['auditId', 'agentId', 'oldTier', 'newTier', 'reason', 'effectiveAt'],
);

/**
 * Cast schema for mapping the TierHistoryRecordsItem application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const tierHistoryRecordsItemRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      auditId: raw['auditId'],
      agentId: raw['agentId'],
      oldTier: raw['oldTier'],
      newTier: raw['newTier'],
      reason: raw['reason'],
      metricsSnapshot: raw['metricsSnapshot'],
      effectiveAt: raw['effectiveAt'],
    };
  },
  ['auditId', 'agentId', 'oldTier', 'newTier', 'reason', 'effectiveAt'],
);
