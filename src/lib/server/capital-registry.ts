/**
 * capital-registry.ts — the Skia Capital State Registry (schema v0.2.0 — the
 * capability-graph declaration extension), implementation slice of
 * Deliverable 3 (the first-test plan).
 *
 * v0.2.0 (2026-11-23, dossier docs/ops/capability-graph-dossier-2026-11-23.md):
 * the registry extends from a deployment-and-asset attestation to a
 * capability-and-assurance graph — assets × capabilities × executor class ×
 * oracle provenance × legal class × maturity state. ALL ADDITIVE: no existing
 * field changed meaning, no existing enum member removed. The discipline
 * ("declare-now / execute-later") rides machinery the registry already had:
 *   - executableNow:false + PHASE_GATED mean a route can be present, fully
 *     described, and non-executable without lying to anyone;
 *   - RouteExecutor provenance means every declared capability carries its
 *     trust model (no trust laundering);
 *   - listingStatus / DeploymentTier already separate deployed / listed /
 *     executable. Declaring is not executing.
 * Minted rules (R-CG1..R-CG5, enforced below where mechanizable):
 *   R-CG1 declare-now/execute-later — dormant rows are attested data with
 *         executableNow:false (phase gate and/or activationTier gate). Flags
 *         gate ACTIVATION, not EXISTENCE (F0 tier = declared, F0..F4 ladder).
 *   R-CG2 facts-not-advice structurally — advisory content lives ONLY in the
 *         `opinion` object, is dated (asOf REQUIRED), never enters quote
 *         construction; quotes remain the only executable numbers (R5).
 *   R-CG3 `verified` means citation-backed — legalClassSource:"verified"
 *         without a stored citation is an invariant violation.
 *   R-CG4 liveness — dormant rows carry the same freshness clocks as live
 *         rows; oracleProvenance degrades on ITS OWN verifyCadenceSeconds.
 *         An attestation nobody re-verifies degrades to null, not silently
 *         rots (Tydro: Chaos -> Chainlink migration within 7 months of
 *         launch; provenance is a property of a moment, not a protocol).
 *   R-CG5 trust-chain provenance — executor stays mandatory on every route;
 *         external-venue routes additionally name venue + venueRelationship.
 *
 * Grounded in docs/phase2/capital-state-registry-rfc-v0.1.md (§6 schema,
 * §6.5 freshness, §6.6 phase gating, §9 acceptance test) with the round-4
 * amendments RA-1..RA-7 applied:
 *   RA-1  payloadHash = keccak256 over RFC 8785 (JCS) canonical JSON of the
 *         payload = assets[] + routes[] MINUS read-computed fields
 *         (executableNow, stale, staleDetail, note, the envelope itself, and
 *         the read-computed sameExposure). Vectors: scripts/registry-attestation-vectors.ts.
 *   RA-2  validUntil REQUIRED, TTL <= 24h (ATTESTATION_TTL_SECONDS).
 *   RA-3  registryVersion is semver (additive = patch/minor; breaking = major).
 *   RA-5  per-group freshness with degradation-to-null + staleDetail breach
 *         entries — honest emptiness over stale data.
 *   RA-6  route capacity bounds (null = unbounded, allowed only for
 *         contract-direct); latencySeconds.worst nullable (unbounded queue);
 *         reversible: true => reverseRouteId != null (invariant asserted below).
 *   RA-7  sameExposure COMPUTED at read (never stored); note field; ETag =
 *         payloadHash (the REST route declares it when Phase 2 ships).
 *
 * Design principles honored: facts-not-advice (no recommendation surface —
 * the execution guard is an EXECUTION gate, not advice), registry reads never
 * gate, (chainId, symbol) keying, deprecated-never-deleted, additive-only.
 *
 * Fixture provenance honesty: the two 4626 fixture rows (MOCKYUSD /
 * MOCKSTKUSD) are accepted-undeployed — their yield/exit numbers are the
 * COMPILED ARTIFACT PINS of contracts/src/mocks/Mock4626InstantExit.sol and
 * Mock4626LongExit.sol (asserted identical by contracts/test/
 * CapitalRegistryFirstTest.t.sol under forge). They become contract-sourced
 * eth_call reads the day the vaults deploy; the mapper that consumes live
 * facts (assetRowFromVaultFacts) ships here so Phase 2 swaps the input, not
 * the schema.
 */

import { keccak256, stringToHex } from "viem";
import { CHAINS, LIVE_CHAIN_IDS, type ChainId } from "@/lib/wallet-types";

// Artifact pins — the registry canonical rows derive contract addresses from
// the SAME deterministic-deployment registries everything else reads (config-
// as-code; the re-key will flow through automatically when they regenerate).
import arbitrumDeployments from "../../../deployments/arbitrum-sepolia.json";
import baseDeployments from "../../../deployments/base-sepolia.json";
import ethereumDeployments from "../../../deployments/ethereum-sepolia.json";
import robinhoodDeployments from "../../../deployments/robinhood-testnet.json";
import mantleDeployments from "../../../deployments/mantle-sepolia.json";
import inkDeployments from "../../../deployments/ink-sepolia.json";
import xlayerDeployments from "../../../deployments/xlayer-testnet.json";
import unichainDeployments from "../../../deployments/unichain-sepolia.json";

/* ------------------------------------------------------------------ */
/* Schema enums (RFC §6.1)                                             */
/* ------------------------------------------------------------------ */

export type Exposure = "USD" | "EUR" | "BTC" | "ETH" | "OTHER";
export type CapitalState = "IDLE" | "YIELD_ACCRUING" | "STAKED" | "WRAPPED";
export type DeploymentTier =
  | "canonical"
  | "accepted-undeployed"
  | "external-live"
  | "external-proposed";
export type RouteClass =
  | "SWAP"
  | "ACCRUE"
  | "LIQUIDATE"
  | "STAKE"
  | "UNSTAKE"
  | "WRAP"
  | "UNWRAP";
export type RouteExecutor = "contract-direct" | "skia-desk" | "external-venue";
export type PriceSource = "contract-rate" | "quoted" | "market";
export type CostModel = "gas-only" | "quoted-spread" | "market-discount";
export type FreshnessClass = "volatile" | "governance" | "code-pinned";
export type ListingStatus =
  | "proposed"
  | "attested"
  | "deprecated"
  | "fixture"
  | "testnet";
  // PH0-1 credibility gate (additive members, schema minor bump):
  //   fixture  — Skia MOCK contract stands behind the row (deployed testnet
  //              mock or compiled 4626 fixture). Mocks are NEVER "attested".
  //   testnet  — accepted-symbol thin row: the desk envelope accepts the
  //              symbol, NOTHING on-chain exists behind it.
  // Qwen's gate, mechanized below: "no Lido submission while the registry
  // serves mocks labeled attested."

/* ------------------------------------------------------------------ */
/* Capability-graph enums (schema v0.2.0 — dossier R-1, 2026-11-23)     */
/* ALL ADDITIVE: strict-codegen fallback guidance applies per R4-20 —   */
/* treat unknown members as opaque strings, never fail the parse.       */
/* ------------------------------------------------------------------ */

/** What the instrument IS legally — the axis dashboards lump together. */
export type LegalClass =
  | "native"
  | "stablecoin"
  | "tokenized-debt-security"
  | "tokenized-equity"
  | "lp-receipt"
  | "derivative-receipt";

/** Facts carry their verification posture: verified = citation-backed (R-CG3). */
export type VerificationSource = "verified" | "asserted";

/** The venue's relationship to its underlying engine (Tydro = whitelabel of Aave v3; Aave on X Layer = native). */
export type VenueRelationship = "native" | "whitelabel" | "fork" | "aggregator";

/** Copilot rebuttal reconciliation: label the capability, never a bare risky-boolean. */
export type CapabilityState = "production" | "experimental" | "owner-only" | "session-bounded";

/**
 * The F0-F4 activation ladder (dossier §6): F0 declare (dormant attested row,
 * nobody executes) / F1 rehearse (testnet adapters, program keys) / F2
 * owner-only mainnet / F3 session-bounded / F4 production. Flags gate
 * ACTIVATION, not EXISTENCE. null/absent = legacy Phase-1 lane governed by
 * ROUTE_CLASS_PHASE alone (pre-dossier rows are not force-stamped).
 */
export type ActivationTier = "F0" | "F1" | "F2" | "F3" | "F4";

export const REGISTRY_VERSION = "0.3.0"; // RA-3: additive ListingStatus members (fixture/testnet, PH0-1) = minor bump

export const ATTESTATION_TTL_SECONDS = 86_400; // RA-2: required, <= 24h
export const VOLATILE_TTL_SECONDS = 3_600; // RA-5 SLO: yield <= 1h
export const GOVERNANCE_TTL_SECONDS = 2_592_000; // RA-5 SLO: governance <= 30d

const ROUTE_CLASS_PHASE: Record<RouteClass, number> = {
  SWAP: 1,
  ACCRUE: 2,
  LIQUIDATE: 2,
  STAKE: 3,
  UNSTAKE: 3,
  WRAP: 3,
  UNWRAP: 3,
};

