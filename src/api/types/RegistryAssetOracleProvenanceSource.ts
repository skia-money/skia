import * as core from '../../core';

export const RegistryAssetOracleProvenanceSource = {
  Verified: 'verified',
  Asserted: 'asserted',
} as const;

export type RegistryAssetOracleProvenanceSource =
  (typeof RegistryAssetOracleProvenanceSource)[keyof typeof RegistryAssetOracleProvenanceSource];

export const registryAssetOracleProvenanceSource =
  core.cast.identity<RegistryAssetOracleProvenanceSource>();
