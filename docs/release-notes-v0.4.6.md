# Release Notes — v0.4.6 (the capability-graph declaration cut)

**Date:** 2026-11-23 · **Train:** Pentad-round (patch — no new phase name) ·
**Wire:** ADDITIVE ONLY — registry schema v0.1.0 → **v0.2.0** (new OPTIONAL
assurance axes on assets and routes, new enum members `OTHER` (Exposure) and
`native-gas` (backing.model), 7 dormant capability assets + 8 dormant
capability routes). Zero renames, zero removals, zero shape edits on existing
fields. One NEW refusal code (`TIER_GATED`) on the execution-guard vocabulary.
Every existing row's stored content is byte-identical; `executableNow` is
unchanged for every legacy route.

Triggered by the operator relaying the **Kimi-synthesized Capital Registry
dossier** (2026-11-23) — the Copilot × Qwen4Max × Copilot-rebuttal debate,
with independently verified inputs (RHJ issuer disclosures; Tydro oracle
history). Core synthesis adopted wholesale: **declare the full capability
graph now as attested data; execution stays phase-gated. Declaring is not
executing.** The spec already owned the machinery (`executableNow:false`,
`PHASE_GATED`, `RouteExecutor` provenance, `listingStatus`/`DeploymentTier`);
this release populates it and adds the missing assurance axes. Full record:
`docs/ops/capability-graph-dossier-2026-11-23.md`.

---

## 1. Registry schema v0.2.0 — the capability-and-assurance graph

All additions are optional; **absent = not attested** (honest emptiness, same
as `backing: null` on a thin row).

Per-asset axes:

- **`legalClass`** (+ `legalClassSource` `verified|asserted` +
  `legalClassCitations`) — the precision axis dashboards lump together.
  `verified` REQUIRES a stored citation — **invariant-enforced** (R-CG3: a
  claim without its citation is not verified).
- **`jurisdictionRestrictions`** — issuer-disclosure offering restrictions
  ENCODED AS DATA, with the posture statement carried in the schema itself:
  **the registry ENCODES restrictions; it does NOT ENFORCE them** — this field
  is never a compliance promise; enforcement is a distribution-layer concern.
- **`oracleProvenance`** — LIVE field, re-attested on its OWN
  `verifyCadenceSeconds` (the Tydro rule, R-CG4). Provenance is a property of
  a MOMENT, not a protocol — Tydro migrated Chaos→Chainlink within 7 months of
  launch. Past cadence it **degrades to absent + a `staleDetail` breach** at
  read: dormant rows carry the same clock as live ones, so an attestation
  nobody re-verifies rots LOUDLY, not silently. `feedAddress` stays null until
  pinned by a real chain read at F1 — never fabricated.
- **`opinion`** — the namespaced advisory object (R-CG2, facts-not-advice made
  structural): dated (`asOf` REQUIRED, invariant-enforced), never an input to
  quote construction, never on quote/commit/reveal paths — quotes remain the
  only executable numbers (R5). Coarse labels only; no deep scoring until real
  usage data exists. Every note begins "DIRECTIONAL OPINION, NOT FACT".
- **`referenceAsset`** — REQUIRED when `exposure == "OTHER"` (invariant: no
  anonymous OTHER). `sameExposure` is computed OTHER-aware: TSLA ≠ AMZN
  exposure even though both are `OTHER`; ETH→xETH staking IS same-exposure
  (transformation).
- **`verificationRefs`** — pointers to the in-repo verification records (ops
  dossiers, runbooks, worklog tasks). The audit trail is first-class.

Per-route axes:

- **`venue` + `venueRelationship`** (`native|whitelabel|fork|aggregator`) —
  REQUIRED together when `executor == "external-venue"` (**invariant-enforced**,
  R-CG5). Tydro = whitelabel of Aave v3 — same engine, DIFFERENT trust chain;
  that distinction is the point of the field.
- **`capabilityState`** (`production|experimental|owner-only|session-bounded`)
  — the Copilot reconciliation, adopted: label the capability, never a bare
  risky-boolean.
- **`activationTier`** — the **F0–F4 ladder** (F0 declare / F1 rehearse / F2
  owner-only / F3 session-bounded / F4 production). FLAGS GATE ACTIVATION, NOT
  EXISTENCE. Absent = legacy lane governed by `ROUTE_CLASS_PHASE` alone.

Execution guard: `evaluateRouteExecution` gains **`TIER_GATED`** (priority
mechanics > phase > tier > time); `executableNow = phase-open AND (tier absent
or F4)`. A Phase-1 SWAP-class F0/F1 row refuses even though its class phase is
open — rehearsed is not a production surface.

## 2. Dormant capability rows minted (dossier R-2 — "declare now")

7 assets + 8 routes, all `listingStatus: "proposed"`, all covered by the
payloadHash attestation, all `executableNow:false`:

