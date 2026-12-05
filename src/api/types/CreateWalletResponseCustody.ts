import * as core from '../../core';

export const CreateWalletResponseCustody = {
  ServerCustodial: 'server-custodial',
  Simulated: 'simulated',
  External: 'external',
} as const;

export type CreateWalletResponseCustody =
  (typeof CreateWalletResponseCustody)[keyof typeof CreateWalletResponseCustody];

export const createWalletResponseCustody = core.cast.identity<CreateWalletResponseCustody>();
