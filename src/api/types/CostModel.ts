import * as core from '../../core';

export const CostModel = {
  GasOnly: 'gas-only',
  QuotedSpread: 'quoted-spread',
  MarketDiscount: 'market-discount',
} as const;

export type CostModel = (typeof CostModel)[keyof typeof CostModel];

export const costModel = core.cast.identity<CostModel>();
