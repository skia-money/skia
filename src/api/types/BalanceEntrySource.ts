import * as core from '../../core';

export const BalanceEntrySource = {
  OnChain: 'on-chain',
  Simulated: 'simulated',
} as const;

export type BalanceEntrySource = (typeof BalanceEntrySource)[keyof typeof BalanceEntrySource];

export const balanceEntrySource = core.cast.identity<BalanceEntrySource>();
