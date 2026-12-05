import * as core from '../../core';
import { SkiaChainId, skiaChainId } from './SkiaChainId';
import { Exposure, exposure } from './Exposure';
import { CapitalState, capitalState } from './CapitalState';
import {
  RegistryAssetBacking,
  registryAssetBacking,
  registryAssetBackingRequest,
  registryAssetBackingResponse,
} from './RegistryAssetBacking';
import {
  RegistryAssetYield,
  registryAssetYield,
  registryAssetYieldRequest,
  registryAssetYieldResponse,
} from './RegistryAssetYield';
import {
  RegistryAssetControl,
  registryAssetControl,
  registryAssetControlRequest,
  registryAssetControlResponse,
} from './RegistryAssetControl';
import {
  RegistryAssetReach,
  registryAssetReach,
  registryAssetReachRequest,
  registryAssetReachResponse,
} from './RegistryAssetReach';
import {
  RegistryAssetMechanics,
  registryAssetMechanics,
  registryAssetMechanicsRequest,
  registryAssetMechanicsResponse,
} from './RegistryAssetMechanics';
import { DeploymentTier, deploymentTier } from './DeploymentTier';
import {
  RegistryAssetListingStatus,
  registryAssetListingStatus,
} from './RegistryAssetListingStatus';
import { FreshnessClass, freshnessClass } from './FreshnessClass';
import { RegistryAssetLegalClass, registryAssetLegalClass } from './RegistryAssetLegalClass';
import {
  RegistryAssetLegalClassSource,
  registryAssetLegalClassSource,
} from './RegistryAssetLegalClassSource';
import {
  RegistryAssetLegalClassCitationsItem,
  registryAssetLegalClassCitationsItem,
  registryAssetLegalClassCitationsItemRequest,
  registryAssetLegalClassCitationsItemResponse,
} from './RegistryAssetLegalClassCitationsItem';
import {
  RegistryAssetJurisdictionRestrictions,
  registryAssetJurisdictionRestrictions,
  registryAssetJurisdictionRestrictionsRequest,
  registryAssetJurisdictionRestrictionsResponse,
} from './RegistryAssetJurisdictionRestrictions';
import {
  RegistryAssetOracleProvenance,
  registryAssetOracleProvenance,
  registryAssetOracleProvenanceRequest,
  registryAssetOracleProvenanceResponse,
} from './RegistryAssetOracleProvenance';
import {
  RegistryAssetOpinion,
  registryAssetOpinion,
  registryAssetOpinionRequest,
  registryAssetOpinionResponse,
} from './RegistryAssetOpinion';
import { RegistryAssetLegalClassCitations } from './RegistryAssetLegalClassCitations';
import { RegistryAssetBackingModel } from './RegistryAssetBackingModel';
import { RegistryAssetYieldAccrual } from './RegistryAssetYieldAccrual';
import { RegistryAssetControlFreezeAuthority } from './RegistryAssetControlFreezeAuthority';
import { RegistryAssetControlPauseAuthority } from './RegistryAssetControlPauseAuthority';
import { RegistryAssetControlUpgradeability } from './RegistryAssetControlUpgradeability';
import { RegistryAssetControlTransferRestrictions } from './RegistryAssetControlTransferRestrictions';
import { RegistryAssetLegalClassCitationsItemKind } from './RegistryAssetLegalClassCitationsItemKind';
import { RegistryAssetOracleProvenanceSource } from './RegistryAssetOracleProvenanceSource';

/**
 * Claude's six properties, formalized (RFC §6.2). Null property groups are HONEST facts — e.g. backing: null on an accepted-undeployed row means nothing stands behind the symbol; the emptiness IS the fact (prevents sameness-by-schema). mechanics is a HARD FILTER for the settlement engine: rebasing: true or transferFeeBps > 0 ⇒ refuse-or-wrap (exact-balance-delta verification and exact-amount commit/reveal break on such assets).
 */
