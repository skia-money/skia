import * as core from '../../core';

export const WalletSummaryWalletType = {
  Eoa: 'eoa',
  Smart: 'smart',
} as const;

export type WalletSummaryWalletType =
  (typeof WalletSummaryWalletType)[keyof typeof WalletSummaryWalletType];

export const walletSummaryWalletType = core.cast.identity<WalletSummaryWalletType>();
