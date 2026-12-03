# RFC: Skia Capital State Registry — Schema v0.1.0

| | |
| --- | --- |
| **Status** | RFC — awaiting operator review. NOT implemented. The Phase-1 hardening queue (G2–G6, weekend drips, 7-chain smoke runs) is unchanged and stays in front of everything below. |
| **Date** | 2026-11-14 |
| **Author** | z.ai (GLM), reconciling three source documents per the operator's order |
| **Sources** | qwen Part 2 — "The Capital State Machine" thesis (WHY) · Claude — "Capital States: A Settlement Thesis for Skia" (WHAT + RISKS) · Copilot — Skia Asset Registry v0.1 (DATA) |
| **Absorbs** | Copilot's Asset Registry v0.1 becomes this registry's seed data (Appendix B). qwen Part 1's implementation spec remains the gating-semantics source, with two amendments recorded in §3. |
| **Companion docs** | `docs/phase2/spark-integration-thesis.md` · `docs/ops/gameplan-v0.3.0-phase1-hardening.md` (WS-C) · `packages/skia-sdk/src/types.ts` |

---

## 1. Summary

Agents that hold balances need to move value between forms of capital, not only between tokens. This RFC defines the registry that makes that possible on Skia's wire: every asset is described by **six attested properties** (Claude's set), grouped by **exposure** (the load-bearing key qwen's thesis lacked), reached through **routes** that carry executor, price source, latency and reversibility, and gated by **phase semantics** that are honest on the wire from day one (`PHASE_GATED`, not silent refusal).

The registry is **facts, not advice**. It tells an agent what a thing is, who controls it, how it exits, and what it costs to know — never what to do. Quotes remain the only executable numbers.

Phase discipline is preserved: the only executable route class in Phase 1 is SWAP between idle fiat-class assets (today: MockUSDC ↔ MockDAI). Everything else is visible in the registry and refuses with `501 PHASE_GATED` if executed.

## 2. Design principles

1. **Facts, not advice.** The registry supplies properties and routes; the agent decides. There is no recommendation endpoint and there never will be one — this is the product-legal boundary from Claude's "Advice" risk, encoded in the surface shape.
2. **Registry is informational; quotes are executable.** Yield rates, latency and costs in the registry are selection-grade facts. Every executable number (exact amounts, spread, gas) comes from a signed quote or a contract-rate route simulation. A stale display rate can mislead a choice but can never misprice an execution.
3. **Honesty tiers.** The registry is the third instance of a taxonomy pattern we already shipped twice: chains got `live | dormant` (CONTRACT-5), tokens got the two-tier accepted/canonical split. Assets get `deployment` tiers with the same rule: **marked, not removed** (deprecated rows are never deleted).
4. **(chain, asset) keying.** An asset is canonical on one chain and absent on another. The registry row is keyed by `(chainId, symbol)` — never symbol alone. Cross-chain availability is a query over rows, not a stored field.
5. **Additive-only evolution.** Schema version `0.1.0`; consumers must ignore unknown fields; new enum members are additive; breaking changes bump the version. Same principle as the MCP/OpenAPI surfaces.
6. **Config-as-code.** The registry lives in versioned repo config (the WS-C "stablecoin matrix as config" pattern, generalized), attested at build/deploy. The DB stores only attestation history and drift telemetry.
7. **Registry ≠ settlement mode.** Whether a settlement ran on-chain or DB-simulated is a runtime fact of the reveal response (`onChain` / `settlementMode` / `txHash: null`), never a registry field. The registry says what an asset *is*; the reveal says what *happened*.

## 3. Reconciliation decisions

Every conflict between the three sources, resolved. These are the load-bearing calls — review here first.

| # | Source said | This RFC decides | Why |
| --- | --- | --- | --- |
| R1 | qwen: `AssetClass` enum (FIAT_STABLE / YIELD_STABLE / CRYPTO_MAJOR / LST_LRT / WRAPPED_MAJOR) stored on assets | **Retired as a stored field.** Classification is derived from `exposure × capitalState` (§6.3). Part-1 vocabulary survives as a display compat function. | The enum conflated two axes (what it tracks × how capital is deployed). USDC and ETH were both "IDLE"; the model could not answer "what does this track?" — the first treasury question. |
| R2 | qwen: `stateType` includes `COLLATERALIZED` with `collateralFactor` | **Removed from the asset schema.** Collateralization is a *position*, not an asset property — stETH in a wallet is STAKED; the same stETH in Aave is collateralized because of where it sits, and the factor is venue-scoped. Collateral arrives with the Phase-3 venue layer. | Asset-level registries cannot carry position-level facts without lying about one of them. |
| R3 | qwen: `censorshipResistance: 'HIGH'\|'MEDIUM'\|'LOW'` | **Replaced by Control facts** (freeze/pause authority, upgradeability, transfer restrictions — all answerable and citable). | An unanchored adjective no agent can act on. "Who can freeze it, and who are they" is a fact; "censorship resistance: MEDIUM" is an opinion. |
| R4 | qwen: `settlementLatency: number` "blocks to settle" on the asset | **Moved to routes** as `latencySeconds` (time-anchored, typical/worst). Blocks are chain-relative; latency is a property of a way of moving, not of a thing held. | Seven live chains with different block times make asset-level block counts meaningless. |
| R5 | qwen: `yieldAPR?: number` (float) | **`yield.rateBps: number`** — integer basis points, plus `asOf` (unix-seconds string) and staleness policy (§6.5). | House wire rule: no floats in money fields (the commitmentExpiry lesson). Sub-bps precision is display noise; executable rates come from quotes. |
| R6 | qwen: `crossChainAvailability: string[]` stored per asset | **Derived by query** over (chain, asset) rows. | Storing it creates a second copy that drifts from the rows themselves — the same mirror-duplication defect flagged on QuoteResponse top-level fields. |
| R7 | qwen Part 1: error code `501 PHASE_2_GATED` | **Amended to a single code `501 PHASE_GATED`** with `details: { routeClass, earliestPhase }`. | One code, phase in details — otherwise every future phase ships a new error code (wire churn). This is the only amendment to an already-shared spec; flagged for war-room visibility. |
| R8 | qwen Part 1: registry marks undeployed assets `testnetDeployed: false` | **Generalized into the `deployment` tier enum** (`canonical | accepted-undeployed | external-live | external-proposed`, §6.2). | Two boolean-ish ideas (deployed? accepted?) collapsed into one flag. Four tiers say both things and match the two-tier token vocabulary already in the SDK. |
| R9 | Claude: transformation = same exposure; trade = exposure change; "can be priced from a contract rate" | **Adopted, with one refinement:** exposure is the transformation/trade criterion; **price source is a route property** (`contract-rate | quoted | market`), not the criterion. USDC→USDT is same-exposure but market-priced (stable basis). | Same-exposure ≠ contract-priced; the two facts are orthogonal and route-level. |
| R10 | Claude: routes out of a staked asset (redeem / sell / desk) | **Adopted as the route model** with `executor` (`contract-direct | skia-desk | external-venue`). The executor is where risk lives: contract-direct carries no inventory; skia-desk carries the slow asset's price risk (mainnet gate blocker, §8). | "Skia is one route among several, and the map of all of them" — the correct infrastructure posture. |
| R11 | Copilot: Tier-1 per-chain asset pinning (USDG on Ink, USDe on X Layer, mETH/cmETH on Mantle, syrupUSDG on Robinhood, …) | **Seed data as `external-proposed` rows** (Appendix B). Visible, honest, non-executable until contracts exist on the testnet and facts are attested. | The pipeline must be discoverable before it is executable — but never as deployable fact. |
| R12 | qwen: `WRAP` (BTC→cbBTC) as a first-phase concern | **Deferred.** Wrap lanes are custodian-dependent (10–60 min latency, custodial risk); Skia can *list* them as routes with honest latency, but cannot execute them in one call. Phase assignment per route, decided per lane. | The registry can map routes Skia does not execute; that is Claude's route table working as intended. |
| R13 | Claude: first test on Arbitrum Sepolia | **DECIDED 2026-11-14 — Base Sepolia primary + Ethereum Sepolia validation** (operator, aligning with qwen's decision matrix; Arbitrum Sepolia secondary; remaining chains join after the abstraction is proven on base/ethereum/arbitrum — chain waves, distinct from this RFC's phase numbering). **Caveat kept from the weeds:** qwen's matrix premises (sUSDS/sDAI, Aave V3, Morpho, Spark on Base Sepolia testnet) are PROBED at test time before any `external-live` registry row pins to them — measured, not trusted (the Google-faucet PYUSD-reverted-while-UI-said-complete lesson). The v0.1 acceptance test itself uses Skia mocks, so third-party coverage is a Phase-2 integration fact to verify, not an acceptance-test dependency. | Decision recorded; probe step added. |

## 4. Prior art and positioning

Honest about what exists, sharp about what is new — so the war room attacks the real claim, not a strawman.

- **ERC-4626** (tokenized vaults): standardizes `asset()` / share mechanics. sUSDS- and syrupUSDG-class assets ARE 4626 adapters. We take 4626 as the *yield data source* (contract-sourced rates) and as the first Phase-2 executor lane (contract-direct deposit/withdraw). What 4626 does not do — and where this RFC is novel: settlement-relevant **Control** facts, **Mechanics** as a hard settlement filter, exit-queue/latency as **route** properties, and cross-asset routing with deterministic commit/reveal execution.
- **ERC-4337**: the agent-native account primitive Skia already runs (EntryPoint v0.7, paymaster lane). The registry describes capital; 4337 executes for it.
- **x402**: the demand wedge. Services agents pay today are priced in USDC; an agent holding a yield state must exit before it can pay. That payment-pressure fact is the registry's reason to exist.
- **Defensible one-liner for the thesis prose**: *"Skia formalizes the settlement-relevant property schema for capital states and the route abstraction between them, executed deterministically through commit/reveal."* — not "no other protocol has formalized the abstraction."

## 5. Identity and keying

- `chainId` — app-chain label (the 10-key `SkiaChainId` union). Rows exist only for **live** chains; dormant chains (taiko/bsc/polygon) have no rows by construction — no deployment, no assets, not Phase 1.
- `symbol` — uppercase, unique within a chain's slice. The symbol-collision problem (testnet "USDC" = MockUSDC, not Circle's) is resolved *by construction*: the row's `backing.model: "skia-mock"` + `contractAddress` say exactly what stands behind the symbol on that chain. No integrator can mistake a mock for Circle's testnet USDC without ignoring the row.
- `(chainId, symbol)` is the primary key. `(symbol, …)` queries fan out across chains by design.

