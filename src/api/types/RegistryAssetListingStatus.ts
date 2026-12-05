import * as core from '../../core';

export const RegistryAssetListingStatus = {
  Proposed: 'proposed',
  Attested: 'attested',
  Deprecated: 'deprecated',
} as const;

export type RegistryAssetListingStatus =
  (typeof RegistryAssetListingStatus)[keyof typeof RegistryAssetListingStatus];

export const registryAssetListingStatus = core.cast.identity<RegistryAssetListingStatus>();