/** Live phase config — the only wire-behavior dial in this file. */
export const REGISTRY_PHASE_NOW = 1;

/** Dossier provenance constants — exported for the first-test driver. */
export const DOSSIER_AS_OF = String(Math.floor(Date.parse("2026-11-23T00:00:00Z") / 1000)); // 2026-11-23T00:00:00Z
export const DOSSIER_REF = "docs/ops/capability-graph-dossier-2026-11-23.md";
// 2026-11-22 rehearsal evidence intake (Task 54): the settle-trio / real-venue
// lending / mock-venue receipts that upgrade MECHANICS claims on the
// capability rows. Venue-existence claims stay `asserted` — a mock is not a
// venue pin. Scope discipline: refs ride ONLY the rows they rehearse.
export const REHEARSAL_INTAKE_REF = "docs/ops/rehearsal-evidence-intake-2026-11-22.md";

/* ------------------------------------------------------------------ */
/* Wire types (RFC §6.2 / §6.4 / §6.5 + RA deltas)                     */
/* ------------------------------------------------------------------ */

export interface RegistryBacking {
  model: "skia-mock" | "overcollateralized" | "erc4626" | "lst" | "native-gas" | "wrapped-custodial" | "wrapped-optimistic" | "other";
  underlyingSymbol: string | null;
  counterparty: string | null;
  note: string | null;
  asOf?: string | null; // RA-5
  source?: string | null; // RA-5
}

export interface RegistryYield {
  source: string | null;
  accrual: "none" | "appreciating" | "rebasing";
  rateBps: number | null;
  asOf: string | null; // unix-seconds string (R5)
}

export interface RegistryControl {
  freezeAuthority: "none" | "known-entity";
  freezeAuthorityDetail: string | null;
  pauseAuthority: "none" | "known-entity";
  pauseAuthorityDetail: string | null;
  upgradeability: "immutable" | "upgradeable-proxy";
  upgradeAdminDetail: string | null;
  transferRestrictions: "none" | "allowlist" | "blocklist" | "jurisdictional";
}

/* ------------------------------------------------------------------ */
/* Capability-graph objects (schema v0.2.0)                             */
/* ------------------------------------------------------------------ */

/**
 * A stored, retrievable verification record. `verified` claims are citation-
 * backed (R-CG3); citations are hash-pinned artifacts where the document is
 * pinned — same discipline as initCodeHash pins (a citation that can move
 * gets re-verified on cadence, like oracle provenance).
 */
export interface RegistryCitation {
  kind: "issuer-disclosure" | "protocol-docs" | "chain-record" | "review-dossier";
  uri: string;
  sha256: string | null; // document hash pin — null until the artifact is pinned in-repo
  retrievedAt: string | null; // unix-seconds string
  note: string | null;
}

/**
 * LIVE field, re-attested on ITS OWN cadence (R-3/R-CG4 — the Tydro rule):
 * provenance is a property of a moment, not a protocol. feedAddress stays
 * null until pinned by an actual chain read at F1 rehearsal — never fabricated.
 */
export interface RegistryOracleProvenance {
  provider: string; // "chainlink", "chaos", "redstone", ...
  feedAddress: string | null; // pinned by eth_call at F1; null = pending-pin
  redundancy: string[];
  asOf: string; // unix-seconds string — the moment this was true
  verifyCadenceSeconds: number; // re-attestation cadence; read-time staleness clock
  source: VerificationSource;
  citation: RegistryCitation | null;
}

/** Jurisdiction restrictions ENCODED AS DATA. The registry ENCODES restrictions; it does not ENFORCE them — enforcement is a distribution-layer concern (see ops record). */
export interface RegistryJurisdiction {
  codes: string[]; // ISO-3166 country codes excluded per issuer disclosure
  source: string;
  asOf: string; // unix-seconds string
}

/**
 * Opinion namespace (R-CG2): advisory content, dated, non-executable. NEVER
 * an input to quote construction, never returned on quote/commit/reveal
 * paths, never rendered as protocol output. Coarse labels only — no deep
 * scoring until real usage data exists (dossier "be careful not to
 * over-engineer"). Every opinion carries asOf; basis names the evidence.
 */
export interface RegistryOpinion {
  maturityNote: string | null;
  riskTier: string | null; // coarse label only
  basis: string | null; // "tvl", "audit-count", "incident-history", ...
  asOf: string; // REQUIRED — opinion is dated, always
}

export interface RegistryReach {
  collateralVenues: string[];
  paymentRailNote: string | null;
  asOf?: string | null; // RA-5
  source?: string | null; // RA-5
}

export interface RegistryMechanics {
  decimals: number | null;
  rebasing: boolean;
  transferFeeBps: number;
  hooked: boolean;
  permitSupported: boolean;
}

export interface RegistryAsset {
  chainId: ChainId;
  symbol: string;
  displayName: string;
  contractAddress: string | null;
  exposure: Exposure;
  capitalState: CapitalState;
  backing: RegistryBacking | null;
  yield: RegistryYield | null;
  control: RegistryControl | null;
  reach: RegistryReach | null;
  mechanics: RegistryMechanics | null;
  deployment: DeploymentTier;
  listingStatus: ListingStatus;
  deprecatedAt: string | null;
  lastUpdatedAt: string; // unix-seconds string
  freshnessClass: FreshnessClass;
  /* ---- capability-graph axes (v0.2.0, all optional = not yet attested) ---- */
  /** The legal nature of the instrument (the precision axis). Absent = not attested. */
  legalClass?: LegalClass;
  /** verified requires legalClassCitations (R-CG3, invariant below). */
  legalClassSource?: VerificationSource;
  legalClassCitations?: RegistryCitation[];
  /** Encoded-as-data issuer restrictions; the registry encodes, never enforces. */
  jurisdictionRestrictions?: RegistryJurisdiction;
  /** REQUIRED when exposure === "OTHER" — names the economic reference ("TSLA"). No anonymous OTHER (invariant below). */
  referenceAsset?: string;
  /** Live, cadence-degraded oracle provenance (R-CG4). Absent = unverified (honest silence). */
  oracleProvenance?: RegistryOracleProvenance;
  /** Advisory namespace — dated, non-executable, registry-reads-only (R-CG2). */
  opinion?: RegistryOpinion;
  /** Pointers to the in-repo verification records — the audit trail is first-class. */
  verificationRefs?: string[];
}

export interface RegistryRouteLatency {
  typical: number;
  worst: number | null; // RA-6: null = unbounded queue (honest shape)
}

/** Stored route (config-as-code) — sameExposure/executableNow are computed. */
export interface RegistryRouteSeed {
  routeId: string;
  chainId: ChainId;
  fromSymbol: string;
  toSymbol: string;
  class: RouteClass;
  executor: RouteExecutor;
  priceSource: PriceSource;
  costModel: CostModel;
  latencySeconds: RegistryRouteLatency;
  reversible: boolean;
  reverseRouteId: string | null;
  exitQueueDelaySeconds: number | null;
  minAmountBase: string | null; // RA-6
  maxAmountBase: string | null; // RA-6: null = unbounded, contract-direct only
  /* ---- capability-graph axes (v0.2.0, all optional = not yet attested) ---- */
  /** Venue identity — REQUIRED when executor === "external-venue" (R-CG5 invariant). */
  venue?: string;
  /** Same engine, different trust chain: Tydro=whitelabel, Aave-on-XLayer=native. */
  venueRelationship?: VenueRelationship;
  /** Copilot reconciliation: label the maturity, never a risky-boolean. */
  capabilityState?: CapabilityState;
  /** F0-F4 ladder position; absent = legacy lane governed by phase only. */
  activationTier?: ActivationTier;
  /** Pointers to in-repo verification records (runbooks, dossiers, worklog tasks). */
  verificationRefs?: string[];
}

/** Wire route (RFC §6.4) — computed fields added at read (RA-7). */
export interface RegistryRoute extends RegistryRouteSeed {
  sameExposure: boolean;
  executableNow: boolean;
}

export interface RegistryAttestation {
  registryVersion: string; // RA-3
  payloadHash: string;
  signedAt: string; // unix-seconds string
  signer: string | null; // null in keyless dev posture (RA-4 open)
  signature: string | null;
  validUntil: string; // RA-2: REQUIRED
}

export interface StaleDetailEntry {
  group: "yield" | "backing" | "control" | "reach" | "oracleProvenance";
  symbol: string;
  ageSeconds: number;
  breach: boolean;
}

export interface RegistryResponse {
  attestation: RegistryAttestation;
  stale: boolean;
  staleDetail: StaleDetailEntry[];
  note: string | null;
  assets: RegistryAsset[];
  routes: RegistryRoute[];
}

/* ------------------------------------------------------------------ */
/* JCS canonicalization (RA-1) + payloadHash                           */
/* ------------------------------------------------------------------ */

export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [key: string]: Json | undefined };

/**
 * RFC 8785 (JCS) canonical serialization for the registry's value domain:
 * objects key-sorted in UTF-16 code-unit order (JS default sort IS that
 * order), arrays in order, strings via JSON.stringify's escaping, numbers via
 * ES6 double-to-string (JSON.stringify IS Number::toString for this domain).
 * undefined members are dropped (JCS has no undefined).
 */
