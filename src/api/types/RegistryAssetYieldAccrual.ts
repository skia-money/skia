import * as core from '../../core';

export const RegistryAssetYieldAccrual = {
  None: 'none',
  Appreciating: 'appreciating',
  Rebasing: 'rebasing',
} as const;

export type RegistryAssetYieldAccrual =
  (typeof RegistryAssetYieldAccrual)[keyof typeof RegistryAssetYieldAccrual];

export const registryAssetYieldAccrual = core.cast.identity<RegistryAssetYieldAccrual>();
