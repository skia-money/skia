import * as core from '../../core';

export const RouteExecutor = {
  ContractDirect: 'contract-direct',
  SkiaDesk: 'skia-desk',
  ExternalVenue: 'external-venue',
} as const;

export type RouteExecutor = (typeof RouteExecutor)[keyof typeof RouteExecutor];

export const routeExecutor = core.cast.identity<RouteExecutor>();