export function jcsCanonicalize(value: Json): string {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((v) => jcsCanonicalize(v as Json)).join(",") + "]";
  }
  const obj = value as { [key: string]: Json | undefined };
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return (
    "{" +
    keys.map((k) => JSON.stringify(k) + ":" + jcsCanonicalize(obj[k] as Json)).join(",") +
    "}"
  );
}

/** keccak256 over the UTF-8 bytes of the JCS serialization (RA-1). */
export function jcsPayloadHash(payload: Json): string {
  return keccak256(stringToHex(jcsCanonicalize(payload)));
}

/* ------------------------------------------------------------------ */
/* Artifact pins (canonical rows)                                      */
/* ------------------------------------------------------------------ */

const DEPLOYMENT_FILES: Partial<Record<ChainId, unknown>> = {
  arbitrum: arbitrumDeployments,
  base: baseDeployments,
  ethereum: ethereumDeployments,
  robinhood: robinhoodDeployments,
  mantle: mantleDeployments,
  ink: inkDeployments,
  xlayer: xlayerDeployments,
  unichain: unichainDeployments,
  // dormant chains have no deployment file and no rows by construction (§5)
};

function contractAddress(chain: ChainId, name: "MockUSDC" | "MockDAI"): string | null {
  const file = DEPLOYMENT_FILES[chain];
  if (!file) return null;
  const contracts = (file as { contracts?: Record<string, { computedAddress?: string }> })
    .contracts;
  const addr = contracts?.[name]?.computedAddress;
  return addr && /^0x[0-9a-fA-F]{40}$/.test(addr) ? addr : null;
}

/* ------------------------------------------------------------------ */
/* 4626 fixture facts — COMPILED ARTIFACT PINS                         */
/* (must stay identical to contracts/src/mocks/*.sol; the Foundry test */
/*  asserts the same numbers on-chain under forge)                     */
/* ------------------------------------------------------------------ */

export interface FixtureVaultFacts {
  symbol: "MOCKYUSD" | "MOCKSTKUSD";
  displayName: string;
  yieldRateBps: number;
  exitWindowSeconds: number;
  decimals: number;
  contractFactSource: string;
}

export const FIXTURE_VAULT_FACTS: Record<"MOCKYUSD" | "MOCKSTKUSD", FixtureVaultFacts> = {
  MOCKYUSD: {
    symbol: "MOCKYUSD",
    displayName: "Mock Yield USD (Skia 4626 fixture, instant exit)",
    yieldRateBps: 300,
    exitWindowSeconds: 0,
    decimals: 6,
    contractFactSource: "Mock4626InstantExit.yieldRateBps()/exitWindowSeconds()",
  },
  MOCKSTKUSD: {
    symbol: "MOCKSTKUSD",
    displayName: "Mock Staked USD (Skia 4626 fixture, 3-day exit window)",
    yieldRateBps: 900,
    exitWindowSeconds: 259_200,
    decimals: 6,
    contractFactSource: "Mock4626LongExit.yieldRateBps()/exitWindowSeconds()",
  },
};

/** The fixture chains: Base Sepolia primary + Ethereum Sepolia validation (R13). */
export const FIXTURE_CHAINS: ChainId[] = ["base", "ethereum"];

/** Phase-2 read-path mapper: live eth_call facts -> RegistryAsset row. */
export function assetRowFromVaultFacts(
  facts: FixtureVaultFacts & { contractAddress: string },
  chain: ChainId,
  nowSeconds: number,
): RegistryAsset {
  const staked = facts.exitWindowSeconds > 0;
  return {
    chainId: chain,
    symbol: facts.symbol,
    displayName: facts.displayName,
    contractAddress: facts.contractAddress,
    exposure: "USD",
    capitalState: staked ? "STAKED" : "YIELD_ACCRUING",
    backing: {
      model: "erc4626",
      underlyingSymbol: "USDC",
      counterparty: "Skia mock — testnet only",
      note: "Contract-sourced facts (asset()/yieldRateBps()/exitWindowSeconds()/previewRedeem).",
      asOf: String(nowSeconds),
      source: facts.contractFactSource,
    },
    yield: {
      source: `${facts.contractFactSource} — linear per-second accrual, seeded yield pool`,
      accrual: "appreciating",
      rateBps: facts.yieldRateBps,
      asOf: String(nowSeconds),
    },
    control: {
      freezeAuthority: "none",
      freezeAuthorityDetail: null,
      pauseAuthority: "none",
      pauseAuthorityDetail: null,
      upgradeability: "immutable",
      upgradeAdminDetail: null,
      transferRestrictions: "none",
    },
    reach: { collateralVenues: [], paymentRailNote: null, asOf: String(nowSeconds), source: "registry-config" },
    mechanics: {
      decimals: facts.decimals,
      rebasing: false,
      transferFeeBps: 0,
      hooked: false,
      permitSupported: false,
    },
    deployment: "canonical",
    // PH0-1: the vaults remain SKIA MOCKS on deploy day — fixture until real
    // vaults exist (the mapper's own counterparty field says so).
    listingStatus: "fixture",
    deprecatedAt: null,
    lastUpdatedAt: String(nowSeconds),
    freshnessClass: "volatile",
  };
}

/* ------------------------------------------------------------------ */
/* Seed rows (config-as-code, RFC §10)                                 */
/* ------------------------------------------------------------------ */

export const SEED_AS_OF_SECONDS = Math.floor(Date.now() / 1000);
const SEED_AS_OF = String(SEED_AS_OF_SECONDS);

function canonicalStableRow(
  chain: ChainId,
  symbol: "USDC" | "DAI",
): RegistryAsset {
  const name = symbol === "USDC" ? "MockUSDC" : "MockDAI";
  return {
    chainId: chain,
    symbol,
    displayName: symbol === "USDC" ? "MockUSDC (Skia testnet mock)" : "MockDAI (Skia testnet mock)",
    contractAddress: contractAddress(chain, name),
    exposure: "USD",
    capitalState: "IDLE",
    backing: {
      model: "skia-mock",
      underlyingSymbol: null,
      counterparty: "Skia mock — testnet only",
      note:
        symbol === "USDC"
          ? "Testnet USDC is MockUSDC, not Circle's — the (chainId, symbol) row + backing.model say exactly what stands behind the symbol."
          : "Testnet DAI is MockDAI, not Maker's — skia-mock backing, self-serve faucet.",
      asOf: SEED_AS_OF,
      source: "deployments/" + deploymentFileName(chain),
    },
    yield: { source: null, accrual: "none", rateBps: null, asOf: null },
    control: {
      freezeAuthority: "none",
      freezeAuthorityDetail: null,
      pauseAuthority: "none",
      pauseAuthorityDetail: null,
      upgradeability: "immutable",
      upgradeAdminDetail: null,
      transferRestrictions: "none",
    },
    reach: { collateralVenues: [], paymentRailNote: null, asOf: SEED_AS_OF, source: "registry-config" },
    mechanics: {
      decimals: symbol === "USDC" ? 6 : 18,
      rebasing: false,
      transferFeeBps: 0,
      hooked: false,
      permitSupported: false,
    },
    deployment: "canonical",
    // PH0-1: a testnet mock is a FIXTURE, not an attested asset.
    listingStatus: "fixture",
    deprecatedAt: null,
    lastUpdatedAt: SEED_AS_OF,
    freshnessClass: "governance",
  };
}

function deploymentFileName(chain: ChainId): string {
  switch (chain) {
    case "ethereum": return "ethereum-sepolia.json";
    case "arbitrum": return "arbitrum-sepolia.json";
    case "base": return "base-sepolia.json";
    case "robinhood": return "robinhood-testnet.json";
    case "mantle": return "mantle-sepolia.json";
    case "ink": return "ink-sepolia.json";
    case "xlayer": return "xlayer-testnet.json";
    case "unichain": return "unichain-sepolia.json";
    default: return "(dormant — no deployment file by construction)";
  }
}

const THIN_SYMBOLS = ["USDT", "USDS", "GHO", "LUSD", "PYUSD"] as const;

function thinRow(chain: ChainId, symbol: (typeof THIN_SYMBOLS)[number]): RegistryAsset {
  return {
    chainId: chain,
    symbol,
    displayName: `${symbol} (accepted-undeployed thin row)`,
    contractAddress: null,
    exposure: "USD",
    capitalState: "IDLE",
    backing: null, // the emptiness IS the fact — prevents sameness-by-schema
    yield: null,
    control: null,
    reach: null,
    mechanics: null,
    deployment: "accepted-undeployed",
    // PH0-1: nothing on-chain stands behind this symbol — "testnet", never
    // "attested" (an empty row attested would be a lie by schema).
    listingStatus: "testnet",
    deprecatedAt: null,
    lastUpdatedAt: SEED_AS_OF,
    freshnessClass: "governance",
  };
}

