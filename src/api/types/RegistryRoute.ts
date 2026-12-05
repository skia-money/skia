import * as core from '../../core';
import { SkiaChainId, skiaChainId } from './SkiaChainId';
import { RouteClass, routeClass } from './RouteClass';
import { RouteExecutor, routeExecutor } from './RouteExecutor';
import { PriceSource, priceSource } from './PriceSource';
import { CostModel, costModel } from './CostModel';
import {
  RegistryRouteLatencySeconds,
  registryRouteLatencySeconds,
  registryRouteLatencySecondsRequest,
  registryRouteLatencySecondsResponse,
} from './RegistryRouteLatencySeconds';
import {
  RegistryRouteVenueRelationship,
  registryRouteVenueRelationship,
} from './RegistryRouteVenueRelationship';
import {
  RegistryRouteCapabilityState,
  registryRouteCapabilityState,
} from './RegistryRouteCapabilityState';
import {
  RegistryRouteActivationTier,
  registryRouteActivationTier,
} from './RegistryRouteActivationTier';

/**
 * INVARIANTS (R4-20): reversible: true ⇒ reverseRouteId ≠ null; sameExposure is COMPUTED from re-attested exposures at read — never stored (same rule as executableNow).
 */
export interface RegistryRoute {
  routeId: string;
  /** App-chain key. 8 live + 4 dormant (taiko/bsc/polygon/hyperevm — wire-accepted only; no deployment; the SDK refuses them client-side; hyperevm is staged with its deployment pre-verified in simulation — mainnet id 999 probe-verified, testnet 998). monad joined LIVE in v0.4.5 via DEPLOYMENT REPRODUCTION (canonical set replayed from the recovered salts/initcodes by a non-original wallet, 2026-11-19, battery green): mainnet id 143, testnet id 10143 — both probe-verified via eth_chainId (rpc.monad.xyz / rpc-testnet.monadinfra.com). ROBINHOOD MAINNET FACT (probe-verified 2026-11-19): Robinhood Chain mainnet EXISTS — id 4663 (eth_chainId 0x1237); the testnet id 46630 remains the settlement + alias lane pre-mainnet-integration. ALIAS DISCIPLINE (R4-26): where numeric EIP-155 ids are accepted (MCP layer), they resolve to TESTNET settlementChainIdNumeric values only — mainnet labels are forbidden pre-mainnet (MCP schema v0.1.2 carries the same sentence); the MCP numeric alias additions (4663 / 143 / 10143 / 998 / 999) are queued for the v0.1.4 regen so runtime and docs move together. */
  chainId: SkiaChainId;
  fromSymbol: string;
  toSymbol: string;
  /** The transformation/trade boundary — EXPOSURE is the criterion (R9). COMPUTED at read, never stored (R4-20). */
  sameExposure: boolean;
  /** Route classes (reconciled transition typology). Phase 4 adds COLLATERALIZE / DECOLLATERALIZE (external-venue layer — ALIGNED v0.4.5 with x-phase-gating, which is authoritative; was inconsistently written as Phase 3; additive — x-extensible; strict-codegen fallback guidance per R4-20). */
  class: RouteClass;
  /** Where risk lives (R10): contract-direct = Skia calls the asset's own contract (no inventory, no market risk); skia-desk = Skia quotes from its own float, carries the slow asset's price risk (MAINNET GATE: economics-audit 'transformation inventory'); external-venue = Phase 3+. */
  executor: RouteExecutor;
  /** A ROUTE property, NOT the class criterion (R9): USDC→USDT is same-exposure yet market-priced. */
  priceSource: PriceSource;
  costModel: CostModel;
  /** Time-anchored, per-route — never 'blocks' (R4). */
  latencySeconds: RegistryRouteLatencySeconds;
  /** ADDITIVE (R4-20): minimum route size, base units. null = unbounded, allowed ONLY for contract-direct routes; skia-desk routes MUST bound — the unbounded free option dies here (economics-audit tie-in). */
  minAmountBase?: string | null;
  /** ADDITIVE (R4-20): maximum route size, base units — same rules as minAmountBase. */
  maxAmountBase?: string | null;
  reversible: boolean;
  reverseRouteId: string | null;
  /** The slow-asset truth behind STAKE/UNSTAKE (exit queues). */
  exitQueueDelaySeconds: number | null;
  /** Venue identity. REQUIRED when executor == external-venue (R-CG5 invariant — an external-venue route without its trust chain must not exist). */
  venue?: string;
  /** The venue's relationship to its underlying engine: Tydro = whitelabel of Aave v3 (same engine, DIFFERENT trust chain); Aave on X Layer = native. Same engine is not the same trust. */
  venueRelationship?: RegistryRouteVenueRelationship;
  /** Label the capability, never a bare risky-boolean (the Copilot reconciliation, adopted). */
  capabilityState?: RegistryRouteCapabilityState;
  /** The F0-F4 activation ladder (dossier §6): F0 declare (dormant attested row, nobody executes) / F1 rehearse (testnet adapters, program keys) / F2 owner-only mainnet / F3 session-bounded / F4 production. FLAGS GATE ACTIVATION, NOT EXISTENCE. absent = legacy lane governed by ROUTE_CLASS_PHASE alone (pre-dossier rows are not force-stamped). executableNow = phase-open AND (tier absent or F4). */
  activationTier?: RegistryRouteActivationTier;
  /** In-repo verification-record pointers (same rule as the asset field). */
  verificationRefs?: string[];
  /** Computed server-side from the live phase config AND the activation tier — never stored stale. Registry reads never gate: a gated route appears with false, never as an error. v0.2.0: a Phase-1 SWAP-class F0/F1 row reports false (TIER_GATED) even though its class phase is open — rehearsed is not a production surface. */
  executableNow: boolean;
}

