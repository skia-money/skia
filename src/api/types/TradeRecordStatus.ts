import * as core from '../../core';

export const TradeRecordStatus = {
  Executed: 'executed',
} as const;

export type TradeRecordStatus = (typeof TradeRecordStatus)[keyof typeof TradeRecordStatus];

export const tradeRecordStatus = core.cast.identity<TradeRecordStatus>();
