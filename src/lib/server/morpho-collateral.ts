/**
 * morpho-collateral.ts — the Morpho collateral read path (Phase 0 credibility
 * gate, PH0-1). A FOCUSED attestation surface for the three collateral assets
 * that anchor Skia's Morpho thesis: wstETH (Lido), WETH, USDC on Ethereum
 * mainnet (chainIdNumeric 1).
 *
 * Why a separate module (not rows in capital-registry.ts): the capital
 * registry is keyed by APP-chain labels (testnet settlement keys). Morpho
 * collateral facts are MAINNET venue facts — mixing them into app-chain rows
 * would blur the settlement/testnet boundary the registry exists to protect.
 * The records here key by the REAL EIP-155 chain id (1) and carry their own
 * attestation envelope, same machinery (RFC 8785 JCS payloadHash, RA-2 TTL,
 * RA-5 degrade-to-null staleness).
 *
 * What "attested" MEANS on this surface (pin; formalized in PH0-3):
 *   1. every load-bearing field is SOURCE-CITED — primary sources only
 *      (chain records, issuer/protocol docs, API responses), each citation
 *      hash-pinned to an in-repo artifact with retrievedAt;
 *   2. a freshness class + SLO is assigned and ENFORCED (volatile fields
 *      degrade to null past TTL — stale data is never served as fact);
 *   3. the payloadHash is RECOMPUTABLE by any client: RFC 8785 (JCS)
 *      canonical JSON, keccak256 over UTF-8 (same vectors as the capital
 *      registry: scripts/registry-attestation-vectors.ts).
 *   It is explicitly NOT a cryptographic signature: signer/signature are
 *   null (keyless interim posture, RA-4 open). Trust = recompute, not identity.
 *
 * Facts-not-narrative: the USDC row publishes its near-zero collateral usage
 * ($19.2k) next to its dominant loan-side role (782 markets, $737.1M) exactly
 * as measured. The registry carries facts; the thesis is written elsewhere.
 *
 * Data provenance: src/lib/server/morpho-collateral-snapshot.json (one 2026-
 * 12-20 verification batch: on-chain eth_call reads block-pinned at 26672742;
 * Morpho Blue API artifacts sha256-pinned under
 * tool-results/phase0-morpho-collateral-2026-12-20/). PH0-2 adds the refresher
 * that regenerates the snapshot; until it runs, the asOf fields age honestly
 * and the volatile usage block DEGRADES TO NULL past its SLO.
 */

import {
  ATTESTATION_TTL_SECONDS,
  GOVERNANCE_TTL_SECONDS,
  VOLATILE_TTL_SECONDS,
  jcsCanonicalize,
  jcsPayloadHash,
  type Json,
} from "./capital-registry";
import snapshot from "./morpho-collateral-snapshot.json";
import uptimeState from "../../../scripts/registry-freshness/morpho-collateral-uptime.json";

/** Version of THIS surface's schema (independent of the capital registry's
 *  REGISTRY_VERSION — additive-only evolution, consumers ignore unknowns). */
export const MORPHO_COLLATERAL_VERSION = "0.1.0";

/**
 * PH0-3 — the attested definition, ON THE WIRE. Every reviewer of the live
 * endpoint sees the standard, not just the claim. Formalized (with runbook,
 * SLO table, artifact-pin manifest) in docs/ops/morpho-collateral-registry.md.
 */
export const ATTESTED_DEFINITION =
  "\"attested\" on this surface = (1) SOURCE-CITED: every load-bearing field carries a primary-source citation " +
  "(chain record, issuer/protocol docs, or API response) with a sha256-pinned in-repo artifact and retrievedAt; " +
  "sha256: null means the pin is QUEUED and says so — never a silent absence. " +
  "(2) FRESHNESS-ENFORCED: volatile fields (venue usage) carry a 1h SLO and governance fields (backing) a 30d SLO; " +
  "past SLO they degrade to null at read — honest emptiness over stale data — and the refresher " +
  "(scripts/morpho-collateral-refresh.ts) re-verifies on schedule, refusing the write on any symbol mismatch. " +
  "(3) RECOMPUTABLE: attestation.payloadHash is keccak256 over the RFC 8785 (JCS) canonical JSON of the returned " +
  "records — any client verifies it (vectors: scripts/registry-attestation-vectors.ts). " +
  "It is explicitly NOT a cryptographic signature: signer/signature are null (keyless interim posture, RA-4 open) — " +
  "trust = recompute, not identity. These are venue facts about Morpho mainnet (chainIdNumeric 1), NOT settlement " +
  "facts: Skia settles on testnets in Phase 1.";

export type MorphoCitationKind =
  | "issuer-disclosure"
  | "protocol-docs"
  | "chain-record"
  | "api-response";

export interface MorphoCollateralCitation {
  kind: MorphoCitationKind;
  uri: string;
  /** sha256 of the pinned artifact — null = pin queued (never silently absent). */
  sha256: string | null;
  /** unix-seconds string — the moment the artifact was retrieved. */
  retrievedAt: string;
  note: string | null;
}