- **X Layer staking (F0)** — `xETH`, `xBETH` (backing `lst`, underlying ETH) +
  the `ETH` support row (backing `native-gas`, the registry's honest way to
  say "the gas asset"), with STAKE/UNSTAKE routes through venue
  `xlayer-native-staking` (relationship: native).
- **X Layer lending (F0)** — `aUSDC` via Aave v3 native (relationship: native),
  ACCRUE/LIQUIDATE routes.
- **Ink lending (F0)** — `aUSDC` via **Tydro** (relationship: **whitelabel**),
  with the first live `oracleProvenance`: chainlink primary, redstone
  redundancy, verified migration history cited (Chaos at Oct-2025 launch →
  Chainlink + RedStone May-2026 post-incident → Chainlink primary per Q2-2026
  review), 30-day re-attestation cadence.
- **Robinhood Stock Tokens** — `TSLA`, `AMZN`: the **FIRST verified
  legalClass rows** — `tokenized-debt-security`, `verified`, citations = RHJ
  Base Prospectus (issuer LEI 984500ADFHQZ9D6B9A29): fully collateralised,
  limited-recourse tracker certificates of Robinhood Assets (Jersey) Limited;
  holders bear issuer credit risk; RHJ is not JFSC-authorised. Reg S
  jurisdiction restrictions encoded as data (US/CA/GB/CH). Morpho collateral
  reach encoded. The rehearsed **TSLA↔AMZN desk lane** is minted at **F1**
  (receipted testnet rehearsal, program keys) — the standing runtime stays
  singular.

Honesty posture of every declared row: contract addresses null until pinned by
real chain reads at F1; yield `rateBps` null until measured; latency/exit
numbers are DECLARED ENVELOPES (policy, replaced by measured facts at F1);
`worst: null` keeps the deadline discipline refusing until pinned; control and
mechanics stay unattested where unverified (claiming "none" without looking
would be a lie).

## 3. Bug found by the new rows (honest ledger)

The symbol filter compared the uppercased QUERY against verbatim row symbols —
"case-insensitive" only by accident while every symbol was all-caps. `aUSDC`
(the registry's first mixed-case symbol) silently zeroed on symbol-filtered
reads. Fixed on both sides (assets + routes); keying stays exact
`(chainId, symbol)`. Found-by: the capability rows, on CG-7's first run.

## 4. Exposure honesty: `OTHER` + `referenceAsset`

A stock token is not USD/EUR/BTC/ETH exposure. Rather than lie by omission,
the Exposure enum gains `OTHER` (x-extensible per its own description), and
OTHER rows are their own class keyed by `referenceAsset`. This is the dossier's
whole thesis in miniature: the registry distinguishes what dashboards lump
together.

## 5. Tooling + evidence

- First-test driver extended **29 → 41 checks** (11 new `CG-*`
  capability-graph legs: double-gating, tier-vs-phase distinction,
  citation-backed verification, Reg S data, OTHER-awareness, oracle liveness +
  degradation, opinion dating, trust-chain invariants, honest emptiness,
  provenance refs) — **41/41 PASS**. Attestation vectors **9/9**.
- `spec:check-prose` extended **36 → 55 assertions** (all capability-graph
  prose pinned: encodes-not-enforces posture, opinion boundary, tier rule,
  OTHER rule) — **55/55 PASS**. `spec:check-drift` PASS. `lint:tld` PASS.
  eslint CLEAN.
- Tooling repointed to the active spec (v0.4.6): `lint:tld`, `spec:check-prose`,
  `spec:sync-error-codes`, `spec:sync-testnet`.

## 6. ETag churn + integration notes

Additive fields + new rows change `payloadHash` — every client's ETag changes
once at this rollout. The existing revalidation path (ETag = payloadHash,
`If-None-Match` → 304) handles it; consumers need one re-fetch, nothing more.
Strict-codegen clients: treat unknown enum members as opaque strings, never
fail the parse (R4-20 guidance, unchanged). MCP runtime manifest update is
queued (v0.1.4 regen: this extension + the 12-vs-11 tools drift + chain
aliases).

## 7. Queued (not built — "be careful not to over-engineer")

- **F1 adapters** (X Layer testnet staking/lending behind flags, rehearsal
  battery mirroring the settle battery) — waits for F1 target pins.
- **Flag-flip machinery + SIWE-gated control plane** (F2+ transitions) — the
  gates don't move; the preparation is now data-complete.
- **Citation sha256 pins** for the RHJ prospectus artifacts (retrieval + hash
  + in-repo storage).
- **RA-4 split-signer decision** — still overdue by its own rule; unchanged.
- **MCP v0.1.4 regen** — registry extension + tools drift + aliases.

Standing gates unchanged: risk doc before code (R10), session-key v2 scoped
delegation, CV-1/SV-5 extension to venue routes, per-venue economics audit,
SIWE-gated control plane for flag flips and row mutations.
