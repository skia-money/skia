import * as core from '../../core';

export const RevealResponseSettlementMode = {
  OnChain: 'on-chain',
  Simulated: 'simulated',
} as const;

export type RevealResponseSettlementMode =
  (typeof RevealResponseSettlementMode)[keyof typeof RevealResponseSettlementMode];

export const revealResponseSettlementMode = core.cast.identity<RevealResponseSettlementMode>();