export interface MorphoCollateralBacking {
  model: "lst" | "wrapped-native" | "stablecoin" | "other";
  underlyingSymbol: string | null;
  underlyingContractAddress: string | null;
  counterparty: string | null;
  note: string | null;
  asOf: string;
  source: string;
}

/** VOLATILE block — Morpho venue usage, SLO: degrades to null past 1h (RA-5). */
export interface MorphoCollateralUsage {
  /** Morpho markets on this chain where the asset is the COLLATERAL asset (pageInfo.countTotal). */
  collateralMarkets: number;
  /** Rows actually summed for the collateral-side USD figures. < collateralMarkets ⇒ page-limited partial sum. */
  collateralSummedMarkets: number;
  collateralPageLimited: boolean;
  /** Sum of state.collateralAssetsUsd across the summed markets, decimal string. */
  collateralAssetsUsd: string | null;
  supplyAssetsUsd: string | null;
  borrowAssetsUsd: string | null;
  /** Markets where the asset is the LOAN asset (pageInfo.countTotal). */
  loanAssetMarkets: number;
  /** Rows actually summed for the loan-side figure. < loanAssetMarkets ⇒ page-limited LOWER BOUND. */
  loanSummedMarkets: number;
  loanPageLimited: boolean;
  loanAssetsSupplyUsd: string | null;
  /** Morpho API collateral tags (e.g. ["eth","lst","simple-permit","yield"]). */
  tags: string[];
  asOf: string;
  source: string;
}

export interface MorphoCollateralRecord {
  symbol: string;
  name: string;
  /** REAL EIP-155 chain id the facts were verified on (1 = Ethereum mainnet).
   *  NOT an app-chain settlement key — settlement stays testnet in Phase 1. */
  chainIdNumeric: number;
  chainName: string;
  contractAddress: string;
  decimals: number;
  exposure: "USD" | "ETH" | "OTHER";
  capitalState: "IDLE" | "YIELD_ACCRUING" | "STAKED" | "WRAPPED";
  backing: MorphoCollateralBacking | null;
  usage: MorphoCollateralUsage | null; // null = degraded past SLO (honest emptiness)
  citations: MorphoCollateralCitation[];
  freshnessClass: "volatile" | "governance" | "code-pinned";
  listingStatus: "attested";
  lastUpdatedAt: string;
}

export interface MorphoStaleEntry {
  group: "usage" | "backing";
  symbol: string;
  ageSeconds: number;
  breach: boolean;
}

export interface MorphoCollateralAttestation {
  registryVersion: string;
  payloadHash: string;
  signedAt: string;
  /** null in keyless interim posture (RA-4 open). Trust = recompute, not identity. */
  signer: null;
  signature: null;
  validUntil: string;
}

export interface MorphoCollateralResponse {
  /** PH0-3: the attested definition, verbatim, on the wire. */
  attestedDefinition: string;
  attestation: MorphoCollateralAttestation;
  stale: boolean;
  staleDetail: MorphoStaleEntry[];
  /** PH0-2: freshness SLO state — read-computed, EXCLUDED from the
   *  payloadHash (same exclusion class as staleDetail/notes). */
  freshness: MorphoFreshnessBlock;
  note: string | null;
  records: MorphoCollateralRecord[];
}

/** Refresher state — scripts/registry-freshness/morpho-collateral-uptime.json,
 *  maintained by scripts/morpho-collateral-refresh.ts (PH0-2). Committed,
 *  not DB-tracked: config-as-code, same discipline as the registry itself. */
interface UptimeState {
  surface: string;
  refresher: string;
  checkCommand: string;
  slo: { volatileTtlSeconds: number; governanceTtlSeconds: number };
  lastSuccessAt: string | null;
  lastSuccessAtIso: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  sources: Record<string, { url: string; status: string; note?: string }>;
  note: string | null;
}

export interface MorphoFreshnessBlock {
  slo: { volatileTtlSeconds: number; governanceTtlSeconds: number; definitions: { volatile: string; governance: string } };
  perRecord: Array<{
    symbol: string;
    usageAgeSeconds: number | null;
    usageBreach: boolean;
    backingAgeSeconds: number | null;
    backingBreach: boolean;
  }>;
  uptime: {
    refresher: string;
    checkCommand: string;
    lastSuccessAt: string | null;
    lastSuccessAtIso: string | null;
    lastErrorAt: string | null;
    lastError: string | null;
    consecutiveFailures: number;
    sources: Record<string, { url: string; status: string; note?: string }>;
  };
  note: string | null;
}

export interface MorphoCollateralQuery {
  symbol?: string | null;
  chainIdNumeric?: number | null;
  nowSeconds?: number;
}

interface SnapshotShape {
  snapshotVersion: string;
  generatedAt: string;
  generatedAtUnix: string;
  verificationBatch: {
    rpc: string;
    blockPinned: number;
    chainRecordSha256: string;
    morphoApi: string;
    artifactDir: string;
    artifactPins: Record<string, string>;
    note: string;
    retrievedAt: string;
  };
  records: MorphoCollateralRecord[];
}

