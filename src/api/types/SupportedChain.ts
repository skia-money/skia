import * as core from '../../core';
import { SupportedChainStatus, supportedChainStatus } from './SupportedChainStatus';

export interface SupportedChain {
  /** ADDITIVE FORWARD FIELD (CR-4): app-chain key. The live layer-info payload does not carry it yet — clients derive it by matching SkiaChainMeta.name until the server adopts the field. */
  key?: string;
  /** Display name (e.g. 'Arbitrum'). */
  name: string;
  /** MAINNET id the label derives from — never a signature domain (R2-2). EXCEPTION: robinhood carries its TESTNET id 46630 — NOT because mainnet is missing (CORRECTED v0.4.5: Robinhood Chain mainnet id 4663 shipped 2026-07-01, probe-verified 2026-11-19 via eth_chainId 0x1237) but because the settlement + alias lane is testnet pre-mainnet-integration (R4-26). Flipping the emitted value to 4663 is a queued, operator-owned payload correction — one deliberate wire change, not a prose patch. */
  chainIdNumeric: number;
  status: SupportedChainStatus;
  /** REAL EIP-155 id of the canonical TESTNET deployment; null for dormant. Signing/explorer ids come from WalletSummary.settlementNetwork — this mirror is the fallback. PILOT REALITY (R4-13): base-sepolia is the Phase-2 PRIMARY pilot but the ACTIVE settlement network is arbitrum-sepolia — every other live key settles DB-simulated (isChainBacked, network.ts). The Phase-2 capital-state first test on Base is SIMULATED until the operator flips SKIA_EVM_NETWORK=base-sepolia (one env line + one sync re-run) or per-chain reveal ships (SV-7). This spec stops short of asserting Base can settle. */
  settlementChainIdNumeric: number | null;
}

export namespace SupportedChain {
  export type Status = SupportedChainStatus;
  export const Status = SupportedChainStatus;
}

/**
 * Cast schema for the SupportedChain model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const supportedChain = core.cast.identity<SupportedChain>();

/**
 * Cast schema for mapping API responses to the SupportedChain application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const supportedChainResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'key',
      'name',
      'chainIdNumeric',
      'status',
      'settlementChainIdNumeric',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      key: raw['key'],
      name: raw['name'],
      chainIdNumeric: raw['chainIdNumeric'],
      status: raw['status'],
      settlementChainIdNumeric: raw['settlementChainIdNumeric'],
    };
  },
  ['name', 'chainIdNumeric', 'status', 'settlementChainIdNumeric'],
);

/**
 * Cast schema for mapping the SupportedChain application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const supportedChainRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      key: raw['key'],
      name: raw['name'],
      chainIdNumeric: raw['chainIdNumeric'],
      status: raw['status'],
      settlementChainIdNumeric: raw['settlementChainIdNumeric'],
    };
  },
  ['name', 'chainIdNumeric', 'status', 'settlementChainIdNumeric'],
);
