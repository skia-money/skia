import * as core from '../../core';

export const RegistryAssetControlFreezeAuthority = {
  None: 'none',
  KnownEntity: 'known-entity',
} as const;

export type RegistryAssetControlFreezeAuthority =
  (typeof RegistryAssetControlFreezeAuthority)[keyof typeof RegistryAssetControlFreezeAuthority];

export const registryAssetControlFreezeAuthority =
  core.cast.identity<RegistryAssetControlFreezeAuthority>();