export interface RegistryAsset {
  /** App-chain key. 8 live + 4 dormant (taiko/bsc/polygon/hyperevm — wire-accepted only; no deployment; the SDK refuses them client-side; hyperevm is staged with its deployment pre-verified in simulation — mainnet id 999 probe-verified, testnet 998). monad joined LIVE in v0.4.5 via DEPLOYMENT REPRODUCTION (canonical set replayed from the recovered salts/initcodes by a non-original wallet, 2026-11-19, battery green): mainnet id 143, testnet id 10143 — both probe-verified via eth_chainId (rpc.monad.xyz / rpc-testnet.monadinfra.com). ROBINHOOD MAINNET FACT (probe-verified 2026-11-19): Robinhood Chain mainnet EXISTS — id 4663 (eth_chainId 0x1237); the testnet id 46630 remains the settlement + alias lane pre-mainnet-integration. ALIAS DISCIPLINE (R4-26): where numeric EIP-155 ids are accepted (MCP layer), they resolve to TESTNET settlementChainIdNumeric values only — mainnet labels are forbidden pre-mainnet (MCP schema v0.1.2 carries the same sentence); the MCP numeric alias additions (4663 / 143 / 10143 / 998 / 999) are queued for the v0.1.4 regen so runtime and docs move together. */
  chainId: SkiaChainId;
  /** Uppercase; unique per chainId. */
  symbol: string;
  displayName: string;
  /** null ⇔ accepted-undeployed / external-proposed. */
  contractAddress: string | null;
  /** What the asset TRACKS. The load-bearing key: transformation = same exposure; trade = exposure change (R9). v0.2.0 ADDS OTHER (x-extensible per this enum's own rule): a stock token is NOT USD/EUR/BTC/ETH exposure — an OTHER row is its own class keyed by referenceAsset (TSLA != AMZN exposure even though both are OTHER), and sameExposure is computed OTHER-aware at read. Strict-codegen guidance (R4-20): treat unknown members as this enum's fallback (display the raw string; never fail the parse). */
  exposure: Exposure;
  /** How capital is deployed. COLLATERALIZED deliberately absent (R2 — a position property, Phase-3 venue layer). Additive members possible (x-extensible; strict-codegen fallback guidance per R4-20). */
  capitalState: CapitalState;
  backing?: RegistryAssetBacking | null;
  /** Selection-grade, never executable — quotes remain the only executable numbers (R5: integer bps + asOf, no floats). */
  yield?: RegistryAssetYield | null;
  /** Who can freeze, pause, restrict (R3 — citable facts, not adjectives). */
  control?: RegistryAssetControl | null;
  /** The per-chain row IS the reach record. */
  reach?: RegistryAssetReach | null;
  /** What the settlement engine MUST know — a machine, not metadata. */
  mechanics?: RegistryAssetMechanics | null;
  /** Deployment honesty tier (R8 — generalizes Part-1's testnetDeployed and the token two-tier): canonical = deployed in the canonical testnet registry; accepted-undeployed = symbol passes quote validation, NO contract; external-live = third-party contract live, facts attested; external-proposed = Tier-1 pipeline, awaiting contracts + attestation. */
  deployment: DeploymentTier;
  listingStatus: RegistryAssetListingStatus;
  /** Deprecated rows are NEVER deleted (dormancy precedent). */
  deprecatedAt?: string | null;
  /** unix-seconds string. */
  lastUpdatedAt: string;
  /** Per-class SLO (R4-19/RA-5): volatile (yield — TTL ≤ 1h; breach ⇒ the group degrades to null + a staleDetail breach entry — honest emptiness over stale data) | governance (backing, control, reach, listingStatus, deployment — TTL ≤ 30d, signed updates only) | code-pinned (mechanics, contractAddress — no TTL; bound to the contract-upgrade attestation). */
  freshnessClass: FreshnessClass;
  /** What the instrument IS legally — the precision axis dashboards lump together. First verified rows: Robinhood Stock Tokens = tokenized-debt-security (RHJ Jersey-issued tracker certificates). Say "tokenized securities", never "tokenized stocks". */
  legalClass?: RegistryAssetLegalClass;
  /** verified REQUIRES legalClassCitations (invariant-enforced — R-CG3: a claim without its citation is not verified). */
  legalClassSource?: RegistryAssetLegalClassSource;
  /** Stored, retrievable verification records (issuer disclosure, protocol docs, chain record, review dossier). Citations are hash-pinned where the document is pinned (sha256; null = pin queued). */
  legalClassCitations?: RegistryAssetLegalClassCitationsItem[];
  /** Issuer-disclosure offering restrictions ENCODED AS DATA. POSTURE STATEMENT (read once, believe it everywhere): the registry ENCODES restrictions; it does NOT ENFORCE them — enforcement is a distribution-layer concern and this field is never a compliance promise. */
  jurisdictionRestrictions?: RegistryAssetJurisdictionRestrictions;
  /** REQUIRED when exposure == OTHER — names the economic reference (TSLA). No anonymous OTHER (invariant-enforced); sameExposure treats OTHER rows as their own class keyed by this field. */
  referenceAsset?: string;
  /** LIVE FIELD, re-attested on its OWN verifyCadenceSeconds (the Tydro rule, R-CG4): provenance is a property of a MOMENT, not a protocol — Tydro migrated Chaos->Chainlink within 7 months of launch. Past cadence, provenance DEGRADES to absent + a staleDetail breach at read (dormant rows carry the same clock as live ones — an attestation nobody re-verifies rots LOUDLY, not silently). feedAddress stays null until pinned by a real chain read at F1. */
  oracleProvenance?: RegistryAssetOracleProvenance;
  /** THE OPINION NAMESPACE (R-CG2 — facts-not-advice made structural): advisory content lives ONLY here, is dated (asOf REQUIRED, invariant-enforced), and is NEVER an input to quote construction, NEVER returned on quote/commit/reveal paths — quotes remain the only executable numbers (R5). Registry-reads-only. Coarse labels only — no deep scoring until real usage data exists. Every note begins 'DIRECTIONAL OPINION, NOT FACT'. */
  opinion?: RegistryAssetOpinion;
  /** Pointers to the in-repo verification records (ops dossiers, runbooks, worklog tasks) — the audit trail is first-class: every declared row links its record. */
  verificationRefs?: string[];
}

