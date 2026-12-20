# The Morpho Collateral Registry — `attested` definition + refresh runbook

**Surface:** `GET /api/registry/morpho-collateral` (public, keyless interim posture)
**Module:** `src/lib/server/morpho-collateral.ts` + `src/lib/server/morpho-collateral-snapshot.json`
**Refresher:** `scripts/morpho-collateral-refresh.ts` · **SLO state:** `scripts/registry-freshness/morpho-collateral-uptime.json`
**Phase 0 credibility gate:** steps PH0-1 (real rows) + PH0-2 (refresher/SLO) + PH0-3 (this definition)

---

## 1. The definition

On this surface, a record's `listingStatus: "attested"` means **all three** of the
following — and the response carries this definition verbatim in
`attestedDefinition` so every reviewer sees the standard, not just the claim:

1. **SOURCE-CITED.** Every load-bearing field traces to a primary source:
   - **chain records** — block-pinned `eth_call` reads with raw ABI return data
     (`tool-results/.../chain-reads.json`); the contracts are READ, not quoted
     from memory. No assumed tickers: `symbol`/`decimals`/`name` are verified by
     reading the contracts themselves, on every refresh run.
   - **issuer/protocol docs** — mirrored in-repo and sha256-pinned (e.g. Lido's
     deployed-contracts page for the wstETH/stETH addresses).
   - **API responses** — pinned artifacts with the exact GraphQL query recorded
     in the citation note.
   Each citation carries `sha256` + `retrievedAt`. `sha256: null` means "pin
   queued" and is named as such in the note — it is never a silent absence
   (same discipline as `RHJ_CITATIONS` in the capital registry).

2. **FRESHNESS-ENFORCED.** Fields are grouped and clocked:
   | Group | Class | SLO | Past SLO |
   |---|---|---|---|
   | `usage` (venue markets, USD sums, tags) | `volatile` | ≤ 1h | degrades to `null` at read + `staleDetail` breach entry |
   | `backing` (issuer/protocol/chain-record facts) | `governance` | ≤ 30d | degrades to `null` at read + breach entry |
   | token facts (`symbol`/`name`/`decimals`/address) | `code-pinned` semantics | re-verified on EVERY refresher run (block-pinned, symbol-mismatch refuses the write) | — |
   Honest emptiness over stale data: a degraded field is `null`, never a stale
   number wearing a fresh timestamp.

3. **RECOMPUTABLE.** `attestation.payloadHash` = keccak256 over the RFC 8785
   (JCS) canonical JSON of the returned `records` (post-filter, post-degradation)
   — the exact machinery of the capital registry (RA-1; test vectors:
   `scripts/registry-attestation-vectors.ts`). Any client can verify the hash
   against the body it received. `ETag` = `payloadHash`.

### What `attested` is NOT

**A cryptographic signature.** `signer`/`signature` are `null` (keyless interim
posture — RA-4 open). Trust on this surface = **recompute, not identity**: a
reviewer verifies by re-running the JCS hash and by re-running the pinned reads,
not by trusting an operator key. Operator signing (EIP-191/EIP-712 over the
`payloadHash`) is future work; until it lands, the surface is auditable, not
attributable — and the wire says so in `attestation.signer: null` +
`attestedDefinition`.

### Scope honesty

These are **venue facts about Morpho mainnet** (`chainIdNumeric: 1`). They are
NOT settlement facts: Skia settles on testnets in Phase 1 (the capital registry
keeps that boundary; this module keys by real EIP-155 id precisely so the two
cannot blur). Facts-not-narrative applies inside the data: the USDC row
publishes its near-zero collateral usage ($19.2k / 34 markets) next to its
dominant loan-side role (782 markets / $107.2B paginated total —
concentration-dominated by two whale markets, disclosed in the record and
the pinned probe artifact) exactly as measured.

---

## 2. Refresh runbook

```bash
# 1. Full refresh (re-reads chain + Morpho API, regenerates snapshot + uptime):
bun scripts/morpho-collateral-refresh.ts
#    -> commit the diff: src/lib/server/morpho-collateral-snapshot.json,
#       scripts/registry-freshness/morpho-collateral-uptime.json,
#       tool-results/morpho-collateral-refresh/<batch>/. The commit IS the audit.

# 2. SLO gate (zero network — cron/CI):
bun scripts/morpho-collateral-refresh.ts --check
#    exit 0 = all volatile fields within SLO; exit 1 = breach (page the operator).

# 3. Verify a response byte-for-byte (what an external reviewer does):
#    GET /api/registry/morpho-collateral -> body
#    recompute: keccak256(JCS({ records: body.records })) === body.attestation.payloadHash
```

Environment: `MORPHO_GRAPHQL_URL` (default `https://blue-api.morpho.org/graphql`),
`ETHEREUM_RPC_URL` (default `https://ethereum-rpc.publicnode.com`).

Scheduler suggestion: full refresh every 30 min (well inside the 1h volatile
SLO, tolerant of CloudFront 403 retry loops); `--check` on a faster cadence as
the tripwire. The refresher records failures in the uptime JSON and never
writes a partial snapshot.

### Known deadline (OPS OBLIGATION)

