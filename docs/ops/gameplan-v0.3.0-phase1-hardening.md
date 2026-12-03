# v0.3.0 Gameplan — Phase 1 Hardening → Mainnet Gate

> Status: LIVING DOC — created 2026-11-13 (Task 35), supersedes nothing, feeds release-notes-v0.3.0.
> Owner: z.ai (glm) · Operators: user · Inputs: qwen (Spark thesis → docs/phase2/spark-integration-thesis.md),
> deepseek (handoff v2 → docs/ops/handoff-zai-v2-testnet-hardening.md), kimi, operator directives.
> North star: **a hardened Phase 1 on mainnet.** Phase 2 (yield) appears in this document ONLY as
> posture, read-only probes, and schema reservations — never as execution code on the gate path.

---

## 0. State snapshot (2026-11-13, ~12:00 ET — probed, not assumed)

| Domain | State |
|---|---|
| Phase | 1 — testnet due diligence. Mainnet target = hardened Phase 1 (operator Dec 2 production target) |
| Keys | Canonical Pentad live again (wipe #5 re-injected Task 35, 5/5 pin matches; dev server hot-reloaded env). Swap history: docs/ops/key-substitution-log.md |
| Paymaster deposits (EP deposit 0.05 + stake 0.002 target/chain) | Task 34 end-state: mantle FULL, xlayer FULL, eth staked+partial (0.0095), robinhood staked+partial (0.0045), arb/base/ink gated on drips. Reconciliation probe re-run owed after Sat/Sun drips |
| PM-signer gas (0xE865…6737) | Operator top-up CONFIRMED on-chain (Task 35 probe): eth 0.05 · base 0.005 · robinhood 0.01 · ink 0.005. DRY: arbitrum, mantle, xlayer |
| Verification gates | Etherscan V2 key (skia-verify) STORED in `.env` → arb/base/eth UNLOCKED (smoke-tested live on 2 chainIds). OKX key pending → xlayer gated. ink/robinhood: hosted Blockscout verification disabled (hosting policy — runbook documents Sourcify fallback / accept-unverified) |
| Registry | 7/7 registryTxHashesCaptured=true (Task 34). Registry-write-at-deploy = v0.3.0 fix (WS-B) |
| MCP | schema v0.1.1 live (10 tools / 2 resources / 1 prompt). v0.3.0 = additive-only (WS-E) |
| SDK | qwen delivery imminent → WS-A intake is the next major workstream |

### Live gas inventory (Task 35 probe: tool-results/gas-inventory.json, native token, ETH units)

| Chain | DEPLOYER | RELAYER | TREASURY | SPONSOR | PM-SIGNER |
|---|---|---|---|---|---|
| ethereum-sepolia | 0.0130 | 0.0080 | 0 | 0.0005 | **0.05** |
| base-sepolia | 0.0007 | 0.0001 | 0 | 0.00015 | **0.005** |
| arbitrum-sepolia (ACTIVE) | 0.0009 | 0.0025 | 0 | 0.003 | **0 — dry** |
| robinhood-testnet | 0.0019 | 0.0110 | 0 | 0.0005 | **0.01** |
| mantle-sepolia | 9.4671 | 0 | 0 | 0.0467 | **0 — dry** |
| ink-sepolia | 0.0015 | 0.0002 | 0 | 0 (dry) | **0.005** |
| xlayer-testnet | 0.0979 | 0.1000 | 0 | 0.1500 | **0 — dry** |

Read: SPONSOR dry/thin on ink/base/eth/robinhood (drips needed), DEPLOYER thin on arb/base/ink/robinhood
and abundant on mantle (faucet-surplus lane) + xlayer. TREASURY holds nothing by design (fee recipient).
The PM-signer dry gap (arb/mantle/xlayer) is the only NEW operator input this probe surfaced.

---

## 1. Phase discipline — what "hardened Phase 1" means

Phase 1 = settlement only: stablecoin transfers, x402 payments, cross-chain routing.
The 3-protocol stablecoin matrix is **loaded but dark** — probed for health, never executed.

Gates (ALL pass before mainnet — deepseek §C/§E adopted as the official gate list):

| # | Gate | Owner | State |
|---|---|---|---|
| G1 | Recovery test: deliberate `.env` wipe → reconstruct → 5 addresses match | z.ai | PASSED 2× as live drills (Tasks 34, 35) — formalize as one scripted drill |
| G2 | Paymaster policy adversarial test: sponsored tx violating limits → signer/policy rejects | z.ai | PENDING (WS-F) |
| G3 | Verification pass on Ethereum/Arbitrum/Base explorers | user (key stored; runbook commands ready unchanged) | UNLOCKED — Sat/Sun |
| G4 | RPC failover drill: primary poisoned → fallback serves probes | z.ai | PENDING (WS-B) |
| G5 | Tier-3 gate test: no opt-in → `TIER3_REQUIRES_OPTIN` | z.ai | PENDING (WS-C) |
| G6 | Seed rotation drill: new seeds offline → derive → smoke → retire old | user + z.ai | Sat/Sun |
| G7 | Gas inventory sweep: 5 roles × 7 chains, logged | z.ai | BASELINE DONE (Task 35) — re-run after drips |

**Yield posture:** integrate, don't build (Dossier). Spark is the primary Phase-2 target; Morpho/Aave
stay in the matrix as alternates. On the mainnet gate path there is ZERO yield execution code.
The only Phase-2 items allowed before mainnet are read-only probes + schema reservations (WS-E) —
they cost nothing and de-risk Phase 2.

---

## 2. Workstreams

### WS-A — SDK hardening (z.ai — **DELIVERED 2026-11-13, Task 36**)

`packages/skia-sdk` (`@skia-money/sdk` v0.1.0) is BUILT and SMOKE-VERIFIED (14/14 PASS,
tool-results/sdk-smoke.ts; drift ledger: docs/ops/sdk-hardening-drift.md). Shipped: wire-accurate
types (app-chain string ids), local encodePacked commitment hash with client-generated nonce
(server-parity proven), real x402 flow (402 → decode X-Payment-Request → settle → identical
resubmit; PaymentExecutor seam for mainnet), exponential backoff + full jitter honoring Retry-After,
client-side idempotency store (server does NOT dedupe commits), single-fire reveal (no transport
retries), 1:1 error taxonomy, MCP client (JSON-RPC 2.0, protocol 2025-06-18), dist/.d.ts build.
Remaining from the intake (post-delivery hardening, on operator request): tier-3 opt-in gate +
stablecoin-matrix config land with WS-C in the routing engine; Python mirror deferred;
recovery-test extension for the SDK's own config path.

Intake checklist (retained for the next SDK drop):
1. **Layering audit** — five layers, dependencies point downward only:
   `config` (matrix, chains, RPC registry) ← `providers` (RPC pool, health) ← `adapters` (settlement,
   paymaster; later: aave/morpho/spark read-stubs) ← `core` (quote, commit/reveal, idempotency) ←
   `surfaces` (SDK API, MCP tools, REST). Any SDK code that skips a layer gets restructured before accepted.
2. **Stablecoin matrix as single source of truth** (WS-C config) — engine reads at startup; no per-route hardcoding anywhere.
3. **RPC layer** (WS-B) — provider registry + 30s health checker + failover + probe-before-settle, env-driven.
4. **Tier-3 opt-in gate** — per-tuple explicit opt-in + human-reviewed probe result before first settlement;
   engine returns `TIER3_REQUIRES_OPTIN` otherwise. This is the mechanism that keeps thin markets out of the
   default path while preserving optionality.
5. **Error taxonomy + idempotency** — commit/reveal single-fire semantics preserved; every network/protocol
   failure maps to a typed error; no silent retries on reveal; AA revert decoding (existing aa-revert.ts) reused.
6. **Secrets hygiene** — SDK never ships or persists seed material; runtime reads env/vault; any key swap opens
   a key-substitution-log entry (window rule). No key material in logs or tool output.
7. **Determinism** — CREATE2 address parity across 7 chains asserted in the SDK's own tests.
8. **Testnet E2E replay** — quote → commit → reveal on all 7 chains against healthy endpoints; canonical
   relayer signature verified by receipt decode on each.

What qwen's SDK drop should include (asked here so the intake is fast): package layout + config contract,
where it expects RPC URLs / keys to be injected, its own test suite, and a changelog. Hardening is
offline-validatable, so the drop needs no sandbox secrets.

Acceptance: gates G2/G4/G5 pass against the SDK; no Phase-2 execution reachable in default config.

### WS-B — RPC redundancy (z.ai, startable now; POKT first-class per operator preference)

Current posture is single-provider everywhere (publicnode / sepolia.base.org / arbitrum rollup /
gelato-ink / mantle / OKX terigon / robinhood chain RPC) — the X Layer nonce-probe + bot-shielded
explorer episode is exactly why this workstream exists.

| Chain | Primary (today) | Fallback slot | POKT slot |
|---|---|---|---|
| ethereum-sepolia | publicnode | alternate public RPC | probe POKT/Grove coverage → fill |
| base-sepolia | sepolia.base.org | alternate public RPC | probe POKT/Grove coverage → fill |
| arbitrum-sepolia | sepolia-rollup.arbitrum.io | alternate public RPC | probe POKT/Grove coverage → fill |
| ink-sepolia | rpc-gel-sepolia.inkonchain.com | Blockscout-hosted RPC | probe |
| mantle-sepolia | rpc.sepolia.mantle.xyz | alternate public RPC | probe |
| xlayer-testnet | testrpc.xlayer.tech | alternate public RPC | unlikely — OKX-native; document |
| robinhood-testnet | rpc.testnet.chain.robinhood.com (pinned `.env`) | probe alternates | unlikely — chain-native |

Rules (deepseek §B adopted, refined by deepseek's POKT read + qwen's 3-tier model — Task 36):
- ≥2 providers per chain, ≥1 from a different provider class. Provider CLASS layering:
  **ecosystem chains** (xlayer, mantle, robinhood, ink — thin public coverage): primary = chain-native
  or POKT where covered, fallback = a second provider. **Blue-chip chains** (ethereum, arbitrum, base):
  primary = centralized provider (Alchemy/QuickNode) for latency, fallback = POKT or public RPC for
  censorship resistance. POKT is a first-class slot (operator preference + decentralized-reads narrative
  for the institutional/nation-state lane) wherever a coverage probe confirms it — never assumed.
- Health check every 30s: `eth_blockNumber` liveness + block-height staleness + E2E latency.
  Stale or erroring primary auto-demoted; the healthiest endpoint serves the routing engine AND probe predicates.
- Probe-before-settle: every tier-1/tier-2 route probed against the healthy endpoint within its
  `cache_ttl_sec` before settlement; failed probe → demote to next tier.
- **Registry write at deploy time** — the deploy script writes factory + child deploy tx hashes into the
  registry in the same flow (v0.3.0 fix; block-scan recovery like xlayer's is never necessary again).
- Config env-driven so providers swap with zero code change:
  `SKIA_RPC_<CHAIN>_PRIMARY` / `SKIA_RPC_<CHAIN>_FALLBACK` (+ optional `SKIA_RPC_POKT_API_KEY`).

### WS-C — Stablecoin matrix as config (z.ai with WS-A)

`config/stablecoin-matrix.json` — single source of truth, loaded at startup:
- assets: USDC, USDT, DAI, USDS, GHO, LUSD, USDG, USDe
- chains: ethereum, arbitrum, base, ink, mantle, xlayer, robinhood
- route tuple: `{asset, chain, protocol, role, tier, adapter, ref, flags[], conf}`
- flags: `SYN | RWA | THIN | VARIANT | ROUTE_ONLY | NATIVE | MIGRATING | BRIDGED | GOV_PENDING`
- Tier-3 (LUSD, GHO-on-Morpho, USDS-on-Aave on thin venues): explicit per-tuple opt-in +
  human-reviewed probe result before first settlement → else `TIER3_REQUIRES_OPTIN`.
- **USDG strategic priority (qwen, adopted Task 36):** USDG is the native stablecoin of Kraken's Ink
  ecosystem and explored for OKX's X Layer, with Paxos regulatory clarity — prioritize USDG routing
  TIER-1 on ink and xlayer in the matrix.
- Phase 1: matrix loaded but DARK — probed for health, not executed. Phase 2 rollout: tier-1 →
  tier-2 (probe-and-settle validation window) → tier-3 (opt-in only).

### WS-D — Verification & registry (user Sat/Sun; z.ai assists)

- Etherscan V2 (key in `.env` as `ETHERSCAN_API_KEY`, smoke-tested): arb 421614 / base 84532 / eth 11155111 —
  ready-to-run commands unchanged in docs/ops/forge-verify-runbook.md.
- xlayer (1952): needs OKX/OKLink key trio (`OK-ACCESS-KEY/SECRET/PASSPHRASE`) — pending; explorer is bot-shielded.
- ink (763373) / robinhood (46630): hosted Blockscout verification routes DISABLED (probed 2026-11-12) —
  either hosting is asked to enable, or Sourcify fallback, or accept-unverified and record it in the runbook.
- Registry tx-hash backfills: DONE 7/7 (Task 34, provenance fields present). Remaining surface = verification only.

### WS-E — MCP v0.3.0 schema (z.ai; ADDITIVE-ONLY principle)

Principle: v0.1.1 → v0.3.0 changes are additive only — no tool renames/removals, no breaking schema edits.
External MCP clients already integrate against v0.1.1; the modular-scalability promise the operator set
means every future schema bump must be safe for existing clients.

Reserve in v0.3.0 (read-only, safe on the Phase-1 path):
- `skia_yield_balance(chainId, walletAddress)` → sDai/sUSDS balance, currentAPY, borrowable, healthFactor —
  **read-only probe**, wired only where Spark deployments exist; returns `UNSUPPORTED_CHAIN` elsewhere.
- `skia_route_health(chainId?)` → per-route probe status + RPC provider health (the WS-B surface).

Deferred to the Phase-2 schema (NOT in v0.3.0): `skia_deposit_yield`, `skia_withdraw_yield`,
`skia_borrow`, `skia_repay`. These land only after probe-and-settle validation + risk design (§3).

### WS-F — Gate drills & tests (z.ai, pre-mainnet)

- G2 paymaster adversarial: attempt sponsored UserOps violating SkiaDefaultPolicy limits (per-tx cap,
  per-window cap, forbidden selectors/targets); expect rejection each time. Deliverable: probe script + pass log.
- G4 failover drill: poison one chain's primary RPC URL, confirm the health checker demotes it and the
  fallback serves quotes; restore; log.
- G1 scripted drill: one command — wipe `.env`, re-inject seeds, re-derive, assert 5/5 pins, canonical smoke.
- G6 seed rotation: operator generates new seeds offline → derive → smoke test → retire old seeds
  (rotation is already scheduled pre-mainnet; this is the rehearsal).
- G7 re-run after drips: confirm deposits + gas matrix converge to "4-full / 2-partial / 1-gated or better".

### WS-G — Identity / Email / Identitider (PLACED, NOT ACTIVATED — 2026-11-15)

- Named v0.3.0 workstream; full doc: docs/workstreams/identity-identitider-v0.3.0.md.
  Activation gated on operator green-light at the planning gate; the current
  bearer testnet auth keeps running (nothing activated).
- Phase 1 SIWE rides the server v1.7.0 cut — spec earmark VERIFIED
  (mvp-spec-v0.3.1.yaml x-auth-posture.deferred + securitySchemes.ethSigAuth;
  auth-posture §4/§5). Phase 2 email = hashed attestation, never plaintext at
  rest. Phase 3 identitider ladder (Anonymous → Attested → Verified) GATES
  rate limits / rebate eligibility / order caps — orthogonal to volume tiers,
  never adds rebate %.
- MCP-aware: identity tokens carried by MCP clients; reads never gate.
- Sequencing: docs/spec NOW (before further OpenAPI/SDK hardening edits — same
  files, write once); implementation AFTER the P0s (re-key,
  claim-before-execute). Seed handoff is orthogonal — unaffected.

### WS-H — P0 fix wave: SkiaAccount v4 + repin runbook (BUILT 2026-11-15 — Task 38)

Contract-level resolution of the two session-key P0s, reviewed across z.ai /
Claude / GLM and verified against live code before building (CLAIM-1):

**P0-3 (session-key blind spot) — BUILT, pending repin.** GLM's architecture
call ADOPTED after verification: enforcement must be ON-CHAIN
(SkiaAccount.validateUserOp), not a server-side filter — a server filter dies
with its process and can be bypassed when the ticket signer is compromised.
One additive cut, two bounds:
- **WHO**: per-key maker allowlist (`setSessionMakers`, owner-set). Boot
  posture = default-RELAYER (canonical relayer `0x7F1a…4437` injected by the
  factory; `setDefaultSessionMaker` retargets; 0 = deny-all) — least
  privilege, zero UX change, kills "fill ANY unknown maker's order" (spec
  R4-3) on day one. GLM's Correction 3 adopted.
- **HOW MUCH**: per-token rolling-24h outflow caps (`setSessionTokenCaps`,
  RAW units, oracle-free, fail-closed without a cap) — complements the
  native cap (allowlist = who, token cap = how much). GLM's Correction 2
  adopted, with one sharpening: caps are RAW-token-unit counts (the account
  stays price-oracle-free), not USD valuations.
- Enforcement = fixed-position calldata extraction of swap/swapAnySender
  inner calls (static tuples encode IN PLACE — proven 6/6 against real
  viem encodings, tool-results/verify-p0-3-extraction.mjs; compile-time
  selectors match the server records 0x5558ecb6/0xf39a95db).
- Server coordination SHIPPED with the code: issuance batches
  setSessionPolicy + setSessionMakers + setSessionTokenCaps + one-time
  approvals into ONE sponsored userOp; session-keys API gains
  `dailyTokenLimit` (default 250/token/24h); DB persists makers+tokenCaps;
  new error row SESSION_TOKEN_CAPS_REQUIRED 400.

**GLM correction filed (grain-of-salt applied):** GLM's "one factory repin,
two fixes" is imprecise — the nonce re-key (P0-1) is a **SwapERC20** artifact
change (nonce bitmap re-keyed to signer, restoring multi-fill safety + maker
cancel), while P0-3 is a **SkiaAccountFactory** artifact change. Two pins,
ONE coordinated wave:

| # | Wave item | Salt preimage | Gas owner | State |
|---|---|---|---|---|
| 1 | SkiaAccountFactory **v4** (+ SkiaAccount v4 bytecode) | `skia.accountfactory.v4` | deployer (eth 0.338 ✓, base 0.0707 ✓ / arb 0.0009 ✗ thin) | code+scripts ready; deploy on operator go |
| 2 | SwapERC20 **v2** (P0-1 nonce re-key) | `skia.swaperc20.v4.v2` (new) | deployer | design agreed (signer-keyed nonces, upstream parity); code cut rides the same wave |
| 3 | Registry rewrites (deployments/*.json) + spec x-testnet block refresh + accountFactory formula | — | z.ai | happens AT deploy time (write-once discipline) |
| 4 | v3-generation account migration | — | z.ai + user | re-provision under v4 factory + sweep old wallets (immutability means no in-place upgrade — by design) |

**FINDING-1 (affiliate vestigial) — FILETED, deferred to Phase 3** (operator
decision): `_settle` performs exactly three transfers (SwapERC20.sol:346–359);
the Affiliate struct is hashed + emitted but transfers NOTHING (upstream v4
pays it from the sender). Blocks merchant-direct settlement; the Invoices
prototype hit the same wall one layer up. Full analysis + options:
docs/divergences-from-airswap-v4.md. Restoration rides the wave discipline
(never a silent edit).

**FIX-13 (MCP schema drift) — FIXED 2026-11-15**: mcp-schema-v0.1.2.json:719
now cites SPONSOR_DEPOSIT_LOW + the probed 2026-11-15 deposit matrix;
runtime MCP server verified clean; drift ledger updated + same-day
reconciliation process rule adopted.

---

## 3. Spark / Phase 2 posture — z.ai read (full thesis: docs/phase2/spark-integration-thesis.md)

Adopted:
- "Integrate, don't build" — Spark (Sky ecosystem: SparkLend, Spark Savings/sDAI, sUSDS) is the primary
  Phase-2 yield target; Morpho/Aave remain matrix alternates; availability differs per chain.
- Read-only testnet probe NOW (cheap, de-risks Phase 2): read sDAI/sUSDS exchange rate + USDS liquidity
  depth wherever Spark has a deployment; record into the matrix as `ROUTE_ONLY` entries. Zero execution code.
- `skia_yield_balance` (read-only) as the only yield-shaped MCP tool in v0.3.0.

Flags (why Phase 1 stays the whole game until gates pass):
- Spark is NOT on all 7 Skia chains — savings coverage is Ethereum-centric. Cross-chain yield routing
  ("settle to where the yield lives") is Skia-native, and it runs on the Phase-1 rail.
  **Phase 1 hardening IS the yield prerequisite.**
- The Agent Treasury pattern (park in sDAI → borrow USDC → settle → repay, never exit the yield position)
  is the strongest narrative and the highest risk surface: it introduces a liquidation path into a
  settlement protocol. SDK-level guardrails (health-factor thresholds, auto-repay) must be designed in a
  risk doc before any Phase-3 code exists.
- sUSDS-as-settlement-token ("never unwrap your yield to settle") is the cheapest differentiator but it
  touches quote math (SSR exchange-rate oracle feeding `quote-math.ts`) — Phase 2, never the mainnet gate.
- Flash-loan settlement (Phase 3) stays research-only until Phase 2 is boring.

## 4. Mainnet pair — deferred (architecture supports both)

Ethereum + Base (x402-native lane) vs Ethereum + X Layer (Spark-first/USDG lane): the per-chain matrix
decides either without rework. Decision = OUTPUT of testnet due diligence, not an input. No pair-locked code.

## 5. Outstanding operator inputs

| # | Item | Owner | When |
|---|---|---|---|
| 1 | OKX/OKLink key trio (xlayer verify) | user | Sat/Sun |
| 2 | Sponsor/deployer drips (arb/base/ink) → then re-run fund-paymaster | user → z.ai | Sat/Sun |
| 3 | Deployer gas top-up | user | Nov 14 |
| 4 | PM-signer gas on arbitrum/mantle/xlayer (NEW — surfaced by Task 35 probe) | user | next drip |
| 5 | Seed rotation drill | user + z.ai | Sat/Sun |
| 6 | forge verify ETH/ARB/BASE (key stored; commands ready) | user | Sat/Sun |
| 7 | SDK drop (with config contract + tests) | qwen | imminent |

## 6. Artifact map (what Task 35 stored)

| Artifact | Where |
|---|---|
| Etherscan V2 key (skia-verify, smoke-tested) | `.env` as `ETHERSCAN_API_KEY` (gitignored; re-add from the Etherscan dashboard if a wipe eats it) |
| Master gameplan | `docs/ops/gameplan-v0.3.0-phase1-hardening.md` (this file) |
| Spark thesis (qwen) + z.ai annotations | `docs/phase2/spark-integration-thesis.md` |
| deepseek handoff v2 + adoption status | `docs/ops/handoff-zai-v2-testnet-hardening.md` |
| Wipe #5 recovery record | `docs/ops/key-substitution-log.md` (recovery history) |
| Gas inventory baseline (G7) | `tool-results/gas-inventory.json` (+ `tool-results/probe-gas-inventory.mjs`) |
| Worklog | `worklog.md` Task 35 |
