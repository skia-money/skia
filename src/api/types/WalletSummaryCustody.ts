import * as core from '../../core';

export const WalletSummaryCustody = {
  ServerCustodial: 'server-custodial',
  Simulated: 'simulated',
  External: 'external',
} as const;

export type WalletSummaryCustody = (typeof WalletSummaryCustody)[keyof typeof WalletSummaryCustody];

export const walletSummaryCustody = core.cast.identity<WalletSummaryCustody>();