## 6. The schema

TypeScript-first (house style — `types.ts` drives every surface). All timestamps are unix-seconds strings; all rates are integer bps; all amounts, where they ever appear, are decimal strings.

### 6.1 Enums

```typescript
/** What the asset tracks. Closed set; new members are additive. */
export type Exposure = "USD" | "EUR" | "BTC" | "ETH";

/** How capital is deployed. COLLATERALIZED deliberately absent (R2 — a position, Phase-3 layer). */
export type CapitalState = "IDLE" | "YIELD_ACCRUING" | "STAKED" | "WRAPPED";

/** Deployment honesty tier (R8 — generalizes Part-1's testnetDeployed and the token two-tier). */
export type DeploymentTier =
  | "canonical"            // deployed in the canonical testnet registry (MockUSDC / MockDAI today)
  | "accepted-undeployed"  // symbol passes quote validation; NO contract; simulated surface only
  | "external-live"        // third-party contract live on this chain, facts attested (Phase 2+)
  | "external-proposed";   // Tier-1 pipeline (Copilot seed); awaiting contracts + attestation

/** Route classes (qwen's transition typology, reconciled). Additive: Phase 3 adds COLLATERALIZE / DECOLLATERALIZE. */
export type RouteClass =
  | "SWAP" | "ACCRUE" | "LIQUIDATE"
  | "STAKE" | "UNSTAKE"
  | "WRAP" | "UNWRAP";

export type RouteExecutor = "contract-direct" | "skia-desk" | "external-venue";
export type PriceSource = "contract-rate" | "quoted" | "market";
export type CostModel = "gas-only" | "quoted-spread" | "market-discount";
```

