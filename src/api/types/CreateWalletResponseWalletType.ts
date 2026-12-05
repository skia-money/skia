import * as core from '../../core';

export const CreateWalletResponseWalletType = {
  Eoa: 'eoa',
  Smart: 'smart',
} as const;

export type CreateWalletResponseWalletType =
  (typeof CreateWalletResponseWalletType)[keyof typeof CreateWalletResponseWalletType];

export const createWalletResponseWalletType = core.cast.identity<CreateWalletResponseWalletType>();
