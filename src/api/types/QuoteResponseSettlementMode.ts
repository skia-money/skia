import * as core from '../../core';

export const QuoteResponseSettlementMode = {
  OnChain: 'on-chain',
  Simulated: 'simulated',
} as const;

export type QuoteResponseSettlementMode =
  (typeof QuoteResponseSettlementMode)[keyof typeof QuoteResponseSettlementMode];

export const quoteResponseSettlementMode = core.cast.identity<QuoteResponseSettlementMode>();
