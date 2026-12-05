import * as core from '../../core';

export const QuoteResponseLayer = {
  Sovereign: 'sovereign',
  Edge: 'edge',
} as const;

export type QuoteResponseLayer = (typeof QuoteResponseLayer)[keyof typeof QuoteResponseLayer];

export const quoteResponseLayer = core.cast.identity<QuoteResponseLayer>();