/** Fixture rows: accepted-undeployed UNTIL the vaults deploy (forge CI gate). */
function fixtureRow(chain: ChainId, facts: FixtureVaultFacts): RegistryAsset {
  const staked = facts.exitWindowSeconds > 0;
  return {
    chainId: chain,
    symbol: facts.symbol,
    displayName: facts.displayName,
    contractAddress: null, // flips via assetRowFromVaultFacts on deploy day
    exposure: "USD",
    capitalState: staked ? "STAKED" : "YIELD_ACCRUING",
    backing: {
      model: "erc4626",
      underlyingSymbol: "USDC",
      counterparty: "Skia mock — testnet only",
      note:
        "Deliverable-3 fixture: compiled artifact ready, awaiting deterministic deploy " +
        "(forge CI gate per docs/ops/first-test-plan-capital-registry.md Phase B). " +
        "Yield/exit numbers below are COMPILED ARTIFACT PINS, asserted on-chain by " +
        "contracts/test/CapitalRegistryFirstTest.t.sol.",
      asOf: SEED_AS_OF,
      source: facts.contractFactSource,
    },
    yield: {
      source: `${facts.contractFactSource} — linear per-second accrual, seeded yield pool`,
      accrual: "appreciating",
      rateBps: facts.yieldRateBps,
      asOf: SEED_AS_OF,
    },
    control: {
      freezeAuthority: "none",
      freezeAuthorityDetail: null,
      pauseAuthority: "none",
      pauseAuthorityDetail: null,
      upgradeability: "immutable",
      upgradeAdminDetail: null,
      transferRestrictions: "none",
    },
    reach: { collateralVenues: [], paymentRailNote: null, asOf: SEED_AS_OF, source: "registry-config" },
    mechanics: {
      decimals: facts.decimals,
      rebasing: false,
      transferFeeBps: 0,
      hooked: false,
      permitSupported: false,
    },
    deployment: "accepted-undeployed",
    // PH0-1: a compiled-but-undeployed Skia mock is a FIXTURE (was "proposed"
    // — the 4626 fixtures never faced the external-proposed pipeline).
    listingStatus: "fixture",
    deprecatedAt: null,
    lastUpdatedAt: SEED_AS_OF,
    freshnessClass: "volatile",
  };
}

function swapRoute(chain: ChainId, from: "USDC" | "DAI", to: "USDC" | "DAI"): RegistryRouteSeed {
  return {
    routeId: `swap-${from.toLowerCase()}-${to.toLowerCase()}-${chain}`,
    chainId: chain,
    fromSymbol: from,
    toSymbol: to,
    class: "SWAP",
    executor: "contract-direct",
    priceSource: "quoted",
    costModel: "quoted-spread",
    latencySeconds: { typical: 15, worst: 120 },
    reversible: true,
    reverseRouteId: `swap-${to.toLowerCase()}-${from.toLowerCase()}-${chain}`,
    exitQueueDelaySeconds: null,
    minAmountBase: "0",
    maxAmountBase: null, // contract-direct: unbounded allowed (RA-6)
  };
}