### 6.2 Asset record — Claude's six properties, formalized

```typescript
export interface RegistryAsset {
  // ---- identity -----------------------------------------------------------
  chainId: SkiaChainId;            // app-chain label; live keys only
  symbol: string;                  // uppercase; unique per chainId
  displayName: string;
  contractAddress: string | null;  // null ⇔ accepted-undeployed / external-proposed

  // ---- 1. EXPOSURE — what it tracks --------------------------------------
  exposure: Exposure;
  capitalState: CapitalState;

  // ---- 2. BACKING — what stands behind it, who is the counterparty --------
  backing: {
    model: "skia-mock" | "overcollateralized" | "erc4626" | "lst"
         | "wrapped-custodial" | "wrapped-optimistic" | "other";
    underlyingSymbol: string | null; // ERC-4626 asset() / LST underlying / wrap target
    counterparty: string | null;     // citable: "Sky", "Coinbase Custody", "Skia mock — testnet only"
    note: string | null;
  } | null;                          // null ⇔ nothing stands behind the symbol (accepted-undeployed)
                                     // — the emptiness IS the fact (prevents sameness-by-schema)

  // ---- 3. YIELD — where the return comes from (selection-grade, never executable) ----
  yield: {
    source: string | null;           // "Sky Savings Rate", "validator rewards", …
    accrual: "none" | "appreciating" | "rebasing";
    rateBps: number | null;          // integer bps (520 = 5.20%) — never a float (R5)
    asOf: string | null;             // unix-seconds string
  } | null;

  // ---- 4. CONTROL — who can freeze, pause, restrict (R3) ------------------
  control: {
    freezeAuthority: "none" | "known-entity";
    freezeAuthorityDetail: string | null;   // citable: "Circle blacklist", "Sky pause"
    pauseAuthority: "none" | "known-entity";
    pauseAuthorityDetail: string | null;
    upgradeability: "immutable" | "upgradeable-proxy";
    upgradeAdminDetail: string | null;
    transferRestrictions: "none" | "allowlist" | "blocklist" | "jurisdictional";
  } | null;

  // ---- 5. REACH — where it is accepted (the per-chain row IS the reach record) ----
  reach: {
    collateralVenues: string[];      // informational Phase 2; executable Phase 3 (R2)
    paymentRailNote: string | null;  // e.g. "x402 services price in USDC on Base"
  } | null;

  // ---- 6. MECHANICS — what the settlement engine MUST know (a HARD FILTER) ----
  mechanics: {
    decimals: number | null;         // required when deployed
    rebasing: boolean;               // true ⇒ exact-amount commit/reveal MUST refuse-or-wrap
    transferFeeBps: number;          // > 0 ⇒ hard-refuse for exact-amount settlement
    hooked: boolean;                 // ERC-777-style transfer hooks break reentrancy assumptions
    permitSupported: boolean;
  } | null;

  // ---- lifecycle ----------------------------------------------------------
  deployment: DeploymentTier;
  listingStatus: "proposed" | "attested" | "deprecated";
  deprecatedAt: string | null;       // deprecated rows are NEVER deleted (dormancy precedent)
  lastUpdatedAt: string;             // unix-seconds string
  freshnessClass: FreshnessClass;
}

export type FreshnessClass = "volatile" | "governance" | "code-pinned";
```

