import * as core from '../../core';
import {
  RegistryAttestation,
  registryAttestation,
  registryAttestationRequest,
  registryAttestationResponse,
} from './RegistryAttestation';
import {
  RegistryResponseStaleDetailItem,
  registryResponseStaleDetailItem,
  registryResponseStaleDetailItemRequest,
  registryResponseStaleDetailItemResponse,
} from './RegistryResponseStaleDetailItem';
import {
  RegistryAsset,
  registryAsset,
  registryAssetRequest,
  registryAssetResponse,
} from './RegistryAsset';
import {
  RegistryRoute,
  registryRoute,
  registryRouteRequest,
  registryRouteResponse,
} from './RegistryRoute';
import { RegistryResponseStaleDetail } from './RegistryResponseStaleDetail';

/**
 * Pagination: deferred (payload-bound decision with the Phase-2 implementation — reads are small until then; noted here per R4-20).
 */
export interface RegistryResponse {
  /** Reuses the layer-info signedBuilderMessage mechanism verbatim — same signer, same verification path, no new trust root (RFC §6.5). Signing key blast radius (RA-4): the same builder key vouches for topology AND asset facts — reuse vs split-signer vs rotation-runbook is an operator decision that was REQUIRED BEFORE PHASE 2. Phase 2's read path (GET /api/registry) went LIVE 2026-11-19 with the keyless interim posture (signer/signature null, payloadHash externally verifiable), so RA-4 is now OVERDUE BY ITS OWN RULE and gates the next registry milestone (contract-sourced reads / signed seeds). Interim risk is bounded: keyless posture, attestation hash checkable by anyone (RFC 8785). */
  attestation: RegistryAttestation;
  /** true when any volatile field exceeds its TTL (≤ 1h) at read time; a stale yield is informational-only. WIRE-STABLE: stays boolean (R4-19) — the detail moved to staleDetail. */
  stale: boolean;
  /** ADDITIVE (R4-19/RA-5): per-group freshness breaches — empty/absent when nothing breached. */
  staleDetail?: RegistryResponseStaleDetailItem[];
  /** ADDITIVE (R4-20): free-text server note (e.g. why a query returned empty on a dormant chain) — the dormant-query promise, honored. */
  note?: string | null;
  assets: RegistryAsset[];
  routes: RegistryRoute[];
}

export namespace RegistryResponse {
  export type StaleDetail = RegistryResponseStaleDetail;
  export namespace StaleDetail {
    export type Item = RegistryResponseStaleDetailItem;
  }
}

/**
 * Cast schema for the RegistryResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryResponse = core.cast.identity<RegistryResponse>();

/**
 * Cast schema for mapping API responses to the RegistryResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'attestation',
      'stale',
      'staleDetail',
      'note',
      'assets',
      'routes',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      attestation:
        raw['attestation'] == null
          ? raw['attestation']
          : registryAttestationResponse.parse(raw['attestation']),
      stale: raw['stale'],
      staleDetail: Array.isArray(raw['staleDetail'])
        ? (raw['staleDetail'] as any[]).map((v: any) =>
            v == null ? v : registryResponseStaleDetailItemResponse.parse(v),
          )
        : (raw['staleDetail'] as any),
      note: raw['note'],
      assets: Array.isArray(raw['assets'])
        ? (raw['assets'] as any[]).map((v: any) => (v == null ? v : registryAssetResponse.parse(v)))
        : (raw['assets'] as any),
      routes: Array.isArray(raw['routes'])
        ? (raw['routes'] as any[]).map((v: any) => (v == null ? v : registryRouteResponse.parse(v)))
        : (raw['routes'] as any),
    };
  },
  ['attestation', 'stale', 'assets', 'routes'],
);

/**
 * Cast schema for mapping the RegistryResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      attestation:
        raw['attestation'] == null
          ? raw['attestation']
          : registryAttestationRequest.parse(raw['attestation']),
      stale: raw['stale'],
      staleDetail: Array.isArray(raw['staleDetail'])
        ? (raw['staleDetail'] as any[]).map((v: any) =>
            v == null ? v : registryResponseStaleDetailItemRequest.parse(v),
          )
        : (raw['staleDetail'] as any),
      note: raw['note'],
      assets: Array.isArray(raw['assets'])
        ? (raw['assets'] as any[]).map((v: any) => (v == null ? v : registryAssetRequest.parse(v)))
        : (raw['assets'] as any),
      routes: Array.isArray(raw['routes'])
        ? (raw['routes'] as any[]).map((v: any) => (v == null ? v : registryRouteRequest.parse(v)))
        : (raw['routes'] as any),
    };
  },
  ['attestation', 'stale', 'assets', 'routes'],
);