`Query.markets` on `blue-api.morpho.org` is **deprecated** — `deprecatedAt
2026-11-19`, `removalAt 2027-01-31`. Migrate the refresher to the replacement
surface before that date. If the API dies before migration, the read path
degrades to `null` within the hour (by design) — the SLO machinery makes the
breakage visible instead of serving frozen numbers.

### Transport caveat (recorded, worked around)

CloudFront in front of `blue-api.morpho.org` intermittently 403s some networks.
Every API call in the refresher retries with backoff, and the pinned artifact
bytes are the evidence — the transport is not.

---

## 3. Artifact-pin manifest (PH0-1 verification batch, 2026-12-20T16:24:14Z)

Pinned block 26672742 (same block before/after every read); canonical read
subset sha256 `c5e3699ffbf8fce33abaff845d3fe973f70cb7bd80221bf382e50d4070881a35`.
Lido docs page: FULL-page sha256 `f862b2ae…13be7` (219,208 bytes, fetched
2026-12-20T16:24:14Z) with the two load-bearing lines mirrored in-repo
(`lido-contracts-excerpt.html`, sha256 `d865e449…c0e7f`).
Full manifest lives in the snapshot's `verificationBatch.artifactPins` and in
`tool-results/phase0-morpho-collateral-2026-12-20/SHA256SUMS`.

| Record | Key facts (measured, not assumed) | Primary citations |
|---|---|---|
| **wstETH** `0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0` | 71 collateral markets / $453,678,160.33; loan 12 / $72,968.31; tags [eth, lst, simple-permit, yield]; stEthPerToken 1252588742525945636 | chain record + Lido docs (full-page hash pinned, excerpt mirrored) + per-wsteth.json + loan-wsteth.json |
| **WETH** `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2` | 45 collateral markets / $18,506,262.19; loan 99 / $90,231,187.92; tags [eth] | chain record + per-weth.json + loan-weth.json |
| **USDC** `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` | 34 collateral markets / $19,213.96 (near-zero — published as measured); loan 782 markets, supply summed over the first page = $737.1M — VERIFIED LOWER BOUND (page-limited; a skip-probe hit a $101.97M market beyond page 1; the refresher paginates); tags [simple-permit, stablecoin] | chain record + per-usdc.json + loan-usdc.json (Circle issuer-page pin queued) |

### First production refresh (PH0-2, 2026-12-20T19:22:57Z)

Batch `tool-results/morpho-collateral-refresh/2026-12-20T19-22-57/` (block-pinned
26673656; pins in the snapshot's `verificationBatch.artifactPins`). All six
measurement sides COMPLETE — no page-limited flags. Headline delta vs the PH0-1
seed manifest above (retained as the historical seed record): USDC loan-side
tightened $737.1M → **$107,177,501,295.39 (~$107.2B)** (full 782-market paginated
sum, closing the flagged lower bound); wstETH collateral $456,343,252.04; WETH loan
$91,067,035.49. The WETH counterparty fact was corrected in the same batch:
WETH9 wraps/unwraps ETH 1:1 on deposit/withdraw with no fee (the seed's
"0.09% mint/burn spread" wording was wrong).

Outlier disclosure (whale probe, 2026-12-20T19:47–20:05Z): the tightened
USDC loan-side aggregate is concentration-dominated — two single markets
carry ~96% of it: `0x8eaf7b29f0…` measured $57,913,995,899.91 (page
skip=300) and `0x0f9563442d64ab3bd3bcb27058db0b0d4046a4c46f0acd811dacae
9551d2b129` measured $45,339,463,828.07 (page skip=700; collateral
`0x5C5b196aBE0d54485975D1Ec29617D42D9198326`, lltv 0.915, identity
captured on the NEW REST surface). Like-for-like re-pagination re-verified
every pinned page sum within ~0.1% (rechecked total $107,263,484,124.18 vs
pinned $107,177,501,295.39, +0.08% drift). Probe artifact:
`tool-results/usdc-loan-whale-probe-2026-12-20.json`, sha256
`f715f810d9da42e130e00a41b2fbddf7f7707dcc6149669cdde5efdd92cdc93f`.
The `0x8eaf7b29f0…` full id + NEW-surface state read are pending a
transport window (CloudFront 403 rate-limit, documented in the artifact);
the capture recipe is included there. Migration reconnaissance came free:
the replacement surface (GET /v0/blue/markets, cursor-paginated) answered
identity reads during the same window the GraphQL path was blocked — the
refresher's migration target is confirmed live.

---

## 4. What may be cited externally (Lido / Morpho reviewers)

- The live endpoint: `GET https://api.skia.money/api/registry/morpho-collateral`
  (attestation envelope + `attestedDefinition` + freshness SLO state on the wire).
- This document: the definition, the runbook, the artifact pins.
- The in-repo evidence: `tool-results/phase0-morpho-collateral-2026-12-20/`
  (chain reads, API artifacts, SHA256SUMS, mirrored Lido docs page).
- The mock-relabel gate that makes the distinction meaningful:
  `ListingStatus` gained `fixture`/`testnet`; server invariants make it
  structurally impossible for a mock or an empty thin row to carry
  `listingStatus: "attested"` (PH0-1).

Sequencing guard (Qwen): no external filing until this endpoint is live with
real rows, the refresher is running, and this definition is on the wire.