**Mechanics is a machine, not metadata.** Our settlement stack asserts exact balance deltas (verify-deployment check 7) and settles exact signed amounts. A transfer-fee token breaks the delta math; a rebasing asset breaks exact-amount commit/reveal outright (the balance moves between quote and settle). The router consumes `mechanics` as a hard filter: refuse-or-wrap anything with `rebasing: true` or `transferFeeBps > 0`. This is the single strongest validation of Claude's six-property list from our actual engine.

### 6.3 Derived classification — Part-1 vocabulary compat (R1)

```typescript
/** Display compat with qwen Part 1's AssetClass. NEVER stored; always derived. */
export function deriveAssetClass(exposure: Exposure, state: CapitalState): string {
  if (state === "IDLE" && (exposure === "USD" || exposure === "EUR")) return "FIAT_STABLE";
  if (state === "YIELD_ACCRUING" && exposure === "USD") return "YIELD_STABLE";
  if (state === "STAKED") return "LST_LRT";
  if (state === "WRAPPED") return "WRAPPED_MAJOR";
  if (state === "IDLE") return "CRYPTO_MAJOR";
  return "OTHER";
}
```

### 6.4 Routes

```typescript
export interface RegistryRoute {
  routeId: string;
  chainId: SkiaChainId;
  fromSymbol: string;
  toSymbol: string;
  /** The transformation/trade boundary — EXPOSURE is the criterion (R9). */
  sameExposure: boolean;
  class: RouteClass;

  /** Where risk lives (R10):
   *  contract-direct — Skia calls the asset's own contract (ERC-4626 deposit/withdraw);
   *                    contract rate, no inventory, no market risk.
   *  skia-desk       — Skia quotes from its own float; instant exit from slow states;
   *                    carries the slow asset's price risk. MAINNET GATE: requires the
   *                    "transformation inventory" section of docs/economics-audit.md.
   *  external-venue  — third-party venue integration (Phase 3+). */
  executor: RouteExecutor;
  /** A route property, NOT the class criterion (R9). */
  priceSource: PriceSource;
  costModel: CostModel;

  /** Time-anchored, per-route — never "blocks" (R4). */
  latencySeconds: { typical: number; worst: number };
  reversible: boolean;
  reverseRouteId: string | null;
  /** The slow-asset truth behind STAKE/UNSTAKE (exit queues). */
  exitQueueDelaySeconds: number | null;

  /** Computed server-side from the live phase config — never stored stale. */
  executableNow: boolean;
}
```

### 6.5 Attestation envelope and freshness policy

The registry reuses the **layer-info signed-builder-message mechanism verbatim** — same signer, same verification path. No new trust root.

