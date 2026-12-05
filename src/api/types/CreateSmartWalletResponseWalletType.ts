import * as core from '../../core';

export const CreateSmartWalletResponseWalletType = {
  Eoa: 'eoa',
  Smart: 'smart',
} as const;

export type CreateSmartWalletResponseWalletType =
  (typeof CreateSmartWalletResponseWalletType)[keyof typeof CreateSmartWalletResponseWalletType];

export const createSmartWalletResponseWalletType =
  core.cast.identity<CreateSmartWalletResponseWalletType>();
