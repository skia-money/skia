import * as core from '../../core';
import {
  LayerInfoLayersItemXDeploymentLayer,
  layerInfoLayersItemXDeploymentLayer,
} from './LayerInfoLayersItemXDeploymentLayer';

export interface LayerInfoLayersItem {
  name: string;
  'x-deployment-layer': LayerInfoLayersItemXDeploymentLayer;
  /** e.g. 'x402+settlement-spread' (edge) / 'settlement-spread' (sovereign). */
  'x-monetization-model': string;
  rateLimitPolicy: string;
}

export namespace LayerInfoLayersItem {
  export type XDeploymentLayer = LayerInfoLayersItemXDeploymentLayer;
  export const XDeploymentLayer = LayerInfoLayersItemXDeploymentLayer;
}

/**
 * Cast schema for the LayerInfoLayersItem model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const layerInfoLayersItem = core.cast.identity<LayerInfoLayersItem>();

/**
 * Cast schema for mapping API responses to the LayerInfoLayersItem application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const layerInfoLayersItemResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'name',
      'x-deployment-layer',
      'x-monetization-model',
      'rateLimitPolicy',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      name: raw['name'],
      'x-deployment-layer': raw['x-deployment-layer'],
      'x-monetization-model': raw['x-monetization-model'],
      rateLimitPolicy: raw['rateLimitPolicy'],
    };
  },
  ['name', 'x-deployment-layer', 'x-monetization-model', 'rateLimitPolicy'],
);

/**
 * Cast schema for mapping the LayerInfoLayersItem application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const layerInfoLayersItemRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      name: raw['name'],
      'x-deployment-layer': raw['x-deployment-layer'],
      'x-monetization-model': raw['x-monetization-model'],
      rateLimitPolicy: raw['rateLimitPolicy'],
    };
  },
  ['name', 'x-deployment-layer', 'x-monetization-model', 'rateLimitPolicy'],
);
