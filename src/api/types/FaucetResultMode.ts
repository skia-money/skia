import * as core from '../../core';

export const FaucetResultMode = {
  OnChain: 'on-chain',
  Simulated: 'simulated',
} as const;

export type FaucetResultMode = (typeof FaucetResultMode)[keyof typeof FaucetResultMode];

export const faucetResultMode = core.cast.identity<FaucetResultMode>();
