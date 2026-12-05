import * as core from '../../core';

export const RegistryRouteCapabilityState = {
  Production: 'production',
  Experimental: 'experimental',
  OwnerOnly: 'owner-only',
  SessionBounded: 'session-bounded',
} as const;

export type RegistryRouteCapabilityState =
  (typeof RegistryRouteCapabilityState)[keyof typeof RegistryRouteCapabilityState];

export const registryRouteCapabilityState = core.cast.identity<RegistryRouteCapabilityState>();
