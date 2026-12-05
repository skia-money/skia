import * as core from '../../core';

export const RegistryAssetLegalClassSource = {
  Verified: 'verified',
  Asserted: 'asserted',
} as const;

export type RegistryAssetLegalClassSource =
  (typeof RegistryAssetLegalClassSource)[keyof typeof RegistryAssetLegalClassSource];

export const registryAssetLegalClassSource = core.cast.identity<RegistryAssetLegalClassSource>();
