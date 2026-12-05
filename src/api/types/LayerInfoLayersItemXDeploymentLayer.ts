import * as core from '../../core';

export const LayerInfoLayersItemXDeploymentLayer = {
  Edge: 'edge',
  Sovereign: 'sovereign',
} as const;

export type LayerInfoLayersItemXDeploymentLayer =
  (typeof LayerInfoLayersItemXDeploymentLayer)[keyof typeof LayerInfoLayersItemXDeploymentLayer];

export const layerInfoLayersItemXDeploymentLayer =
  core.cast.identity<LayerInfoLayersItemXDeploymentLayer>();
