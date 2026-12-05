import * as core from '../../core';

export const TierStatusCurrentTier = {
  Bronze: 'Bronze',
  Silver: 'Silver',
  Gold: 'Gold',
  None: 'None',
} as const;

export type TierStatusCurrentTier =
  (typeof TierStatusCurrentTier)[keyof typeof TierStatusCurrentTier];

export const tierStatusCurrentTier = core.cast.identity<TierStatusCurrentTier>();
