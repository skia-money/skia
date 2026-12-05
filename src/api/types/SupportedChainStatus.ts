import * as core from '../../core';

export const SupportedChainStatus = {
  Live: 'live',
  Dormant: 'dormant',
} as const;

export type SupportedChainStatus = (typeof SupportedChainStatus)[keyof typeof SupportedChainStatus];

export const supportedChainStatus = core.cast.identity<SupportedChainStatus>();
