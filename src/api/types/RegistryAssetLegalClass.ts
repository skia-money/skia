import * as core from '../../core';

export const RegistryAssetLegalClass = {
  Native: 'native',
  Stablecoin: 'stablecoin',
  TokenizedDebtSecurity: 'tokenized-debt-security',
  TokenizedEquity: 'tokenized-equity',
  LpReceipt: 'lp-receipt',
  DerivativeReceipt: 'derivative-receipt',
} as const;

export type RegistryAssetLegalClass =
  (typeof RegistryAssetLegalClass)[keyof typeof RegistryAssetLegalClass];

export const registryAssetLegalClass = core.cast.identity<RegistryAssetLegalClass>();
