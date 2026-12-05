import * as core from '../../core';

export const RouteClass = {
  Swap: 'SWAP',
  Accrue: 'ACCRUE',
  Liquidate: 'LIQUIDATE',
  Stake: 'STAKE',
  Unstake: 'UNSTAKE',
  Wrap: 'WRAP',
  Unwrap: 'UNWRAP',
} as const;

export type RouteClass = (typeof RouteClass)[keyof typeof RouteClass];

export const routeClass = core.cast.identity<RouteClass>();