```typescript
export interface RegistryAttestation {
  registryVersion: "0.1.0";
  payloadHash: string;      // keccak256 over the canonical JSON of the payload
  signedAt: string;         // unix-seconds string
  signer: string;           // builder wallet (signedBuilderMessage infrastructure)
  signature: string;
  validUntil: string | null;
}

export interface RegistryResponse {
  attestation: RegistryAttestation;
  /** true when any volatile field exceeds its TTL at read time. */
  stale: boolean;
  assets: RegistryAsset[];
  routes: RegistryRoute[];
}
```

| Freshness class | Fields | Rule |
| --- | --- | --- |
| `volatile` | `yield.rateBps`, `yield.asOf` | TTL ≤ 1 hour; `stale: true` at read when exceeded; a stale yield is informational-only |
| `governance` | `backing`, `control`, `reach`, `listingStatus`, `deployment` | Change only via signed attestation update; `lastUpdatedAt` always shown |
| `code-pinned` | `mechanics`, `contractAddress` | Change only with a contract-upgrade attestation; pinned to the artifact (PROVENANCE / verify-artifact-pins discipline) |

**Drift telemetry** (falsifier F5, §9): the server logs field-update timestamps per class; updates-per-day-per-class is an ops metric. The schema's premise — "every property known before the agent commits" — is measured, not assumed.

### 6.6 Phase gating semantics

| Route class | Executor | Phase | Wire behavior today |
| --- | --- | --- | --- |
| `SWAP` (same exposure, idle↔idle) | contract-direct (SwapERC20) | 1 | **Executes** — MockUSDC ↔ MockDAI on the backed network; DB-simulated elsewhere (honesty per reveal response) |
| `ACCRUE` / `LIQUIDATE` | contract-direct (ERC-4626) | 2 | `501 PHASE_GATED` |
| `ACCRUE` / `LIQUIDATE` | skia-desk (instant exit) | 2-econ | `501 PHASE_GATED` until the economics-audit inventory section passes (§8) |
| `STAKE` / `UNSTAKE` | contract-direct (native-value mints — a different settlement shape: `msg.value`, not ERC-20 approve) | 3 | `501 PHASE_GATED` |
| `WRAP` / `UNWRAP` | per lane (custodian-dependent) | per lane | `501 PHASE_GATED` |
| `COLLATERALIZE` / `DECOLLATERALIZE` | external-venue | 4 | enum reserved; additive when the venue layer exists |

Error shape (R7 — the amendment to Part 1):

```json
{ "code": "PHASE_GATED", "message": "…", "retryable": false,
  "details": { "routeClass": "ACCRUE", "earliestPhase": 2 } }
```

