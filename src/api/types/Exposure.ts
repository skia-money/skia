import * as core from '../../core';

export const Exposure = {
  Usd: 'USD',
  Eur: 'EUR',
  Btc: 'BTC',
  Eth: 'ETH',
  Other: 'OTHER',
} as const;

export type Exposure = (typeof Exposure)[keyof typeof Exposure];

export const exposure = core.cast.identity<Exposure>();