export namespace RegistryAsset {
  export interface Backing {
    model: RegistryAssetBacking['model'];
    underlyingSymbol: RegistryAssetBacking['underlyingSymbol'];
    counterparty: RegistryAssetBacking['counterparty'];
    note: RegistryAssetBacking['note'];
  }
  export namespace Backing {
    export type Model = RegistryAssetBackingModel;
    export const Model = RegistryAssetBackingModel;
  }
  export interface Yield {
    source: RegistryAssetYield['source'];
    accrual: RegistryAssetYield['accrual'];
    rateBps: RegistryAssetYield['rateBps'];
    asOf: RegistryAssetYield['asOf'];
  }
  export namespace Yield {
    export type Accrual = RegistryAssetYieldAccrual;
    export const Accrual = RegistryAssetYieldAccrual;
  }
  export interface Control {
    freezeAuthority: RegistryAssetControl['freezeAuthority'];
    freezeAuthorityDetail: RegistryAssetControl['freezeAuthorityDetail'];
    pauseAuthority: RegistryAssetControl['pauseAuthority'];
    pauseAuthorityDetail: RegistryAssetControl['pauseAuthorityDetail'];
    upgradeability: RegistryAssetControl['upgradeability'];
    upgradeAdminDetail: RegistryAssetControl['upgradeAdminDetail'];
    transferRestrictions: RegistryAssetControl['transferRestrictions'];
  }
  export namespace Control {
    export type FreezeAuthority = RegistryAssetControlFreezeAuthority;
    export const FreezeAuthority = RegistryAssetControlFreezeAuthority;
    export type PauseAuthority = RegistryAssetControlPauseAuthority;
    export const PauseAuthority = RegistryAssetControlPauseAuthority;
    export type Upgradeability = RegistryAssetControlUpgradeability;
    export const Upgradeability = RegistryAssetControlUpgradeability;
    export type TransferRestrictions = RegistryAssetControlTransferRestrictions;
    export const TransferRestrictions = RegistryAssetControlTransferRestrictions;
  }
  export interface Reach {
    collateralVenues: RegistryAssetReach['collateralVenues'];
    paymentRailNote: RegistryAssetReach['paymentRailNote'];
  }
  export interface Mechanics {
    decimals: RegistryAssetMechanics['decimals'];
    rebasing: RegistryAssetMechanics['rebasing'];
    transferFeeBps: RegistryAssetMechanics['transferFeeBps'];
    hooked: RegistryAssetMechanics['hooked'];
    permitSupported: RegistryAssetMechanics['permitSupported'];
  }
  export type ListingStatus = RegistryAssetListingStatus;
  export const ListingStatus = RegistryAssetListingStatus;
  export type LegalClass = RegistryAssetLegalClass;
  export const LegalClass = RegistryAssetLegalClass;
  export type LegalClassSource = RegistryAssetLegalClassSource;
  export const LegalClassSource = RegistryAssetLegalClassSource;
  export type LegalClassCitations = RegistryAssetLegalClassCitations;
  export namespace LegalClassCitations {
    export type Item = RegistryAssetLegalClassCitationsItem;
    export namespace Item {
      export type Kind = RegistryAssetLegalClassCitationsItemKind;
      export const Kind = RegistryAssetLegalClassCitationsItemKind;
    }
  }
  export interface JurisdictionRestrictions {
    codes: RegistryAssetJurisdictionRestrictions['codes'];
    source: RegistryAssetJurisdictionRestrictions['source'];
    asOf: RegistryAssetJurisdictionRestrictions['asOf'];
  }
  export interface OracleProvenance {
    provider: RegistryAssetOracleProvenance['provider'];
    feedAddress: RegistryAssetOracleProvenance['feedAddress'];
    redundancy: RegistryAssetOracleProvenance['redundancy'];
    asOf: RegistryAssetOracleProvenance['asOf'];
    verifyCadenceSeconds: RegistryAssetOracleProvenance['verifyCadenceSeconds'];
    source: RegistryAssetOracleProvenance['source'];
    citation: RegistryAssetOracleProvenance['citation'];
  }
  export namespace OracleProvenance {
    export type Source = RegistryAssetOracleProvenanceSource;
    export const Source = RegistryAssetOracleProvenanceSource;
  }
  export interface Opinion {
    maturityNote: RegistryAssetOpinion['maturityNote'];
    riskTier: RegistryAssetOpinion['riskTier'];
    basis: RegistryAssetOpinion['basis'];
    asOf: RegistryAssetOpinion['asOf'];
  }
}

