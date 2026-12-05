import * as core from '../../core';
import { LeaderboardPeriod, leaderboardPeriod } from './LeaderboardPeriod';
import {
  LeaderboardTopAgentsItem,
  leaderboardTopAgentsItem,
  leaderboardTopAgentsItemRequest,
  leaderboardTopAgentsItemResponse,
} from './LeaderboardTopAgentsItem';
import { LeaderboardTopAgents } from './LeaderboardTopAgents';
import { LeaderboardTopAgentsItemTier } from './LeaderboardTopAgentsItemTier';

export interface Leaderboard {
  period: LeaderboardPeriod;
  topAgents: LeaderboardTopAgentsItem[];
}

export namespace Leaderboard {
  export type Period = LeaderboardPeriod;
  export const Period = LeaderboardPeriod;
  export type TopAgents = LeaderboardTopAgents;
  export namespace TopAgents {
    export type Item = LeaderboardTopAgentsItem;
    export namespace Item {
      export type Tier = LeaderboardTopAgentsItemTier;
      export const Tier = LeaderboardTopAgentsItemTier;
    }
  }
}

/**
 * Cast schema for the Leaderboard model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const leaderboard = core.cast.identity<Leaderboard>();

/**
 * Cast schema for mapping API responses to the Leaderboard application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const leaderboardResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['period', 'topAgents']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      period: raw['period'],
      topAgents: Array.isArray(raw['topAgents'])
        ? (raw['topAgents'] as any[]).map((v: any) =>
            v == null ? v : leaderboardTopAgentsItemResponse.parse(v),
          )
        : (raw['topAgents'] as any),
    };
  },
  ['period', 'topAgents'],
);

/**
 * Cast schema for mapping the Leaderboard application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const leaderboardRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      period: raw['period'],
      topAgents: Array.isArray(raw['topAgents'])
        ? (raw['topAgents'] as any[]).map((v: any) =>
            v == null ? v : leaderboardTopAgentsItemRequest.parse(v),
          )
        : (raw['topAgents'] as any),
    };
  },
  ['period', 'topAgents'],
);