export namespace RegistryRoute {
  export interface LatencySeconds {
    typical: RegistryRouteLatencySeconds['typical'];
    worst: RegistryRouteLatencySeconds['worst'];
  }
  export type VenueRelationship = RegistryRouteVenueRelationship;
  export const VenueRelationship = RegistryRouteVenueRelationship;
  export type CapabilityState = RegistryRouteCapabilityState;
  export const CapabilityState = RegistryRouteCapabilityState;
  export type ActivationTier = RegistryRouteActivationTier;
  export const ActivationTier = RegistryRouteActivationTier;
}

/**
 * Cast schema for the RegistryRoute model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryRoute = core.cast.identity<RegistryRoute>();

/**
 * Cast schema for mapping API responses to the RegistryRoute application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryRouteResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'routeId',
      'chainId',
      'fromSymbol',
      'toSymbol',
      'sameExposure',
      'class',
      'executor',
      'priceSource',
      'costModel',
      'latencySeconds',
      'minAmountBase',
      'maxAmountBase',
      'reversible',
      'reverseRouteId',
      'exitQueueDelaySeconds',
      'venue',
      'venueRelationship',
      'capabilityState',
      'activationTier',
      'verificationRefs',
      'executableNow',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      routeId: raw['routeId'],
      chainId: raw['chainId'],
      fromSymbol: raw['fromSymbol'],
      toSymbol: raw['toSymbol'],
      sameExposure: raw['sameExposure'],
      class: raw['class'],
      executor: raw['executor'],
      priceSource: raw['priceSource'],
      costModel: raw['costModel'],
      latencySeconds:
        raw['latencySeconds'] == null
          ? raw['latencySeconds']
          : registryRouteLatencySecondsResponse.parse(raw['latencySeconds']),
      minAmountBase: raw['minAmountBase'],
      maxAmountBase: raw['maxAmountBase'],
      reversible: raw['reversible'],
      reverseRouteId: raw['reverseRouteId'],
      exitQueueDelaySeconds: raw['exitQueueDelaySeconds'],
      venue: raw['venue'],
      venueRelationship: raw['venueRelationship'],
      capabilityState: raw['capabilityState'],
      activationTier: raw['activationTier'],
      verificationRefs: raw['verificationRefs'],
      executableNow: raw['executableNow'],
    };
  },
  [
    'routeId',
    'chainId',
    'fromSymbol',
    'toSymbol',
    'sameExposure',
    'class',
    'executor',
    'priceSource',
    'costModel',
    'latencySeconds',
    'reversible',
    'reverseRouteId',
    'exitQueueDelaySeconds',
    'executableNow',
  ],
);

/**
 * Cast schema for mapping the RegistryRoute application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryRouteRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      routeId: raw['routeId'],
      chainId: raw['chainId'],
      fromSymbol: raw['fromSymbol'],
      toSymbol: raw['toSymbol'],
      sameExposure: raw['sameExposure'],
      class: raw['class'],
      executor: raw['executor'],
      priceSource: raw['priceSource'],
      costModel: raw['costModel'],
      latencySeconds:
        raw['latencySeconds'] == null
          ? raw['latencySeconds']
          : registryRouteLatencySecondsRequest.parse(raw['latencySeconds']),
      minAmountBase: raw['minAmountBase'],
      maxAmountBase: raw['maxAmountBase'],
      reversible: raw['reversible'],
      reverseRouteId: raw['reverseRouteId'],
      exitQueueDelaySeconds: raw['exitQueueDelaySeconds'],
      venue: raw['venue'],
      venueRelationship: raw['venueRelationship'],
      capabilityState: raw['capabilityState'],
      activationTier: raw['activationTier'],
      verificationRefs: raw['verificationRefs'],
      executableNow: raw['executableNow'],
    };
  },
  [
    'routeId',
    'chainId',
    'fromSymbol',
    'toSymbol',
    'sameExposure',
    'class',
    'executor',
    'priceSource',
    'costModel',
    'latencySeconds',
    'reversible',
    'reverseRouteId',
    'exitQueueDelaySeconds',
    'executableNow',
  ],
);