/**
 * Cast schema for the RegistryAsset model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const registryAsset = core.cast.identity<RegistryAsset>();

/**
 * Cast schema for mapping API responses to the RegistryAsset application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const registryAssetResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'chainId',
      'symbol',
      'displayName',
      'contractAddress',
      'exposure',
      'capitalState',
      'backing',
      'yield',
      'control',
      'reach',
      'mechanics',
      'deployment',
      'listingStatus',
      'deprecatedAt',
      'lastUpdatedAt',
      'freshnessClass',
      'legalClass',
      'legalClassSource',
      'legalClassCitations',
      'jurisdictionRestrictions',
      'referenceAsset',
      'oracleProvenance',
      'opinion',
      'verificationRefs',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      chainId: raw['chainId'],
      symbol: raw['symbol'],
      displayName: raw['displayName'],
      contractAddress: raw['contractAddress'],
      exposure: raw['exposure'],
      capitalState: raw['capitalState'],
      backing:
        raw['backing'] == null
          ? raw['backing']
          : registryAssetBackingResponse.parse(raw['backing']),
      yield: raw['yield'] == null ? raw['yield'] : registryAssetYieldResponse.parse(raw['yield']),
      control:
        raw['control'] == null
          ? raw['control']
          : registryAssetControlResponse.parse(raw['control']),
      reach: raw['reach'] == null ? raw['reach'] : registryAssetReachResponse.parse(raw['reach']),
      mechanics:
        raw['mechanics'] == null
          ? raw['mechanics']
          : registryAssetMechanicsResponse.parse(raw['mechanics']),
      deployment: raw['deployment'],
      listingStatus: raw['listingStatus'],
      deprecatedAt: raw['deprecatedAt'],
      lastUpdatedAt: raw['lastUpdatedAt'],
      freshnessClass: raw['freshnessClass'],
      legalClass: raw['legalClass'],
      legalClassSource: raw['legalClassSource'],
      legalClassCitations: Array.isArray(raw['legalClassCitations'])
        ? (raw['legalClassCitations'] as any[]).map((v: any) =>
            v == null ? v : registryAssetLegalClassCitationsItemResponse.parse(v),
          )
        : (raw['legalClassCitations'] as any),
      jurisdictionRestrictions:
        raw['jurisdictionRestrictions'] == null
          ? raw['jurisdictionRestrictions']
          : registryAssetJurisdictionRestrictionsResponse.parse(raw['jurisdictionRestrictions']),
      referenceAsset: raw['referenceAsset'],
      oracleProvenance:
        raw['oracleProvenance'] == null
          ? raw['oracleProvenance']
          : registryAssetOracleProvenanceResponse.parse(raw['oracleProvenance']),
      opinion:
        raw['opinion'] == null
          ? raw['opinion']
          : registryAssetOpinionResponse.parse(raw['opinion']),
      verificationRefs: raw['verificationRefs'],
    };
  },
  [
    'chainId',
    'symbol',
    'displayName',
    'contractAddress',
    'exposure',
    'capitalState',
    'deployment',
    'listingStatus',
    'lastUpdatedAt',
    'freshnessClass',
  ],
);

/**
 * Cast schema for mapping the RegistryAsset application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const registryAssetRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      chainId: raw['chainId'],
      symbol: raw['symbol'],
      displayName: raw['displayName'],
      contractAddress: raw['contractAddress'],
      exposure: raw['exposure'],
      capitalState: raw['capitalState'],
      backing:
        raw['backing'] == null ? raw['backing'] : registryAssetBackingRequest.parse(raw['backing']),
      yield: raw['yield'] == null ? raw['yield'] : registryAssetYieldRequest.parse(raw['yield']),
      control:
        raw['control'] == null ? raw['control'] : registryAssetControlRequest.parse(raw['control']),
      reach: raw['reach'] == null ? raw['reach'] : registryAssetReachRequest.parse(raw['reach']),
      mechanics:
        raw['mechanics'] == null
          ? raw['mechanics']
          : registryAssetMechanicsRequest.parse(raw['mechanics']),
      deployment: raw['deployment'],
      listingStatus: raw['listingStatus'],
      deprecatedAt: raw['deprecatedAt'],
      lastUpdatedAt: raw['lastUpdatedAt'],
      freshnessClass: raw['freshnessClass'],
      legalClass: raw['legalClass'],
      legalClassSource: raw['legalClassSource'],
      legalClassCitations: Array.isArray(raw['legalClassCitations'])
        ? (raw['legalClassCitations'] as any[]).map((v: any) =>
            v == null ? v : registryAssetLegalClassCitationsItemRequest.parse(v),
          )
        : (raw['legalClassCitations'] as any),
      jurisdictionRestrictions:
        raw['jurisdictionRestrictions'] == null
          ? raw['jurisdictionRestrictions']
          : registryAssetJurisdictionRestrictionsRequest.parse(raw['jurisdictionRestrictions']),
      referenceAsset: raw['referenceAsset'],
      oracleProvenance:
        raw['oracleProvenance'] == null
          ? raw['oracleProvenance']
          : registryAssetOracleProvenanceRequest.parse(raw['oracleProvenance']),
      opinion:
        raw['opinion'] == null ? raw['opinion'] : registryAssetOpinionRequest.parse(raw['opinion']),
      verificationRefs: raw['verificationRefs'],
    };
  },
  [
    'chainId',
    'symbol',
    'displayName',
    'contractAddress',
    'exposure',
    'capitalState',
    'deployment',
    'listingStatus',
    'lastUpdatedAt',
    'freshnessClass',
  ],
);
