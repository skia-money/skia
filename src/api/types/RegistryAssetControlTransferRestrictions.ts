import * as core from '../../core';

export const RegistryAssetControlTransferRestrictions = {
  None: 'none',
  Allowlist: 'allowlist',
  Blocklist: 'blocklist',
  Jurisdictional: 'jurisdictional',
} as const;

export type RegistryAssetControlTransferRestrictions =
  (typeof RegistryAssetControlTransferRestrictions)[keyof typeof RegistryAssetControlTransferRestrictions];

export const registryAssetControlTransferRestrictions =
  core.cast.identity<RegistryAssetControlTransferRestrictions>();