const SNAPSHOT = snapshot as unknown as SnapshotShape;
const UPTIME = uptimeState as unknown as UptimeState;

export function morphoCollateralStats(): { records: number; batchGeneratedAt: string; blockPinned: number } {
  return {
    records: SNAPSHOT.records.length,
    batchGeneratedAt: SNAPSHOT.generatedAt,
    blockPinned: SNAPSHOT.verificationBatch.blockPinned,
  };
}

function degrade<T>(
  group: MorphoStaleEntry["group"],
  value: T | null,
  asOfSeconds: number | null,
  now: number,
  staleDetail: MorphoStaleEntry[],
  symbol: string,
  ttl: number,
): T | null {
  if (asOfSeconds === null || Number.isNaN(asOfSeconds)) return value;
  const age = now - asOfSeconds;
  if (age > ttl) {
    staleDetail.push({ group, symbol, ageSeconds: age, breach: true });
    return null;
  }
  return value;
}

export function buildMorphoCollateralResponse(query: MorphoCollateralQuery = {}): MorphoCollateralResponse {
  const now = query.nowSeconds ?? Math.floor(Date.now() / 1000);
  const staleDetail: MorphoStaleEntry[] = [];

  const records: MorphoCollateralRecord[] = SNAPSHOT.records
    .filter((r) => (query.symbol ? r.symbol.toUpperCase() === query.symbol.toUpperCase() : true))
    .filter((r) => (query.chainIdNumeric ? r.chainIdNumeric === query.chainIdNumeric : true))
    .map((r) => {
      const out: MorphoCollateralRecord = { ...r, citations: [...r.citations] };
      if (out.usage) {
        out.usage = degrade<MorphoCollateralUsage>(
          "usage",
          out.usage,
          Number(out.usage.asOf),
          now,
          staleDetail,
          out.symbol,
          VOLATILE_TTL_SECONDS,
        );
      }
      if (out.backing) {
        out.backing = degrade<MorphoCollateralBacking>(
          "backing",
          out.backing,
          Number(out.backing.asOf),
          now,
          staleDetail,
          out.symbol,
          GOVERNANCE_TTL_SECONDS,
        );
      }
      return out;
    });

  // RA-1 shape: the hash covers the RETURNED payload (post-filter, post-
  // degradation). Envelope, stale metadata, freshness state and notes are
  // excluded.
  const payload = { records };
  const payloadHash = jcsPayloadHash(payload as unknown as Json);

  const freshness: MorphoFreshnessBlock = {
    slo: {
      volatileTtlSeconds: VOLATILE_TTL_SECONDS,
      governanceTtlSeconds: GOVERNANCE_TTL_SECONDS,
      definitions: {
        volatile: "venue usage (markets, USD sums, tags) — re-verified within 1h by the refresher; degrade-to-null past SLO",
        governance: "backing facts (issuer/protocol/chain-record) — re-verified within 30d; degrade-to-null past SLO",
      },
    },
    perRecord: SNAPSHOT.records
      .filter((r) => (query.symbol ? r.symbol.toUpperCase() === query.symbol.toUpperCase() : true))
      .filter((r) => (query.chainIdNumeric ? r.chainIdNumeric === query.chainIdNumeric : true))
      .map((r) => {
        const usageAge = r.usage?.asOf ? now - Number(r.usage.asOf) : null;
        const backingAge = r.backing?.asOf ? now - Number(r.backing.asOf) : null;
        return {
          symbol: r.symbol,
          usageAgeSeconds: Number.isFinite(usageAge as number) ? usageAge : null,
          usageBreach: usageAge !== null && usageAge > VOLATILE_TTL_SECONDS,
          backingAgeSeconds: Number.isFinite(backingAge as number) ? backingAge : null,
          backingBreach: backingAge !== null && backingAge > GOVERNANCE_TTL_SECONDS,
        };
      }),
    uptime: {
      refresher: UPTIME.refresher,
      checkCommand: UPTIME.checkCommand,
      lastSuccessAt: UPTIME.lastSuccessAt,
      lastSuccessAtIso: UPTIME.lastSuccessAtIso,
      lastErrorAt: UPTIME.lastErrorAt,
      lastError: UPTIME.lastError,
      consecutiveFailures: UPTIME.consecutiveFailures,
      sources: UPTIME.sources,
    },
    note: UPTIME.note,
  };

  return {
    attestedDefinition: ATTESTED_DEFINITION,
    attestation: {
      registryVersion: MORPHO_COLLATERAL_VERSION,
      payloadHash,
      signedAt: String(now),
      signer: null,
      signature: null,
      validUntil: String(now + ATTESTATION_TTL_SECONDS),
    },
    stale: staleDetail.length > 0,
    staleDetail,
    freshness,
    note:
      "Keyless interim posture: signer/signature null until RA-4 lands — trust = recompute the payloadHash (RFC 8785 JCS), not identity. Volatile venue usage degrades to null past its 1h SLO. Records verified against Ethereum mainnet (chainIdNumeric 1); Skia settlement remains testnet in Phase 1 — these are venue facts, not settlement facts.",
    records,
  };
}
