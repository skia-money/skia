/**
 * registry.ts — the Capital State Registry read client (schema v0.1.0).
 *
 * Standalone module (no SkiaClient dependency — same seam as dry-run.ts),
 * mirroring the LIVE GET /api/registry contract (R4-20):
 *   - public read (same posture as layer-info), no bearer;
 *   - ETag = attestation.payloadHash — pass a previous etag as `ifNoneMatch`
 *     and a 304 returns `{ notModified: true }` (zero body, zero parse);
 *   - app-chain LABEL keys only on the REST surface (R4-26: numeric EIP-155
 *     aliases are an MCP-layer convenience, never a REST contract);
 *   - dormant keys are VALID registry queries (dormancy is answered with an
 *     empty result + a note — reads never gate, never throw) so unlike the
 *     quote path the SDK does NOT refuse them here;
 *   - payloadHash is verifiable externally: keccak256 over RFC 8785 (JCS)
 *     canonical JSON of assets[]+routes[] minus read-computed fields (RA-1).
 *
 * FACTS, NOT ADVICE: the registry carries no recommendation surface — quotes
 * remain the only executable numbers. Gated routes appear with
 * executableNow:false; there is no error shape for a gated route on reads.
 */
import { InvalidParamError, SkiaNetworkError, parseApiError } from "./errors";
import { SKIA_CHAINS, type SkiaChainId } from "./types";

/* ----------------------------- wire types -------------------------------- */

export type RegistryExposure = "USD" | "EUR" | "BTC" | "ETH";
export type RegistryCapitalState = "IDLE" | "YIELD_ACCRUING" | "STAKED" | "WRAPPED";
export type RegistryDeploymentTier = "canonical" | "accepted-undeployed" | "external-live" | "external-proposed";
export type RegistryRouteClass = "SWAP" | "ACCRUE" | "LIQUIDATE" | "STAKE" | "UNSTAKE" | "WRAP" | "UNWRAP";
export type RegistryRouteExecutor = "contract-direct" | "skia-desk" | "external-venue";
export type RegistryPriceSource = "contract-rate" | "quoted" | "market";
export type RegistryCostModel = "gas-only" | "quoted-spread" | "market-discount";
export type RegistryFreshnessClass = "volatile" | "governance" | "code-pinned";
// PH0-1 (additive members — schema v0.3.0): "fixture" = Skia mock contract
// stands behind the row; "testnet" = accepted-symbol thin row (nothing
// on-chain). Mocks are NEVER "attested" (server invariant, PH0-1).
export type RegistryListingStatus = "proposed" | "attested" | "deprecated" | "fixture" | "testnet";

export interface RegistryBacking {
  model: "skia-mock" | "overcollateralized" | "erc4626" | "lst" | "wrapped-custodial" | "wrapped-optimistic" | "other";
  underlyingSymbol: string | null;
  counterparty: string | null;
  note: string | null;
  asOf?: string | null;
  source?: string | null;
}

