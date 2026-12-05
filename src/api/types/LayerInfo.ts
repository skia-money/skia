import * as core from '../../core';
import {
  LayerInfoLayersItem,
  layerInfoLayersItem,
  layerInfoLayersItemRequest,
  layerInfoLayersItemResponse,
} from './LayerInfoLayersItem';
import {
  SupportedChain,
  supportedChain,
  supportedChainRequest,
  supportedChainResponse,
} from './SupportedChain';
import {
  SignedBuilderMessage,
  signedBuilderMessage,
  signedBuilderMessageRequest,
  signedBuilderMessageResponse,
} from './SignedBuilderMessage';
import { LayerInfoLayers } from './LayerInfoLayers';
import { LayerInfoLayersItemXDeploymentLayer } from './LayerInfoLayersItemXDeploymentLayer';

export interface LayerInfo {
  layers: LayerInfoLayersItem[];
  supportedChains: SupportedChain[];
  /** The ACCEPTED symbol set (USDC, DAI, USDT, USDS, GHO, LUSD, PYUSD). Tier facts live in info.x-token-tiers and the registry — layer-info carries discovery, not facts (RFC §7). */
  supportedTokens: string[];
  /** Builder attestation. The registry reuses this mechanism VERBATIM (same signer, same verification path — no new trust root; RFC §6.5). */
  signedBuilderMessage: SignedBuilderMessage;
  /** Testnet extension (canonical-set snapshot of the active network) — optional; omitted (never a hard failure) when the deployment registry is unavailable. */
  xTestnet?: Record<string, unknown>;
}

export namespace LayerInfo {
  export type Layers = LayerInfoLayers;
  export namespace Layers {
    export type Item = LayerInfoLayersItem;
    export namespace Item {
      export type XDeploymentLayer = LayerInfoLayersItemXDeploymentLayer;
      export const XDeploymentLayer = LayerInfoLayersItemXDeploymentLayer;
    }
  }
}

/**
 * Cast schema for the LayerInfo model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const layerInfo = core.cast.identity<LayerInfo>();

/**
 * Cast schema for mapping API responses to the LayerInfo application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const layerInfoResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'layers',
      'supportedChains',
      'supportedTokens',
      'signedBuilderMessage',
      'xTestnet',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      layers: Array.isArray(raw['layers'])
        ? (raw['layers'] as any[]).map((v: any) =>
            v == null ? v : layerInfoLayersItemResponse.parse(v),
          )
        : (raw['layers'] as any),
      supportedChains: Array.isArray(raw['supportedChains'])
        ? (raw['supportedChains'] as any[]).map((v: any) =>
            v == null ? v : supportedChainResponse.parse(v),
          )
        : (raw['supportedChains'] as any),
      supportedTokens: raw['supportedTokens'],
      signedBuilderMessage:
        raw['signedBuilderMessage'] == null
          ? raw['signedBuilderMessage']
          : signedBuilderMessageResponse.parse(raw['signedBuilderMessage']),
      xTestnet: raw['xTestnet'],
    };
  },
  ['layers', 'supportedChains', 'supportedTokens', 'signedBuilderMessage'],
);

/**
 * Cast schema for mapping the LayerInfo application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const layerInfoRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      layers: Array.isArray(raw['layers'])
        ? (raw['layers'] as any[]).map((v: any) =>
            v == null ? v : layerInfoLayersItemRequest.parse(v),
          )
        : (raw['layers'] as any),
      supportedChains: Array.isArray(raw['supportedChains'])
        ? (raw['supportedChains'] as any[]).map((v: any) =>
            v == null ? v : supportedChainRequest.parse(v),
          )
        : (raw['supportedChains'] as any),
      supportedTokens: raw['supportedTokens'],
      signedBuilderMessage:
        raw['signedBuilderMessage'] == null
          ? raw['signedBuilderMessage']
          : signedBuilderMessageRequest.parse(raw['signedBuilderMessage']),
      xTestnet: raw['xTestnet'],
    };
  },
  ['layers', 'supportedChains', 'supportedTokens', 'signedBuilderMessage'],
);
