import * as core from '../../core';
import { TierStatusCurrentTier, tierStatusCurrentTier } from './TierStatusCurrentTier';
import {
  TierStatusNextThreshold,
  tierStatusNextThreshold,
  tierStatusNextThresholdRequest,
  tierStatusNextThresholdResponse,
} from './TierStatusNextThreshold';

export interface TierStatus {
  agentId: string;
  currentTier: TierStatusCurrentTier;
  paidQuotes24h: number;
  volume24h: string;
  fraudScore: number;
  latencyScoreMs: number;
  nextThreshold: TierStatusNextThreshold | null;
  progressPct: number;
}

export namespace TierStatus {
  export type CurrentTier = TierStatusCurrentTier;
  export const CurrentTier = TierStatusCurrentTier;
  export interface NextThreshold {
    tier?: TierStatusNextThreshold['tier'];
    threshold?: TierStatusNextThreshold['threshold'];
    rebateRate?: TierStatusNextThreshold['rebateRate'];
  }
}

/**
 * Cast schema for the TierStatus model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const tierStatus = core.cast.identity<TierStatus>();

/**
 * Cast schema for mapping API responses to the TierStatus application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const tierStatusResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'agentId',
      'currentTier',
      'paidQuotes24h',
      'volume24h',
      'fraudScore',
      'latencyScoreMs',
      'nextThreshold',
      'progressPct',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      agentId: raw['agentId'],
      currentTier: raw['currentTier'],
      paidQuotes24h: raw['paidQuotes24h'],
      volume24h: raw['volume24h'],
      fraudScore: raw['fraudScore'],
      latencyScoreMs: raw['latencyScoreMs'],
      nextThreshold:
        raw['nextThreshold'] == null
          ? raw['nextThreshold']
          : tierStatusNextThresholdResponse.parse(raw['nextThreshold']),
      progressPct: raw['progressPct'],
    };
  },
  [
    'agentId',
    'currentTier',
    'paidQuotes24h',
    'volume24h',
    'fraudScore',
    'latencyScoreMs',
    'nextThreshold',
    'progressPct',
  ],
);

/**
 * Cast schema for mapping the TierStatus application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const tierStatusRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      agentId: raw['agentId'],
      currentTier: raw['currentTier'],
      paidQuotes24h: raw['paidQuotes24h'],
      volume24h: raw['volume24h'],
      fraudScore: raw['fraudScore'],
      latencyScoreMs: raw['latencyScoreMs'],
      nextThreshold:
        raw['nextThreshold'] == null
          ? raw['nextThreshold']
          : tierStatusNextThresholdRequest.parse(raw['nextThreshold']),
      progressPct: raw['progressPct'],
    };
  },
  [
    'agentId',
    'currentTier',
    'paidQuotes24h',
    'volume24h',
    'fraudScore',
    'latencyScoreMs',
    'nextThreshold',
    'progressPct',
  ],
);
