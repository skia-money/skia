import * as core from '../../core';

export const DeploymentTier = {
  Canonical: 'canonical',
  AcceptedUndeployed: 'accepted-undeployed',
  ExternalLive: 'external-live',
  ExternalProposed: 'external-proposed',
} as const;

export type DeploymentTier = (typeof DeploymentTier)[keyof typeof DeploymentTier];

export const deploymentTier = core.cast.identity<DeploymentTier>();