**Registry reads never gate.** Reading facts about a gated route is always allowed — visibility without executability is the whole point of the honest registry (qwen Part 1's "visibility vs honesty" question, resolved in favor of visibility + explicit gating on execution). Gating applies only to execution paths (quote for a gated route class → `501`; the registry read → 200 with `executableNow: false`).

## 7. Wire surfaces

Additive-only; nothing existing changes shape.

| Surface | Change |
| --- | --- |
| **MCP** | New read-only tool `skia_registry` (input: chainId? / symbol? / exposure? / capitalState? / includeGated? / includeDeprecated?). Deliberately NOT folded into `skia_layer_info` — different staleness cadence, different consumer, and layer-info's payload must not bloat (the QuoteResponse mirror-duplication lesson). `skia_layer_info`'s guidance string gains one line: "then skia_registry for asset facts." |
| **SDK** | `getSupportedAssets(query)` mirroring the MCP tool + the schema types. Queries against dormant chains return an empty result with a note (reads are friendlier than throws — the dormant *quote* refusal in `assertQuoteInput` stays fail-fast; reads are not execution). |
| **REST (round-3 OpenAPI)** | `GET /api/registry` — read-only, same public posture as layer-info, attested envelope. `501 PHASE_GATED` reserved for execution endpoints. Full change list = the round-3 contract pass (deliverable 2, queued on the operator's word — the spec is not restructured twice). |
| **layer-info** | Unchanged. `supportedTokens` stays the accepted-symbol list; the registry carries facts, layer-info carries discovery. |

## 8. Listing governance and legal boundary

- **Listing authority:** the operator, single-curator, Phases 1–2. Proposals enter as `listingStatus: "proposed"` (Copilot's Tier-1 seed arrives exactly this way); promotion to `attested` is an operator act recorded in a PROVENANCE-style registry changelog. Listing is de facto approval — a listed-bad-asset incident is Skia's liability regardless of disclaimers — so the authority is named, not implied.
- **Deprecated, never deleted:** `listingStatus: "deprecated"` + `deprecatedAt` + reason; rows persist (the dormancy "marked, not removed" precedent, applied to assets).
- **Legal gate:** any `skia-desk` yield route (routing users into yield-bearing assets) requires counsel review before going live — Claude's risk, recorded as a hard gate. `contract-direct` 4626 routes may be legally lighter; counsel decides, the RFC only installs the gate.
- **Advice boundary, encoded:** facts-in, decisions-out. No recommendation endpoint; MCP tool names describe facts (`skia_registry`), never judgments (`skia_recommend` will never exist).

## 9. Falsifiability — what would disprove the registry

Claude's four, adopted unchanged, plus one of ours:

- **F1** Agents (or their configurators) choose by yield alone and ignore the other properties → the six-property schema is dead weight.
- **F2** Agents call each asset's own contract directly and place no value on one call → the route map is dead weight.
- **F3** The spread on instant exits does not cover the cost of holding the inventory → `skia-desk` routes are unviable (economics-audit gate).
- **F4** Existing wallets, aggregators or risk feeds already give agents the same properties well enough → the registry is redundant.
- **F5 (ours)** **Registry drift rate exceeds update cadence** — freeze powers and APYs change faster than the attestation pipeline refreshes → the premise "one call, every property known before commit" is false in practice. Measured via drift telemetry (§6.5), not assumed.

**Acceptance test** (Claude's first test, upgraded — run AFTER hardening milestones, not before):

1. On **Base Sepolia** (primary pilot, operator decision 2026-11-14; Ethereum Sepolia as the validation leg), three states in the registry format: MockUSDC, a mock yield vault with instant exit, and a mock staked asset paying more but taking three days to exit.
2. Both mocks are **ERC-4626** — the registry's Yield field is read from the contract (`asset()`, `previewRedeem`), not hand-configured, so the test validates the data-sourcing path, not just the schema shape.
3. Expose properties + routes through one MCP tool (`skia_registry`).
4. Task the agent: hold 1,000 USDC for a payment due in two days; earn what you can. **Pass:** picks the vault, settles in and out in one call each way, full amount on day two.
5. **Negative control** (ours): the same task with payment due in one hour — the agent must REFUSE the 3-day-exit asset. Proving agents avoid wrong states matters as much as proving they pick right ones.
6. **Record every property the agent asked for that the schema lacked** — schema-gap log, feeding v0.2.

Sizing: two mock contracts + one MCP tool + registry config; fits WS-C (the registry IS the stablecoin matrix generalized). Test scripts are born in `scripts/`, not `tool-results/` (runbook hygiene).

## 9A. Round-4 amendment (2026-11-15) — RA-1..RA-7

Round-4 review (QW-10/11/12) tightened the attestation and freshness contract.
Doc-only amendment — the OpenAPI mirror (spec v0.3.1, R4-18..R4-20) carries the
same deltas; no schema churn beyond what is stated here.

- **RA-1 — Canonicalization named.** `payloadHash` = keccak256 over the
  **RFC 8785 (JCS)** canonical JSON serialization (UTF-8) of the attested
  payload = `assets[]` + `routes[]` MINUS the read-computed fields
  (`executableNow`, `stale`, `staleDetail`, `note`, and the attestation
  envelope itself). Test vectors ship with the registry implementation,
  script-born (`scripts/registry-attestation-vectors.ts`) — measured, not
  described.
- **RA-2 — Eternal attestations die.** `validUntil` becomes REQUIRED,
  non-null, TTL ≤ 24h (the governance cadence). Clients fail closed on
  expired attestations.
- **RA-3 — `registryVersion` is semver** (`^\d+\.\d+\.\d+$`), not a
  `const` pin: additive members = patch/minor; breaking = major bump
  (additive-major policy). The spec mirror drops `const "0.1.0"` for the
  pattern.
- **RA-4 — Signing key decision sharpened (upgrades Open Question 5.4 of the
  round-3 list to a three-option decision):** reuse-builder-key vs
  split-signer vs rotate-runbook — one must LAND before Phase 2. The
  "no new trust root" claim stays true for reuse, but the blast-radius
  sentence is added: the builder key vouches for topology AND asset facts.
  Operator call, not a default.
- **RA-5 — Per-group freshness.** `backing`/`control`/`reach` gain optional
  `asOf` (+ source); FreshnessClass gains the SLO table (volatile ≤ 1h,
  governance ≤ 30d, code-pinned = upgrade-attestation-bound); SLO breach ⇒
  the group degrades to null + a `staleDetail` breach entry — honest
  emptiness over stale data. `RegistryResponse.stale` stays boolean
  (wire stability); `staleDetail: { group, ageSeconds, breach }[]` is the
  additive sibling.
- **RA-6 — Route capacity + honest shapes.** `RegistryRoute` gains
  `minAmountBase`/`maxAmountBase` (base-unit strings; **null = unbounded,
  allowed only for contract-direct**; skia-desk routes MUST bound — the
  unbounded free option dies here; ties to the economics-audit inventory).
  `latencySeconds.worst` becomes nullable (null = unbounded queue — the
  honest shape for exit queues). Invariant stated:
  `reversible: true ⇒ reverseRouteId ≠ null`.
- **RA-7 — Computed-vs-stored + ergonomics.** `sameExposure` is COMPUTED from
  re-attested exposures at read (never stored — same rule as
  `executableNow`); `RegistryResponse` gains `note: string | null` (the
  dormant-query promise, honored); ETag = `payloadHash` header declared;
  pagination deferred with a payload-bound note; every enum's "closed set;
  additive members" contradiction is replaced with `x-extensible: true` +
  strict-codegen guidance (treat unknown members as the enum's fallback —
  never fail the parse).

## 9B. Capability-graph amendment (2026-11-23) — schema v0.2.0, rules R-CG1..R-CG5

The operator relayed the Kimi-synthesized Capital Registry dossier (Copilot ×
Qwen4Max × Copilot-rebuttal debate; independently verified inputs: RHJ issuer
disclosures, Tydro oracle history). Core synthesis adopted: **declare the full
capability graph now as attested data; execution stays phase-gated — declaring
is not executing.** This amendment extends §6 additively (registry schema
v0.1.0 → v0.2.0, minor bump per RA-3). Implementation record:
`docs/ops/capability-graph-dossier-2026-11-23.md`; spec mirror: v0.4.6 round-11
block.

- **R-CG1 — Declare-now / execute-later.** Dormant rows are attested data with
  `executableNow:false` (phase gate and/or tier gate). Flags gate ACTIVATION,
  not EXISTENCE. `RegistryRoute` gains `activationTier` — the F0–F4 ladder
  (F0 declare / F1 rehearse / F2 owner-only / F3 session-bounded / F4
  production); absent = legacy lane governed by `ROUTE_CLASS_PHASE` alone.
  The execution guard gains `TIER_GATED` (priority mechanics > phase > tier >
  time): a Phase-1 SWAP-class F0/F1 row refuses even though its class phase
  is open — rehearsed is not a production surface.
- **R-CG2 — Facts-not-advice, made structural.** Advisory content lives ONLY
  in the `opinion` object (assets): dated (`asOf` REQUIRED, invariant-enforced),
  never an input to quote construction, never returned on quote/commit/reveal
  paths — quotes remain the only executable numbers (R5). Coarse labels only
  (`riskTier` nullable); no deep scoring until real usage data exists.
- **R-CG3 — `verified` means citation-backed.** Assets gain `legalClass`
  (native | stablecoin | tokenized-debt-security | tokenized-equity |
  lp-receipt | derivative-receipt), `legalClassSource` (verified | asserted),
  `legalClassCitations` (kind/uri/sha256/retrievedAt/note — hash-pinned where
  the document is pinned). Invariant: `legalClassSource: "verified"` without a
  stored citation throws. First verified rows: Robinhood Stock Tokens =
  tokenized-debt-security (RHJ Jersey tracker certificates; Reg S encoded as
  data).
- **R-CG4 — Liveness: dormant rows carry the same freshness clocks as live
  rows.** The dossier's gap: an attestation nobody executes against is an
  attestation nobody re-verifies — Tydro rots in a dormant row exactly as in a
  live one. `oracleProvenance` {provider, feedAddress, redundancy, asOf,
  verifyCadenceSeconds, source, citation} is LIVE and degrades on its OWN
  cadence to absent + a `staleDetail` breach (`group: "oracleProvenance"`).
  Dormant rows rot LOUDLY, not silently. `feedAddress` stays null until pinned
  by a real chain read at F1 — never fabricated.
- **R-CG5 — Trust-chain provenance.** `executor` stays mandatory on every
  route; routes gain `venue` + `venueRelationship` (native | whitelabel | fork
  | aggregator) — REQUIRED together when `executor == "external-venue"`
  (invariant-enforced). Tydro = whitelabel of Aave v3; Aave on X Layer =
  native. Same engine is not the same trust. Routes also gain
  `capabilityState` (production | experimental | owner-only | session-bounded
  — labels, never a risky-boolean) and `verificationRefs` (in-repo audit-trail
  pointers — the verification ledger is first-class).
- **Exposure gains `OTHER`** (x-extensible): a stock token is not
  USD/EUR/BTC/ETH exposure. OTHER rows are their own class keyed by
  `referenceAsset` (REQUIRED when OTHER, invariant: no anonymous OTHER);
  `sameExposure` is computed OTHER-aware (TSLA ≠ AMZN despite shared enum
  class; ETH→xETH staking IS same-exposure — transformation). `backing.model`
  gains `native-gas`.
- **Jurisdiction data + posture.** `jurisdictionRestrictions` {codes, source,
  asOf} encodes issuer-disclosure offering restrictions as data. Posture
  statement, carried in the schema itself: the registry ENCODES restrictions;
  it does NOT ENFORCE them — enforcement is a distribution-layer concern and
  the field is never a compliance promise.
- **Rejected (standing):** per-class URLs; protocol names in paths;
  `COLLATERALIZED` as a CapitalState member (R2 stands); unlabeled advisory
  booleans in executable payloads; hiding executor provenance.

## 10. Initial seed data (registry v0.1.0; superseded in count by the v0.2.0 capability rows — see §9B and the ops record)

**Canonical — 14 rows** (2 assets × 7 live chains): MockUSDC (USD / IDLE / skia-mock / 6dp / settleable), MockDAI (USD / IDLE / skia-mock / 18dp / settleable). Route: `SWAP` MockUSDC↔MockDAI, `contract-direct`, Phase 1, executable on the backed network.

**Accepted-undeployed — 35 thin rows** (5 symbols × 7 live chains): USDT, USDS, GHO, LUSD, PYUSD (USD / IDLE / `accepted-undeployed` / backing null / mechanics null). The sparseness IS the fact: symbol accepted wire-wise, nothing behind it, simulated surface only, `settleable: false` on-chain. This row shape is what prevents the sameness risk — a schema that makes an undeployed symbol look like a deployed asset is the failure mode.

**Proposed — Appendix B** (Copilot's Tier-1 seed, `external-proposed`, awaiting contracts + attestation).

## 11. Downstream impacts (pointers — not the change list)

- Round-3 OpenAPI contract pass: `GET /api/registry`, `PHASE_GATED` error shape, quote-path route-class gating (deliverable 2, queued).
- SDK v0.3: `getSupportedAssets`, schema types, registry attestation verification (deliverable 2/3).
- MCP schema v0.1.2 → additive `skia_registry` tool definition.
- `docs/economics-audit.md`: new "transformation inventory" section — the mainnet gate for `skia-desk` routes.
- `docs/phase2/spark-integration-thesis.md`: yield-routing lane aligns with ACCRUE/LIQUIDATE contract-direct routes.

## 12. Open questions for the operator / war room

1. ~~Pilot chain~~ **DECIDED 2026-11-14:** Base Sepolia primary + Ethereum Sepolia validation (operator, per qwen's decision matrix; Arbitrum Sepolia secondary; remaining chains join as later waves after the abstraction is proven on base/ethereum/arbitrum). Caveat: the matrix's third-party deployment premises on Base Sepolia get probed at test time before `external-live` rows pin (measured, not trusted).
2. **EUR exposure** — schema supports it; no Phase-2 pilot assets identified. Keep the enum member or defer?
3. **Wrap lanes** — which, if any, get routes in v0.2 (R12)? cbBTC-class lanes are custodian-dependent; listing-without-executing is honest but must be clearly labeled.
4. **Multi-curator governance** — single-operator curation is right for Phases 1–2; when does it need to scale?
5. **`PHASE_GATED` amendment** — confirm the single-code amendment to Part 1's `PHASE_2_GATED` (R7) with the war room before it ships in the round-3 spec.
6. **Registry signing key (RA-4, round-4)** — decide among reuse-builder-key / split-signer / rotate-runbook BEFORE Phase 2 (§9A); the "no new trust root" claim survives reuse but the blast radius now includes asset facts.

## 13. References

- qwen Part 2 — "The Capital State Machine: An Architectural Thesis for the Agentic Economy" (2026-11-14)
- Claude — "Capital States: A Settlement Thesis for Skia" (2026-11-14)
- Copilot — Skia Asset Registry v0.1 (Appendix B seed)
- qwen Part 1 — implementation spec (gating semantics source, amended per R7)
- `packages/skia-sdk/src/types.ts` — SKIA_CHAINS status model, two-tier token registry
- `src/lib/server/chain/network.ts` — single-active-network backing model
- layer-info `signedBuilderMessage` — the attestation mechanism reused verbatim
- `docs/economics-audit.md` — inventory gate target
- `docs/ops/gameplan-v0.3.0-phase1-hardening.md` — WS-C, phase discipline

---

*Appendix B (proposed Tier-1 rows) is intentionally data-placeholder: symbol, chain, target exposure/state, and `contractAddress: null` + note "mainnet asset; testnet representation TBD". It is filled at attestation time, never hand-typed into the schema.*