function fixtureRoutes(chain: ChainId, facts: FixtureVaultFacts): RegistryRouteSeed[] {
  const staked = facts.exitWindowSeconds > 0;
  const sym = facts.symbol.toLowerCase();
  const latency = staked
    ? { typical: facts.exitWindowSeconds, worst: null } // RA-6 honest unbounded queue
    : { typical: 15, worst: 60 };
  const exitQueue = staked ? facts.exitWindowSeconds : null;
  return [
    {
      routeId: `accrue-usdc-${sym}-${chain}`,
      chainId: chain,
      fromSymbol: "USDC",
      toSymbol: facts.symbol,
      class: "ACCRUE",
      executor: "contract-direct",
      priceSource: "contract-rate",
      costModel: "gas-only",
      latencySeconds: { typical: 15, worst: 60 },
      reversible: true,
      reverseRouteId: `liquidate-${sym}-usdc-${chain}`,
      exitQueueDelaySeconds: null,
      minAmountBase: "0",
      maxAmountBase: null,
    },
    {
      routeId: `liquidate-${sym}-usdc-${chain}`,
      chainId: chain,
      fromSymbol: facts.symbol,
      toSymbol: "USDC",
      class: "LIQUIDATE",
      executor: "contract-direct",
      priceSource: "contract-rate",
      costModel: "gas-only",
      latencySeconds: latency,
      reversible: true,
      reverseRouteId: `accrue-usdc-${sym}-${chain}`,
      exitQueueDelaySeconds: exitQueue,
      minAmountBase: "0",
      maxAmountBase: null,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Capability-graph declaration rows (schema v0.2.0 — dossier R-2)      */
/*                                                                      */
/* Dormant, attested, phase/tier-gated: visible, queryable, covered by  */
/* the payloadHash attestation, executableNow:false. Activating a venue */
/* later is a flag flip on an attested row, not an integration project. */
/* HONESTY POSTURE of every field below: contract addresses are null    */
/* until pinned by a real chain read at F1 (never fabricated); yield    */
/* rateBps is null until measured; latency/exit numbers are DECLARED    */
/* ENVELOPES (policy, upper-bound planning) replaced by measured facts  */
/* at F1; worst:null keeps the deadline discipline refusing until       */
/* pinned. Provenance claims carry citations; everything else stays     */
/* silent (absent = not attested).                                      */
/* ------------------------------------------------------------------ */

/* DOSSIER_AS_OF / DOSSIER_REF are exported above (single source, first-test imports them). */

const DOSSIER_CITATION: RegistryCitation = {
  kind: "review-dossier",
  uri: DOSSIER_REF,
  sha256: null,
  retrievedAt: DOSSIER_AS_OF,
  note: "Independent verification of the load-bearing claims (RHJ issuer disclosures; Tydro oracle history) happened at dossier intake, 2026-11-23.",
};

/** RHJ issuer-disclosure citations — the first verified legalClass rows (dossier §5). */
const RHJ_CITATIONS: RegistryCitation[] = [
  {
    kind: "issuer-disclosure",
    uri: "RHJ (Robinhood Assets (Jersey) Limited) Base Prospectus — Reg S offering circular; issuer LEI 984500ADFHQZ9D6B9A29 (incorporated 2025-10-23)",
    sha256: null, // document hash pin queued with the public-repo artifact set
    retrievedAt: DOSSIER_AS_OF,
    note: "Stock Tokens are tokenised DEBT securities of RHJ — fully collateralised, limited-recourse tracker certificates; holders bear issuer credit risk; RHJ is an SPV NOT authorised or supervised by the JFSC. Relay-verified 2026-11-23.",
  },
  DOSSIER_CITATION,
];

/** Tydro oracle provenance — the live-field demonstration row (dossier §4, the Tydro rule). */
const TYDRO_ORACLE: RegistryOracleProvenance = {
  provider: "chainlink",
  feedAddress: null, // pin by eth_call at F1 rehearsal — never fabricated
  redundancy: ["redstone"],
  asOf: DOSSIER_AS_OF,
  verifyCadenceSeconds: GOVERNANCE_TTL_SECONDS, // 30d re-attestation cadence (R-CG4)
  source: "verified",
  citation: {
    kind: "review-dossier",
    uri: DOSSIER_REF,
    sha256: null,
    retrievedAt: DOSSIER_AS_OF,
    note: "VERIFIED TIMELINE: Tydro (Ink, Aave v3 whitelabel) launched Oct 2025 on Chaos oracles exclusively; May 2026 suspected Chaos Labs attack -> markets paused, migrated to Chainlink with RedStone redundancy, resumed under a liquidation grace period, no user losses; Q2 2026 review: fully on Chainlink as primary, Ink's largest lending protocol ($400M+).",
  },
};

/** Robinhood demo-jurisdiction opinion — the dossier's §5.3 directional flag, encoded as dated opinion (R-CG2). */
const RH_DEMO_OPINION: RegistryOpinion = {
  maturityNote:
    "DIRECTIONAL OPINION, NOT FACT: rehearsed end-to-end on testnet (Task 50 — 1 TSLA <-> 1 AMZN, receipted; fixtures are Skia mocks, no RHJ token is pinned on the testnet chain). Any MAINNET public demo involving real Stock Tokens sits inside the issuer's Reg S perimeter (see jurisdictionRestrictions) — route the demo through a non-US-restricted path or keep the headline demo on testnet/rehearsal fixtures. Decide BEFORE the mainnet date is announced, not after.",
  riskTier: null,
  basis: null,
  asOf: DOSSIER_AS_OF,
};

/** Tydro venue-maturity opinion — demonstrates opinion.* with a named basis (R-CG2). */
const TYDRO_OPINION: RegistryOpinion = {
  maturityNote:
    "DIRECTIONAL OPINION, NOT FACT: Ink's largest lending protocol per the Q2 2026 review relayed in the dossier ($400M+ TVL). Whitelabel of Aave v3 — same engine, DIFFERENT trust chain than native Aave; verify market parameters and oracle feeds at F1 before any F2+ activation.",
  riskTier: null,
  basis: "tvl",
  asOf: DOSSIER_AS_OF,
};

const XSTAKING_OPINION: RegistryOpinion = {
  maturityNote:
    "DIRECTIONAL OPINION, NOT FACT: X Layer native staking (xETH/xBETH) is the flagship Phase-4 capability for the X Layer grant narrative — declared F0 so activation becomes a flag flip on an attested row, not an integration project. Exact xBETH mechanism (boosted variant? rebasing?) deliberately UNATTESTED until F1 pins it — a rebasing mechanics fact would flip the settlement hard-filter.",
  riskTier: null,
  basis: null,
  asOf: DOSSIER_AS_OF,
};

interface DeclaredAssetSpec {
  chain: ChainId;
  symbol: string;
  displayName: string;
  exposure: Exposure;
  capitalState: CapitalState;
  backing: RegistryBacking | null;
  yieldRow: RegistryYield | null;
  referenceAsset?: string;
  legalClass?: LegalClass;
  legalClassSource?: VerificationSource;
  legalClassCitations?: RegistryCitation[];
  jurisdictionRestrictions?: RegistryJurisdiction;
  oracleProvenance?: RegistryOracleProvenance;
  opinion?: RegistryOpinion;
  reach?: RegistryReach;
  control?: RegistryControl;
  mechanics?: RegistryMechanics;
  verificationRefs?: string[];
  /** default "external-proposed" — override for protocol-truth rows (e.g. native gas). */
  deployment?: DeploymentTier;
}

function declaredRow(spec: DeclaredAssetSpec): RegistryAsset {
  return {
    chainId: spec.chain,
    symbol: spec.symbol,
    displayName: spec.displayName,
    contractAddress: null, // pinned at F1 rehearsal — never fabricated
    exposure: spec.exposure,
    capitalState: spec.capitalState,
    backing: spec.backing,
    yield: spec.yieldRow,
    control: spec.control ?? null, // honest emptiness: control facts NOT attested for unverified venues (claiming "none" unverified would be a lie)
    reach: spec.reach ?? null,
    mechanics: spec.mechanics ?? null, // decimals/mechanics stay unattested until pinned
    deployment: spec.deployment ?? "external-proposed",
    listingStatus: "proposed",
    deprecatedAt: null,
    lastUpdatedAt: SEED_AS_OF,
    freshnessClass: "governance",
    legalClass: spec.legalClass,
    legalClassSource: spec.legalClassSource,
    legalClassCitations: spec.legalClassCitations,
    jurisdictionRestrictions: spec.jurisdictionRestrictions,
    referenceAsset: spec.referenceAsset,
    oracleProvenance: spec.oracleProvenance,
    opinion: spec.opinion,
    verificationRefs: spec.verificationRefs,
  };
}

function declaredRoute(spec: {
  routeId: string;
  chain: ChainId;
  from: string;
  to: string;
  cls: RouteClass;
  venue: string;
  venueRelationship: VenueRelationship;
  tier: ActivationTier;
  reverseRouteId: string | null;
  reversible: boolean;
  latencyTypical: number;
  latencyWorst: number | null;
  exitQueueDelaySeconds?: number | null;
  maxAmountBase: string; // declared-envelope policy bound (RA-6: external-venue/skia-desk MUST bound)
  verificationRefs?: string[];
}): RegistryRouteSeed {
  return {
    routeId: spec.routeId,
    chainId: spec.chain,
    fromSymbol: spec.from,
    toSymbol: spec.to,
    class: spec.cls,
    executor: "external-venue",
    priceSource: "contract-rate",
    costModel: "gas-only",
    latencySeconds: { typical: spec.latencyTypical, worst: spec.latencyWorst },
    reversible: spec.reversible,
    reverseRouteId: spec.reverseRouteId,
    exitQueueDelaySeconds: spec.exitQueueDelaySeconds ?? null,
    minAmountBase: "0",
    maxAmountBase: spec.maxAmountBase,
    venue: spec.venue,
    venueRelationship: spec.venueRelationship,
    capabilityState: "experimental",
    activationTier: spec.tier,
    verificationRefs: spec.verificationRefs ?? [DOSSIER_REF],
  };
}

function buildCapabilityRows(): { assets: RegistryAsset[]; routes: RegistryRouteSeed[] } {
  const assets: RegistryAsset[] = [];
  const routes: RegistryRouteSeed[] = [];
  // Task 54 (2026-11-23): the 2026-11-22 rehearsal intake receipts ride the
  // lending/staking capability rows + routes they rehearse (mechanics claims
  // upgraded to receipted). DOSSIER_REF stays first — CG-11 pins provenance.
  const REHEARSAL_REFS = [DOSSIER_REF, REHEARSAL_INTAKE_REF];

  // ---- X Layer: native staking (xETH/xBETH) + Aave v3 native lending ----
  assets.push(
    declaredRow({
      chain: "xlayer",
      symbol: "ETH",
      displayName: "ETH (X Layer native gas asset)",
      exposure: "ETH",
      capitalState: "IDLE",
      backing: {
        model: "native-gas",
        underlyingSymbol: null,
        counterparty: null,
        note: "Native gas asset of X Layer — protocol-truth facts (18 decimals, non-rebasing). Registered as the source asset of the declared STAKE route.",
        asOf: DOSSIER_AS_OF,
        source: DOSSIER_REF,
      },
      yieldRow: { source: null, accrual: "none", rateBps: null, asOf: null },
      control: {
        // protocol-truth for a native asset
        freezeAuthority: "none",
        freezeAuthorityDetail: null,
        pauseAuthority: "none",
        pauseAuthorityDetail: null,
        upgradeability: "immutable",
        upgradeAdminDetail: null,
        transferRestrictions: "none",
      },
      mechanics: { decimals: 18, rebasing: false, transferFeeBps: 0, hooked: false, permitSupported: false },
      legalClass: "native",
      legalClassSource: "asserted", // protocol-truth, but keep the posture honest: asserted until reviewed like any row
      deployment: "external-live", // the native gas asset IS live on X Layer — the row is new, the asset is not
      verificationRefs: [DOSSIER_REF],
      // no opinion here: the directional staking note belongs on xETH (the capability), not the gas asset
    }),
    declaredRow({
      chain: "xlayer",
      symbol: "xETH",
      displayName: "xETH (X Layer native liquid staking — dossier-declared)",
      exposure: "ETH",
      capitalState: "STAKED",
      backing: {
        model: "lst",
        underlyingSymbol: "ETH",
        counterparty: "X Layer native staking (OKX ecosystem) — dossier-declared",
        note: "F0 DECLARATION ROW: attested from the 2026-11-23 capability-graph dossier; contract address, decimals, rate facts and unstake queue are pending-pin at F1 rehearsal. Rebasing status unknown -> mechanics deliberately unattested (a rebasing fact flips the settlement hard-filter).",
        asOf: DOSSIER_AS_OF,
        source: DOSSIER_REF,
      },
      yieldRow: {
        source: "X Layer staking rewards (dossier-declared; rate pending measurement)",
        accrual: "appreciating",
        rateBps: null, // never a fabricated number — measured at F1
        asOf: null,
      },
      legalClass: "lp-receipt",
      legalClassSource: "asserted",
      verificationRefs: REHEARSAL_REFS, // staking shape receipted on the MockXOKB rehearsal ground (2026-11-22)
      opinion: XSTAKING_OPINION,
    }),
    declaredRow({
      chain: "xlayer",
      symbol: "xBETH",
      displayName: "xBETH (X Layer staking variant — dossier-declared)",
      exposure: "ETH",
      capitalState: "STAKED",
      backing: {
        model: "lst",
        underlyingSymbol: "ETH",
        counterparty: "X Layer native staking (OKX ecosystem) — dossier-declared",
        note: "F0 DECLARATION ROW: named in the dossier as the second X Layer staking asset; exact mechanism (boosted/rebasing/exit semantics) pending-pin at F1. Everything unattested stays unattested.",
        asOf: DOSSIER_AS_OF,
        source: DOSSIER_REF,
      },
      yieldRow: { source: "X Layer staking rewards (dossier-declared; rate pending measurement)", accrual: "appreciating", rateBps: null, asOf: null },
      legalClass: "lp-receipt",
      legalClassSource: "asserted",
      verificationRefs: REHEARSAL_REFS, // staking shape receipted on the MockXOKB rehearsal ground (2026-11-22)
    }),
    declaredRow({
      chain: "xlayer",
      symbol: "aUSDC",
      displayName: "aUSDC (Aave v3 native on X Layer — dossier-declared)",
      exposure: "USD",
      capitalState: "YIELD_ACCRUING",
      backing: {
        model: "overcollateralized",
        underlyingSymbol: "USDC",
        counterparty: "Aave v3 (native X Layer deployment, per dossier) — dossier-declared",
        note: "F0 DECLARATION ROW: Aave v3 native on X Layer per the dossier's chain analysis; aToken address, market parameters and supply rate pending-pin/measure at F1. venueRelationship: native — same engine as the protocol, native trust chain.",
        asOf: DOSSIER_AS_OF,
        source: DOSSIER_REF,
      },
      yieldRow: { source: "Aave v3 variable supply rate (pending measurement)", accrual: "appreciating", rateBps: null, asOf: null },
      legalClass: "lp-receipt",
      legalClassSource: "asserted",
      verificationRefs: REHEARSAL_REFS, // adapter mechanics receipted: real Aave v3.6 loop (Sepolia) + MockLendingPool ground (2026-11-22)
    }),
  );
  routes.push(
    declaredRoute({
      routeId: "stake-eth-xeth-xlayer",
      chain: "xlayer",
      from: "ETH",
      to: "xETH",
      cls: "STAKE",
      venue: "xlayer-native-staking",
      venueRelationship: "native",
      tier: "F0",
      reverseRouteId: "unstake-xeth-eth-xlayer",
      reversible: true,
      latencyTypical: 300, // declared envelope (policy) — replaced by measured facts at F1
      latencyWorst: null, // unbounded until pinned -> deadline discipline refuses
      maxAmountBase: "1000000000000000000", // 1 ETH declared rehearsal envelope
      verificationRefs: REHEARSAL_REFS, // staking battery receipted on the MockXOKB ground (2026-11-22)
    }),
    declaredRoute({
      routeId: "unstake-xeth-eth-xlayer",
      chain: "xlayer",
      from: "xETH",
      to: "ETH",
      cls: "UNSTAKE",
      venue: "xlayer-native-staking",
      venueRelationship: "native",
      tier: "F0",
      reverseRouteId: "stake-eth-xeth-xlayer",
      reversible: true,
      latencyTypical: 604_800, // 7-day declared PLANNING envelope — worst stays null until the real queue is pinned
      latencyWorst: null,
      maxAmountBase: "1000000000000000000",
      verificationRefs: REHEARSAL_REFS, // staking battery receipted on the MockXOKB ground (2026-11-22)
    }),
    declaredRoute({
      routeId: "accrue-usdc-ausdc-xlayer",
      chain: "xlayer",
      from: "USDC",
      to: "aUSDC",
      cls: "ACCRUE",
      venue: "aave-v3",
      venueRelationship: "native",
      tier: "F0",
      reverseRouteId: "liquidate-ausdc-usdc-xlayer",
      reversible: true,
      latencyTypical: 60,
      latencyWorst: 300,
      maxAmountBase: "1000000000", // 1,000 USDC declared rehearsal envelope
      verificationRefs: REHEARSAL_REFS, // adapter mechanics receipted: real Aave v3.6 loop (Sepolia) + MockLendingPool ground (2026-11-22)
    }),
    declaredRoute({
      routeId: "liquidate-ausdc-usdc-xlayer",
      chain: "xlayer",
      from: "aUSDC",
      to: "USDC",
      cls: "LIQUIDATE",
      venue: "aave-v3",
      venueRelationship: "native",
      tier: "F0",
      reverseRouteId: "accrue-usdc-ausdc-xlayer",
      reversible: true,
      latencyTypical: 60,
      latencyWorst: null, // honest until pinned: no deadline can be promised on an unpinned venue
      maxAmountBase: "1000000000",
      verificationRefs: REHEARSAL_REFS, // adapter mechanics receipted: real Aave v3.6 loop (Sepolia) + MockLendingPool ground (2026-11-22)
    }),
  );

  // ---- Ink: Tydro (Aave v3 whitelabel) lending — the live-oracle demonstration row ----
  assets.push(
    declaredRow({
      chain: "ink",
      symbol: "aUSDC",
      displayName: "aUSDC (Tydro — Aave v3 whitelabel on Ink)",
      exposure: "USD",
      capitalState: "YIELD_ACCRUING",
      backing: {
        model: "overcollateralized",
        underlyingSymbol: "USDC",
        counterparty: "Tydro (Aave v3 whitelabel on Ink) — dossier-declared",
        note: "F0 DECLARATION ROW: venueRelationship whitelabel — same engine as Aave, DIFFERENT trust chain (that is the point of the field). Oracle provenance carried and cadence-degraded per R-CG4; aToken address + market parameters pending-pin at F1.",
        asOf: DOSSIER_AS_OF,
        source: DOSSIER_REF,
      },
      yieldRow: { source: "Tydro variable supply rate (pending measurement)", accrual: "appreciating", rateBps: null, asOf: null },
      legalClass: "lp-receipt",
      legalClassSource: "asserted",
      oracleProvenance: TYDRO_ORACLE,
      verificationRefs: REHEARSAL_REFS, // engine-family adapter mechanics receipted (real Aave v3.6, Sepolia 2026-11-22); Tydro venue itself stays pending-pin
      opinion: TYDRO_OPINION,
    }),
  );
  routes.push(
    declaredRoute({
      routeId: "accrue-usdc-ausdc-ink",
      chain: "ink",
      from: "USDC",
      to: "aUSDC",
      cls: "ACCRUE",
      venue: "tydro",
      venueRelationship: "whitelabel",
      tier: "F0",
      reverseRouteId: "liquidate-ausdc-usdc-ink",
      reversible: true,
      latencyTypical: 60,
      latencyWorst: 300,
      maxAmountBase: "1000000000",
      verificationRefs: REHEARSAL_REFS, // engine-family adapter mechanics receipted (real Aave v3.6, Sepolia 2026-11-22); Tydro venue stays pending-pin
    }),
    declaredRoute({
      routeId: "liquidate-ausdc-usdc-ink",
      chain: "ink",
      from: "aUSDC",
      to: "USDC",
      cls: "LIQUIDATE",
      venue: "tydro",
      venueRelationship: "whitelabel",
      tier: "F0",
      reverseRouteId: "accrue-usdc-ausdc-ink",
      reversible: true,
      latencyTypical: 60,
      latencyWorst: null,
      maxAmountBase: "1000000000",
      verificationRefs: REHEARSAL_REFS, // engine-family adapter mechanics receipted (real Aave v3.6, Sepolia 2026-11-22); Tydro venue stays pending-pin
    }),
  );

  // ---- Robinhood: stock tokens as VERIFIED tokenized-debt-security rows ----
  const rhRefs = [DOSSIER_REF, "docs/ops/robinhood-settlement-verification-runbook.md"];
  for (const [sym, ref] of [
    ["TSLA", "TSLA"],
    ["AMZN", "AMZN"],
  ] as const) {
    assets.push(
      declaredRow({
        chain: "robinhood",
        symbol: sym,
        displayName: `${sym} Stock Token (RHJ tokenized debt security — class verified)`,
        exposure: "OTHER", // the exposure axis stays honest: a stock token is NOT USD/EUR/BTC/ETH exposure
        capitalState: "IDLE",
        referenceAsset: ref, // the economic reference — no anonymous OTHER (invariant)
        backing: {
          model: "wrapped-custodial",
          underlyingSymbol: ref,
          counterparty: "Robinhood Assets (Jersey) Limited (RHJ) — issuer of record",
          note: "The ROW declares the RHJ instrument class (legalClass VERIFIED via issuer disclosure). The 2026-11-22 testnet rehearsal used Skia mock fixtures — no RHJ token is pinned on the testnet chain; contract address stays null until a real pin. Holder bears issuer credit risk (prospectus-stated).",
          asOf: DOSSIER_AS_OF,
          source: DOSSIER_REF,
        },
        yieldRow: { source: null, accrual: "none", rateBps: null, asOf: null },
        legalClass: "tokenized-debt-security",
        legalClassSource: "verified",
        legalClassCitations: RHJ_CITATIONS,
        jurisdictionRestrictions: {
          codes: ["US", "CA", "GB", "CH"], // Reg S: US persons; restricted also in Canada, the UK, Switzerland (dossier-verified)
          source: "RHJ Base Prospectus — Regulation S offering restrictions (encoded as DATA; the registry encodes, it does not enforce)",
          asOf: DOSSIER_AS_OF,
        },
        reach: {
          collateralVenues: ["morpho"], // Morpho accepted Stock Tokens as collateral (2026-10-22, per dossier)
          paymentRailNote: null,
          asOf: DOSSIER_AS_OF,
          source: DOSSIER_REF,
        },
        verificationRefs: rhRefs,
        opinion: RH_DEMO_OPINION,
      }),
    );
  }
  routes.push(
    {
      // The rehearsed desk lane: receipts exist (Task 50), but the standing
      // runtime stays singular — rehearsed != production surface (F1).
      routeId: "swap-tsla-amzn-robinhood",
      chainId: "robinhood",
      fromSymbol: "TSLA",
      toSymbol: "AMZN",
      class: "SWAP",
      executor: "skia-desk",
      priceSource: "quoted",
      costModel: "quoted-spread",
      latencySeconds: { typical: 15, worst: 120 },
      reversible: true,
      reverseRouteId: "swap-amzn-tsla-robinhood",
      exitQueueDelaySeconds: null,
      minAmountBase: "0",
      maxAmountBase: "1000000", // 1 unit @ 6 decimals — the rehearsal envelope; the desk bounds its float (RA-6)
      venue: "skia-desk",
      venueRelationship: "native",
      capabilityState: "experimental",
      activationTier: "F1", // rehearsed on testnet, program keys, receipted
      verificationRefs: rhRefs,
    },
    {
      routeId: "swap-amzn-tsla-robinhood",
      chainId: "robinhood",
      fromSymbol: "AMZN",
      toSymbol: "TSLA",
      class: "SWAP",
      executor: "skia-desk",
      priceSource: "quoted",
      costModel: "quoted-spread",
      latencySeconds: { typical: 15, worst: 120 },
      reversible: true,
      reverseRouteId: "swap-tsla-amzn-robinhood",
      exitQueueDelaySeconds: null,
      minAmountBase: "0",
      maxAmountBase: "1000000",
      venue: "skia-desk",
      venueRelationship: "native",
      capabilityState: "experimental",
      activationTier: "F1",
      verificationRefs: rhRefs,
    },
  );

  return { assets, routes };
}

function buildSeedRows(): { assets: RegistryAsset[]; routes: RegistryRouteSeed[] } {
  const assets: RegistryAsset[] = [];
  const routes: RegistryRouteSeed[] = [];

  for (const chain of LIVE_CHAIN_IDS) {
    assets.push(canonicalStableRow(chain, "USDC"), canonicalStableRow(chain, "DAI"));
    for (const symbol of THIN_SYMBOLS) assets.push(thinRow(chain, symbol));
    routes.push(swapRoute(chain, "USDC", "DAI"), swapRoute(chain, "DAI", "USDC"));
  }
  for (const chain of FIXTURE_CHAINS) {
    assets.push(fixtureRow(chain, FIXTURE_VAULT_FACTS.MOCKYUSD));
    assets.push(fixtureRow(chain, FIXTURE_VAULT_FACTS.MOCKSTKUSD));
    routes.push(...fixtureRoutes(chain, FIXTURE_VAULT_FACTS.MOCKYUSD));
    routes.push(...fixtureRoutes(chain, FIXTURE_VAULT_FACTS.MOCKSTKUSD));
  }
  const capability = buildCapabilityRows();
  assets.push(...capability.assets);
  routes.push(...capability.routes);
  return { assets, routes };
}

const SEED = buildSeedRows();

export function registryStats(): { assets: number; routes: number; liveChains: number } {
  return {
    assets: SEED.assets.length,
    routes: SEED.routes.length,
    liveChains: LIVE_CHAIN_IDS.length,
  };
}

/* ------------------------------------------------------------------ */
/* Invariants + execution guard (facts-in, gate-out — NOT advice)       */
/* ------------------------------------------------------------------ */

export function assertRouteInvariants(routes: RegistryRouteSeed[]): void {
  for (const r of routes) {
    if (r.reversible && r.reverseRouteId === null) {
      throw new Error(`RA-6 invariant violated: reversible route ${r.routeId} has null reverseRouteId`);
    }
    if (r.maxAmountBase === null && r.executor !== "contract-direct") {
      throw new Error(`RA-6 invariant violated: ${r.executor} route ${r.routeId} must bound maxAmountBase`);
    }
    // R-CG5: external-venue routes carry their trust chain — venue identity is
    // mandatory; "aggregator of anonymous liquidity" is not a registry row.
    if (r.executor === "external-venue" && (!r.venue || r.venue.length === 0)) {
      throw new Error(`R-CG5 invariant violated: external-venue route ${r.routeId} must name its venue`);
    }
  }
}

/** R-CG2/R-CG3 asset invariants: verified = citation-backed; no anonymous OTHER; opinions are dated. */
export function assertAssetInvariants(assets: RegistryAsset[]): void {
  for (const a of assets) {
    if (a.legalClassSource === "verified" && !(a.legalClassCitations && a.legalClassCitations.length > 0)) {
      throw new Error(`R-CG3 invariant violated: ${a.chainId}/${a.symbol} claims legalClassSource "verified" with no stored citation`);
    }
    if (a.legalClassSource && !a.legalClass) {
      throw new Error(`invariant violated: ${a.chainId}/${a.symbol} carries legalClassSource without legalClass`);
    }
    if (a.exposure === "OTHER" && (!a.referenceAsset || a.referenceAsset.length === 0)) {
      throw new Error(`invariant violated: ${a.chainId}/${a.symbol} has exposure OTHER with no referenceAsset — no anonymous OTHER`);
    }
    if (a.opinion && (!a.opinion.asOf || Number.isNaN(Number(a.opinion.asOf)))) {
      throw new Error(`R-CG2 invariant violated: ${a.chainId}/${a.symbol} carries an opinion without a valid asOf — opinion is dated, always`);
    }
    if (a.jurisdictionRestrictions && !(a.jurisdictionRestrictions.codes.length > 0)) {
      throw new Error(`invariant violated: ${a.chainId}/${a.symbol} jurisdictionRestrictions present but empty — omit it instead (honest emptiness)`);
    }
    // PH0-1 credibility gate, MECHANIZED (Qwen): "no Lido submission while the
    // registry serves mocks labeled attested."
    //   1. "attested" requires a pinned contract address — the only exception
    //      is protocol-truth native-gas backing (a chain's own gas asset).
    //      Mocks and empty thin rows can never re-attest by accident.
    if (a.listingStatus === "attested" && a.contractAddress === null && a.backing?.model !== "native-gas") {
      throw new Error(`PH0-1 invariant violated: ${a.chainId}/${a.symbol} claims listingStatus "attested" with no pinned contract — mocks and thin rows are "fixture"/"testnet", never "attested"`);
    }
    //   2. skia-mock backing MUST carry the "fixture" label — a mock can
    //      never present itself under any other listing status.
    if (a.backing?.model === "skia-mock" && a.listingStatus !== "fixture") {
      throw new Error(`PH0-1 invariant violated: ${a.chainId}/${a.symbol} has skia-mock backing but is not labeled "fixture"`);
    }
  }
}
assertRouteInvariants(SEED.routes);
assertAssetInvariants(SEED.assets);

export type RouteRefusalCode =
  | "MECHANICS_HARD_REFUSE"
  | "PHASE_GATED"
  | "TIER_GATED"
  | "EXIT_WINDOW_EXCEEDS_DEADLINE"
  | "UNBOUNDED_EXIT_QUEUE"
  | "LATENCY_WORST_EXCEEDS_DEADLINE";

export interface RouteExecutionEvaluation {
  routeId: string;
  executableNow: boolean;
  eligible: boolean;
  refusal: null | {
    /** Priority-ordered first applicable code (mechanics > phase > time). */
    primary: RouteRefusalCode;
    /** ALL applicable codes — a route can be gated for more than one reason. */
    codes: RouteRefusalCode[];
    routeClass: RouteClass;
    earliestPhase: number | null;
    detail: string;
  };
}

/**
 * Tier-aware executability (R-CG1): a route executes only when its class
 * phase is open AND its activation tier is F4 (or untracked — legacy lanes).
 * Dormant rows (F0/F1) report executableNow:false even for Phase-1 SWAP —
 * rehearsed is not a production surface. Exports for first-test evidence.
 */
export function isTierExecutable(route: Pick<RegistryRouteSeed, "activationTier">): boolean {
  return route.activationTier === undefined || route.activationTier === "F4";
}

/**
 * The EXECUTION gate a deadline-constrained settlement path runs before it
 * may quote/execute a route. This is where the RFC negative control lives at
 * the application layer ("1-hour-deadline agent must REFUSE the 3-day-exit
 * asset"). Registry READS never call this — visibility without executability
 * is the whole point (§6.6).
 *
 * Multi-cause by design: in Phase 1 an ACCRUE/LIQUIDATE route is gated by
 * phase AND (once Phase 2 opens) would be gated by the deadline rule — the
 * driver needs to prove the deadline discipline independently of the phase
 * dial, so all applicable codes are collected. `phaseNow` defaults to the
 * live config; the acceptance driver passes 2 for the what-if leg (documented
 * as simulation, never a config change). Refusal priority: mechanics >
 * phase > tier > time.
 */

export function evaluateRouteExecution(
  route: RegistryRouteSeed,
  args: { deadlineSeconds?: number | null; exitAsset?: RegistryAsset | null; phaseNow?: number } = {},
): RouteExecutionEvaluation {
  const phaseNow = args.phaseNow ?? REGISTRY_PHASE_NOW;
  const earliestPhase = ROUTE_CLASS_PHASE[route.class];
  const executableNow = earliestPhase <= phaseNow && isTierExecutable(route);
  const deadline = args.deadlineSeconds ?? null;

  const codes: RouteRefusalCode[] = [];
  const details: string[] = [];

  // 1) Mechanics is a HARD filter (§6.2): the settlement engine asserts exact
  //    balance deltas and settles exact signed amounts.
  const m = args.exitAsset?.mechanics ?? null;
  if (m && (m.rebasing || m.transferFeeBps > 0)) {
    codes.push("MECHANICS_HARD_REFUSE");
    details.push(
      m.rebasing
        ? "rebasing asset — exact-amount commit/reveal cannot hold; refuse-or-wrap"
        : `transfer fee ${m.transferFeeBps} bps breaks exact balance-delta settlement`,
    );
  }

  // 2) Phase gate (R7 single code, details carry the phase).
  if (earliestPhase > phaseNow) {
    codes.push("PHASE_GATED");
    details.push(`route class ${route.class} opens at Phase ${earliestPhase}`);
  }

  // 2b) Tier gate (R-CG1): declared/rehearsed capability rows refuse even when
  //     their class phase is open — flags gate ACTIVATION, not EXISTENCE.
  if (!isTierExecutable(route)) {
    codes.push("TIER_GATED");
    details.push(
      `activationTier ${route.activationTier} — declared/rehearsed capability, not yet activated for execution (F0-F4 ladder)`,
    );
  }

  // 3) Deadline vs exit facts.
  if (deadline !== null) {
    if (route.exitQueueDelaySeconds !== null && route.exitQueueDelaySeconds > deadline) {
      codes.push("EXIT_WINDOW_EXCEEDS_DEADLINE");
      details.push(`exit queue ${route.exitQueueDelaySeconds}s > deadline ${deadline}s — the 3-day-exit asset must be refused`);
    }
    if (route.exitQueueDelaySeconds === null && route.latencySeconds.worst === null) {
      codes.push("UNBOUNDED_EXIT_QUEUE");
      details.push("latencySeconds.worst is null (unbounded queue, RA-6) — no deadline can be promised");
    }
    if (route.latencySeconds.worst !== null && route.latencySeconds.worst > deadline) {
      codes.push("LATENCY_WORST_EXCEEDS_DEADLINE");
      details.push(`worst-case latency ${route.latencySeconds.worst}s > deadline ${deadline}s`);
    }
  }

  const primary = codes[0] ?? null;
  return {
    routeId: route.routeId,
    executableNow,
    eligible: codes.length === 0,
    refusal: primary
      ? {
          primary,
          codes,
          routeClass: route.class,
          earliestPhase: earliestPhase <= phaseNow ? null : earliestPhase,
          detail: details.join("; "),
        }
      : null,
  };
}

/* ------------------------------------------------------------------ */
/* Response builder (filters + computed fields + attestation)          */
/* ------------------------------------------------------------------ */

export interface RegistryQuery {
  chainId?: ChainId | null;
  symbol?: string | null;
  exposure?: Exposure | null;
  capitalState?: CapitalState | null;
  includeGated?: boolean; // default true — reads never gate
  includeDeprecated?: boolean; // default false
  nowSeconds?: number;
}

function exposureRefOf(chain: ChainId, symbol: string): { exposure: Exposure; referenceAsset: string | undefined } | null {
  const row = SEED.assets.find((a) => a.chainId === chain && a.symbol === symbol);
  return row ? { exposure: row.exposure, referenceAsset: row.referenceAsset } : null;
}

/**
 * OTHER-aware exposure comparison (v0.2.0): OTHER rows are their own class
 * keyed by referenceAsset — TSLA exposure != AMZN exposure even though both
 * are exposure:"OTHER". Same enum class + same reference = same exposure.
 */
function sameExposureOf(
  from: { exposure: Exposure; referenceAsset: string | undefined } | null,
  to: { exposure: Exposure; referenceAsset: string | undefined } | null,
): boolean {
  if (!from || !to) return false;
  if (from.exposure !== to.exposure) return false;
  if (from.exposure === "OTHER") {
    return from.referenceAsset !== undefined && from.referenceAsset === to.referenceAsset;
  }
  return true;
}

function degradeStale<T>(group: StaleDetailEntry["group"], value: T | null, asOfSeconds: number | null, now: number, staleDetail: StaleDetailEntry[], symbol: string, ttl: number): T | null {
  if (asOfSeconds === null) return value; // no asOf -> not time-managed
  const age = now - asOfSeconds;
  if (age > ttl) {
    staleDetail.push({ group, symbol, ageSeconds: age, breach: true });
    return null; // RA-5: degrade to null — honest emptiness over stale data
  }
  return value;
}

export function buildRegistryResponse(query: RegistryQuery = {}): RegistryResponse {
  const now = query.nowSeconds ?? Math.floor(Date.now() / 1000);
  const includeGated = query.includeGated ?? true;
  const includeDeprecated = query.includeDeprecated ?? false;
  const staleDetail: StaleDetailEntry[] = [];

  // ---- assets (RA-5 freshness applied at read) ----
  let assets: RegistryAsset[] = SEED.assets
    .filter((a) => (query.chainId ? a.chainId === query.chainId : true))
    // Symbol filter is case-insensitive on BOTH sides (Q-1 semantics). The
    // v0.2.0 capability rows carry the registry's first mixed-case symbols
    // (aUSDC, xETH, xBETH) — the old query-only uppercase comparison silently
    // zeroed them. Keying stays exact (chainId, symbol); this is a lookup
    // convenience, not a re-key.
    .filter((a) => (query.symbol ? a.symbol.toUpperCase() === query.symbol.toUpperCase() : true))
    .filter((a) => (query.exposure ? a.exposure === query.exposure : true))
    .filter((a) => (query.capitalState ? a.capitalState === query.capitalState : true))
    .filter((a) => (includeDeprecated ? true : a.listingStatus !== "deprecated"))
    .map((a) => {
      const out: RegistryAsset = { ...a };
      if (out.yield?.asOf) {
        const kept = degradeStale<RegistryYield>(
          "yield",
          out.yield,
          Number(out.yield.asOf),
          now,
          staleDetail,
          out.symbol,
          VOLATILE_TTL_SECONDS,
        );
        out.yield = kept;
      }
      if (out.backing?.asOf) {
        out.backing = degradeStale<RegistryBacking>(
          "backing",
          out.backing,
          Number(out.backing.asOf),
          now,
          staleDetail,
          out.symbol,
          GOVERNANCE_TTL_SECONDS,
        );
      }
      if (out.reach?.asOf) {
        out.reach = degradeStale<RegistryReach>(
          "reach",
          out.reach,
          Number(out.reach.asOf),
          now,
          staleDetail,
          out.symbol,
          GOVERNANCE_TTL_SECONDS,
        );
      }
      // R-CG4 liveness: oracleProvenance degrades on ITS OWN cadence — the
      // Tydro rule. An attestation nobody re-verifies degrades to null, it
      // does not silently rot. Dormant rows carry the same clock as live ones.
      if (out.oracleProvenance) {
        const op = out.oracleProvenance;
        const age = now - Number(op.asOf);
        if (Number.isFinite(age) && age > op.verifyCadenceSeconds) {
          staleDetail.push({ group: "oracleProvenance", symbol: out.symbol, ageSeconds: age, breach: true });
          out.oracleProvenance = undefined;
        }
      }
      return out;
    });

  // ---- routes (RA-7 computed fields; reads never gate) ----
  let routes: RegistryRoute[] = SEED.routes
    .filter((r) => (query.chainId ? r.chainId === query.chainId : true))
    .filter((r) =>
      query.symbol
        ? r.fromSymbol.toUpperCase() === query.symbol.toUpperCase() ||
          r.toSymbol.toUpperCase() === query.symbol.toUpperCase()
        : true,
    )
    .map((r) => {
      const from = exposureRefOf(r.chainId, r.fromSymbol);
      const to = exposureRefOf(r.chainId, r.toSymbol);
      return {
        ...r,
        sameExposure: sameExposureOf(from, to),
        executableNow: ROUTE_CLASS_PHASE[r.class] <= REGISTRY_PHASE_NOW && isTierExecutable(r),
      };
    })
    .filter((r) => (includeGated ? true : r.executableNow));

  // ---- attestation over the RETURNED payload (RA-1 exclusions applied) ----
  const payload = {
    assets: assets.map((a) => ({ ...a })),
    routes: routes.map((r) => {
      const rest: Omit<RegistryRoute, "sameExposure" | "executableNow"> = {
        routeId: r.routeId,
        chainId: r.chainId,
        fromSymbol: r.fromSymbol,
        toSymbol: r.toSymbol,
        class: r.class,
        executor: r.executor,
        priceSource: r.priceSource,
        costModel: r.costModel,
        latencySeconds: r.latencySeconds,
        reversible: r.reversible,
        reverseRouteId: r.reverseRouteId,
        exitQueueDelaySeconds: r.exitQueueDelaySeconds,
        minAmountBase: r.minAmountBase,
        maxAmountBase: r.maxAmountBase,
        // capability-graph stored fields ride the attested payload (v0.2.0)
        venue: r.venue,
        venueRelationship: r.venueRelationship,
        capabilityState: r.capabilityState,
        activationTier: r.activationTier,
        verificationRefs: r.verificationRefs,
      };
      return rest;
    }),
  };
  const payloadHash = jcsPayloadHash(payload as unknown as Json);

  const response: RegistryResponse = {
    attestation: {
      registryVersion: REGISTRY_VERSION,
      payloadHash,
      signedAt: String(now),
      signer: null,
      signature: null,
      validUntil: String(now + ATTESTATION_TTL_SECONDS),
    },
    stale: staleDetail.length > 0,
    staleDetail,
    note:
      query.chainId && CHAINS[query.chainId]?.status === "dormant"
        ? "Dormant chain — no registry rows by construction (no deployment, no assets, not Phase 1). Reads stay friendly; quote refusal is the fail-fast surface."
        : "Keyless dev posture: signer/signature null until RA-4 lands and seeds return. payloadHash is verifiable (RFC 8785) regardless.",
    assets,
    routes,
  };
  return response;
}
