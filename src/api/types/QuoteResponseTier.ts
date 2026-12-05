import * as core from '../../core';

export const QuoteResponseTier = {
  Bronze: 'Bronze',
  Silver: 'Silver',
  Gold: 'Gold',
  None: 'None',
} as const;

export type QuoteResponseTier = (typeof QuoteResponseTier)[keyof typeof QuoteResponseTier];

export const quoteResponseTier = core.cast.identity<QuoteResponseTier>();
