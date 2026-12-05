import * as core from '../../core';

export const CreateSmartWalletResponseCustody = {
  ServerCustodial: 'server-custodial',
  Simulated: 'simulated',
  External: 'external',
} as const;

export type CreateSmartWalletResponseCustody =
  (typeof CreateSmartWalletResponseCustody)[keyof typeof CreateSmartWalletResponseCustody];

export const createSmartWalletResponseCustody =
  core.cast.identity<CreateSmartWalletResponseCustody>();
