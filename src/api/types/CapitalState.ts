import * as core from '../../core';

export const CapitalState = {
  Idle: 'IDLE',
  YieldAccruing: 'YIELD_ACCRUING',
  Staked: 'STAKED',
  Wrapped: 'WRAPPED',
} as const;

export type CapitalState = (typeof CapitalState)[keyof typeof CapitalState];

export const capitalState = core.cast.identity<CapitalState>();