export interface RegistryYield {
  source: string | null;
  accrual: "none" | "appreciating" | "rebasing";
  /** INTEGER bps — never a float (R5). */
  rateBps: number | null;
  /** Unix-seconds string. */
  asOf: string | null;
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

export interface RegistryReach {
  collateralVenues: string[];
  paymentRailNote: string | null;
  asOf?: string | null;
  source?: string | null;
}

export interface RegistryMechanics {
  decimals: number | null;
  rebasing: boolean;
  transferFeeBps: number;
  hooked: boolean;
  permitSupported: boolean;
}

export interface RegistryAsset {
  chainId: SkiaChainId;
  symbol: string;
  displayName: string;
  /** null = accepted-undeployed (identity-only row). */
  contractAddress: string | null;
  exposure: RegistryExposure;
  capitalState: RegistryCapitalState;
  backing: RegistryBacking | null;
  yield: RegistryYield | null;
  control: RegistryControl | null;
  reach: RegistryReach | null;
  mechanics: RegistryMechanics | null;
  deployment: RegistryDeploymentTier;
  listingStatus: RegistryListingStatus;
  deprecatedAt: string | null;
  /** Unix-seconds string. */
  lastUpdatedAt: string;
  freshnessClass: RegistryFreshnessClass;
}

export interface RegistryRouteLatency {
  typical: number;
  /** null = unbounded exit queue — honest shape (RA-6). */
  worst: number | null;
}

export interface RegistryRoute {
  routeId: string;
  chainId: SkiaChainId;
  fromSymbol: string;
  toSymbol: string;
  class: RegistryRouteClass;
  executor: RegistryRouteExecutor;
  priceSource: RegistryPriceSource;
  costModel: RegistryCostModel;
  latencySeconds: RegistryRouteLatency;
  reversible: boolean;
  /** Non-null whenever reversible = true (RA-6 invariant). */
  reverseRouteId: string | null;
  exitQueueDelaySeconds: number | null;
  minAmountBase: string | null;
  /** null = unbounded — allowed only for contract-direct (RA-6). */
  maxAmountBase: string | null;
  /** COMPUTED at read (RA-7). */
  sameExposure: boolean;
  /** COMPUTED at read (RA-7) — gated routes appear with false; reads never gate. */
  executableNow: boolean;
}

export interface RegistryAttestation {
  /** Semver (RA-3): additive = patch/minor; breaking = major. */
  registryVersion: string;
  payloadHash: string;
  /** Unix-seconds string. */
  signedAt: string;
  /** null in keyless dev posture (RA-4 decision open). */
  signer: string | null;
  signature: string | null;
  /** REQUIRED; TTL <= 24h (RA-2). Clients fail closed on expiry. */
  validUntil: string;
}

export interface RegistryStaleDetailEntry {
  group: "yield" | "backing" | "control" | "reach";
  symbol: string;
  ageSeconds: number;
  breach: boolean;
}

export interface RegistryResponse {
  attestation: RegistryAttestation;
  stale: boolean;
  staleDetail: RegistryStaleDetailEntry[];
  note: string | null;
  assets: RegistryAsset[];
  routes: RegistryRoute[];
}

/* ------------------------------ read client ------------------------------ */

export interface RegistryQueryInput {
  /** API base, e.g. https://api.skia.money (no trailing path). Required. */
  baseUrl: string;
  chainId?: SkiaChainId;
  symbol?: string;
  exposure?: RegistryExposure;
  capitalState?: RegistryCapitalState;
  /** Default true on the server — visibility without executability. */
  includeGated?: boolean;
  /** Default false — deprecated rows are marked, never removed. */
  includeDeprecated?: boolean;
  /** A previously seen ETag (payloadHash) — a 304 yields notModified. */
  ifNoneMatch?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export type RegistryReadResult =
  | { notModified: false; etag: string | null; registry: RegistryResponse }
  | { notModified: true; etag: string | null };

/**
 * GET /api/registry — the attested read path. Throws SkiaNetworkError /
 * parsed API errors (RATE_LIMITED 429, INVALID_PARAM 400) like every other
 * SDK surface; there is deliberately NO PHASE_GATED error to catch here.
 */
export async function getRegistry(input: RegistryQueryInput): Promise<RegistryReadResult> {
  const baseUrl = input.baseUrl.replace(/\/+$/, "");
  if (baseUrl.length === 0) throw new InvalidParamError("baseUrl is required.");
  if (input.chainId !== undefined && !(input.chainId in SKIA_CHAINS)) {
    throw new InvalidParamError(
      `chainId "${input.chainId}" is not an app-chain key (${Object.keys(SKIA_CHAINS).join(", ")}).`,
    );
  }

  const params = new URLSearchParams();
  if (input.chainId) params.set("chainId", input.chainId);
  if (input.symbol && input.symbol.trim().length > 0) params.set("symbol", input.symbol.trim());
  if (input.exposure) params.set("exposure", input.exposure);
  if (input.capitalState) params.set("capitalState", input.capitalState);
  if (input.includeGated !== undefined) params.set("includeGated", String(input.includeGated));
  if (input.includeDeprecated !== undefined) params.set("includeDeprecated", String(input.includeDeprecated));

  const path = `/api/registry${params.toString() ? `?${params.toString()}` : ""}`;
  const fetchImpl = input.fetchImpl ?? fetch;
  const headers: Record<string, string> = { accept: "application/json" };
  if (input.ifNoneMatch) headers["if-none-match"] = input.ifNoneMatch;

  let res: Response;
  try {
    res = await fetchImpl(`${baseUrl}${path}`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(input.timeoutMs ?? 15_000),
    });
  } catch (err) {
    throw new SkiaNetworkError(`GET ${path} failed: ${(err as Error).message}`, err);
  }

  const etag = res.headers.get("etag");
  if (res.status === 304) {
    return { notModified: true, etag: etag ?? input.ifNoneMatch ?? null };
  }

  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw parseApiError(res.status, body, res.headers);
  }

  const registry = (await res.json().catch(() => null)) as RegistryResponse | null;
  if (!registry || !registry.attestation || !Array.isArray(registry.assets) || !Array.isArray(registry.routes)) {
    throw new InvalidParamError("GET /api/registry returned a body that is not a RegistryResponse.");
  }
  return { notModified: false, etag, registry };
}

/** Attestation freshness check: true while validUntil (unix-seconds string) is in the future. */
export function registryAttestationValid(registry: RegistryResponse, nowMs: number = Date.now()): boolean {
  const validUntil = Number(registry.attestation.validUntil);
  return Number.isFinite(validUntil) && validUntil * 1000 > nowMs;
}
