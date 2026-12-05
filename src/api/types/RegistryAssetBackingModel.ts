import * as core from '../../core';

export const RegistryAssetBackingModel = {
  SkiaMock: 'skia-mock',
  Overcollateralized: 'overcollateralized',
  Erc4626: 'erc4626',
  Lst: 'lst',
  NativeGas: 'native-gas',
  WrappedCustodial: 'wrapped-custodial',
  WrappedOptimistic: 'wrapped-optimistic',
  Other: 'other',
} as const;

export type RegistryAssetBackingModel =
  (typeof RegistryAssetBackingModel)[keyof typeof RegistryAssetBackingModel];

export const registryAssetBackingModel = core.cast.identity<RegistryAssetBackingModel>();
