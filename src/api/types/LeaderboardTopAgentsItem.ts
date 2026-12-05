import * as core from '../../core';
import {
  LeaderboardTopAgentsItemTier,
  leaderboardTopAgentsItemTier,
} from './LeaderboardTopAgentsItemTier';

export interface LeaderboardTopAgentsItem {
  agentId: string;
  /** USD, 2dp. */
  volume: string;
  /** Formatted USD. */
  rebateEarned: string;
  tier: LeaderboardTopAgentsItemTier;
  lastClaimed?: string | null;
  isYou: boolean;
  rank: number;
}

export namespace LeaderboardTopAgentsItem {
  export type Tier = LeaderboardTopAgentsItemTier;
  export const Tier = LeaderboardTopAgentsItemTier;
}

/**
 * Cast schema for the LeaderboardTopAgentsItem model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const leaderboardTopAgentsItem = core.cast.identity<LeaderboardTopAgentsItem>();

/**
 * Cast schema for mapping API responses to the LeaderboardTopAgentsItem application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const leaderboardTopAgentsItemResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'agentId',
      'volume',
      'rebateEarned',
      'tier',
      'lastClaimed',
      'isYou',
      'rank',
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
      volume: raw['volume'],
      rebateEarned: raw['rebateEarned'],
      tier: raw['tier'],
      lastClaimed: raw['lastClaimed'],
      isYou: raw['isYou'],
      rank: raw['rank'],
    };
  },
  ['agentId', 'volume', 'rebateEarned', 'tier', 'isYou', 'rank'],
);

/**
 * Cast schema for mapping the LeaderboardTopAgentsItem application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const leaderboardTopAgentsItemRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      agentId: raw['agentId'],
      volume: raw['volume'],
      rebateEarned: raw['rebateEarned'],
      tier: raw['tier'],
      lastClaimed: raw['lastClaimed'],
      isYou: raw['isYou'],
      rank: raw['rank'],
    };
  },
  ['agentId', 'volume', 'rebateEarned', 'tier', 'isYou', 'rank'],
);
