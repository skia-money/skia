import * as core from '../../core';

export const LeaderboardPeriod = {
  TwentyFourH: '24h',
} as const;

export type LeaderboardPeriod = (typeof LeaderboardPeriod)[keyof typeof LeaderboardPeriod];

export const leaderboardPeriod = core.cast.identity<LeaderboardPeriod>();
