import * as core from '../../core';

/**
 * Reuses the layer-info signedBuilderMessage mechanism verbatim — same signer, same verification path, no new trust root (RFC §6.5). Signing key blast radius (RA-4): the same builder key vouches for topology AND asset facts — reuse vs split-signer vs rotation-runbook is an operator decision that was REQUIRED BEFORE PHASE 2. Phase 2's read path (GET /api/registry) went LIVE 2026-11-19 with the keyless interim posture (signer/signature null, payloadHash externally verifiable), so RA-4 is now OVERDUE BY ITS OWN RULE and gates the next registry milestone (contract-sourced reads / signed seeds). Interim risk is bounded: keyless posture, attestation hash checkable by anyone (RFC 8785).
 */
export interface RegistryAttestation {
  /** Semver (R4-18): additive members = patch/minor; breaking = major bump. The v0.3.0 `const 0.1.0` pin could not version. */
  registryVersion: string;
  /** keccak256 over the RFC 8785 (JCS) canonical JSON serialization (UTF-8) of the attested payload = assets[] + routes[] MINUS the read-computed fields (executableNow, stale, staleDetail, note, and the attestation envelope itself). Test vectors ship with the registry implementation (script-born, scripts/registry-attestation-vectors.ts) — R4-18. */
  payloadHash: string;
  /** unix-seconds string. */
  signedAt: string;
  /** Builder wallet (signedBuilderMessage infrastructure). */
  signer: string;
  signature: string;
  /** REQUIRED, non-null (R4-18/RA-2): TTL ≤ 24h — the governance cadence. Eternal attestations die; a client refusing an expired attestation is the correct posture (fail-closed). */
  validUntil: string;
}

/**
 * Cast schema for the RegistryAttestation model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAttestation = core.cast.identity<RegistryAttestation>();

/**
 * Cast schema for mapping API responses to the RegistryAttestation application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAttestationResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'registryVersion',
      'payloadHash',
      'signedAt',
      'signer',
      'signature',
      'validUntil',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      registryVersion: raw['registryVersion'],
      payloadHash: raw['payloadHash'],
      signedAt: raw['signedAt'],
      signer: raw['signer'],
      signature: raw['signature'],
      validUntil: raw['validUntil'],
    };
  },
  ['registryVersion', 'payloadHash', 'signedAt', 'signer', 'signature', 'validUntil'],
);

/**
 * Cast schema for mapping the RegistryAttestation application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAttestationRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      registryVersion: raw['registryVersion'],
      payloadHash: raw['payloadHash'],
      signedAt: raw['signedAt'],
      signer: raw['signer'],
      signature: raw['signature'],
      validUntil: raw['validUntil'],
    };
  },
  ['registryVersion', 'payloadHash', 'signedAt', 'signer', 'signature', 'validUntil'],
);
