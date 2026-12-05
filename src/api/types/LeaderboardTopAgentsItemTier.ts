import * as core from '../../core';

export const LeaderboardTopAgentsItemTier = {
  Bronze: 'Bronze',
  Silver: 'Silver',
  Gold: 'Gold',
} as const;

export type LeaderboardTopAgentsItemTier =
  (typeof LeaderboardTopAgentsItemTier)[keyof typeof LeaderboardTopAgentsItemTier];

export const leaderboardTopAgentsItemTier = core.cast.identity<LeaderboardTopAgentsItemTier>();
