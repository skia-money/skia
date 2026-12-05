import * as core from '../../core';

export const RegistryRouteVenueRelationship = {
  Native: 'native',
  Whitelabel: 'whitelabel',
  Fork: 'fork',
  Aggregator: 'aggregator',
} as const;

export type RegistryRouteVenueRelationship =
  (typeof RegistryRouteVenueRelationship)[keyof typeof RegistryRouteVenueRelationship];

export const registryRouteVenueRelationship = core.cast.identity<RegistryRouteVenueRelationship>();
