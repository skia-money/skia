import * as core from '../../core';

export const RegistryRouteActivationTier = {
  F0: 'F0',
  F1: 'F1',
  F2: 'F2',
  F3: 'F3',
  F4: 'F4',
} as const;

export type RegistryRouteActivationTier =
  (typeof RegistryRouteActivationTier)[keyof typeof RegistryRouteActivationTier];

export const registryRouteActivationTier = core.cast.identity<RegistryRouteActivationTier>();
