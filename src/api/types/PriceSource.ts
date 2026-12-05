import * as core from '../../core';

export const PriceSource = {
  ContractRate: 'contract-rate',
  Quoted: 'quoted',
  Market: 'market',
} as const;

export type PriceSource = (typeof PriceSource)[keyof typeof PriceSource];

export const priceSource = core.cast.identity<PriceSource>();
