import * as core from '../../core';

export const TradeRecordLayer = {
  Sovereign: 'sovereign',
  Edge: 'edge',
} as const;

export type TradeRecordLayer = (typeof TradeRecordLayer)[keyof typeof TradeRecordLayer];

export const tradeRecordLayer = core.cast.identity<TradeRecordLayer>();
