import * as core from '../../core';

export const SkiaChainId = {
  Ethereum: 'ethereum',
  Arbitrum: 'arbitrum',
  Base: 'base',
  Robinhood: 'robinhood',
  Mantle: 'mantle',
  Ink: 'ink',
  Xlayer: 'xlayer',
  Monad: 'monad',
  Taiko: 'taiko',
  Bsc: 'bsc',
  Polygon: 'polygon',
  Hyperevm: 'hyperevm',
} as const;

export type SkiaChainId = (typeof SkiaChainId)[keyof typeof SkiaChainId];

export const skiaChainId = core.cast.identity<SkiaChainId>();
