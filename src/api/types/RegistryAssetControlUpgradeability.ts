import * as core from '../../core';

export const RegistryAssetControlUpgradeability = {
  Immutable: 'immutable',
  UpgradeableProxy: 'upgradeable-proxy',
} as const;

export type RegistryAssetControlUpgradeability =
  (typeof RegistryAssetControlUpgradeability)[keyof typeof RegistryAssetControlUpgradeability];

export const registryAssetControlUpgradeability =
  core.cast.identity<RegistryAssetControlUpgradeability>();
