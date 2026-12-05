import * as core from '../../core';

export const RegistryAssetControlPauseAuthority = {
  None: 'none',
  KnownEntity: 'known-entity',
} as const;

export type RegistryAssetControlPauseAuthority =
  (typeof RegistryAssetControlPauseAuthority)[keyof typeof RegistryAssetControlPauseAuthority];

export const registryAssetControlPauseAuthority =
  core.cast.identity<RegistryAssetControlPauseAuthority>();
