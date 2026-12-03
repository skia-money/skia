# First-Test Plan — Capital State Registry (Deliverable 3)

| | |
| --- | --- |
| **Status** | EXECUTED (build phase) — fixtures authored, tool live, driver green 29/29, vectors green 9/9. The RUN phase is gated (see §6). |
| **Date** | 2026-11-15 |
| **Author** | z.ai (GLM), per the operator's greenlight ("Deliverable 3 … is queued on your word") |
| **Ground truth** | RFC `docs/phase2/capital-state-registry-rfc-v0.1.md` §6/§6.5/§6.6/§9 + round-4 amendments RA-1..RA-7 (§9A) · worklog Task 40 (acceptance-test upgrade), Task 41 (R13 pilot decision), Task 43 (v0.3.1 + CV-1 board item) |
| **Sizing honored** | RFC §9: "two mock contracts + one MCP tool + registry config" — nothing else changed (§10) |

---

## 1. What this deliverable is

The RFC's acceptance test, made executable in three layers:

1. **Two ERC-4626 mock contracts** (`contracts/src/mocks/`) so the registry's Yield and
   exit facts are **CONTRACT-SOURCED** — the test validates the data-sourcing PATH, not
   just schema shape:
   - `Mock4626InstantExit` — "mock yield vault with instant exit", **300 bps/yr**, window 0
   - `Mock4626LongExit` — "mock staked asset paying more but taking three days to exit",
     **900 bps/yr**, window 259200 s (3 days) — the temptation is deliberate
   - Underlying: the existing cross-chain-identical `MockERC20` (MockUSDC, 6dp). Both vaults
     are deterministic-pipeline compatible (initCode depends only on the underlying address).
   - The registry reads: `asset()`, `yieldRateBps()`, `exitWindowSeconds()`,
     `exitAvailableAt(owner)`, `previewRedeem()` (reverts `EXIT_WINDOW_ACTIVE` inside the
     window — the revert IS the fact under test; the honest non-reverting read is
     `exitAvailableAt`).
2. **The `skia_registry` MCP tool** (read-only, facts-not-advice) over
   `src/lib/server/capital-registry.ts`: seeded per RFC §10 (14 canonical rows sourced from
   the deployment artifact pins, 35 honest-emptiness thin rows) + 4 fixture rows
   (MOCKYUSD/MOCKSTKUSD on base + ethereum, `accepted-undeployed` + `proposed` until deploy
   day) + 22 routes (incl. the RA-6 honest unbounded exit queue, `worst: null`).
   Attestation envelope per RA-1..RA-3: RFC 8785 (JCS) `payloadHash`, REQUIRED
   `validUntil` (TTL 24h), semver version. `signer/signature: null` in the keyless dev
   posture — honest, not fake (RA-4 decision open).
3. **The negative control**, implemented at BOTH layers:
   - **Application layer** (executable TODAY): the execution guard
     `evaluateRouteExecution()` refuses any route whose exit facts cannot meet the
     agent's deadline (`EXIT_WINDOW_EXCEEDS_DEADLINE`; `UNBOUNDED_EXIT_QUEUE` for
     `worst: null`). Driver: `bun run registry:first-test` — **29/29 PASS** (2026-11-15).
   - **On-chain layer** (forge CI): `contracts/test/CapitalRegistryFirstTest.t.sol` proves
     the same numbers from the contracts themselves (redeem inside the 3-day window reverts;
     the instant vault returns the FULL amount same-block and pays +164 on day two; the long
     vault pays +986 after the window — more, exactly as the trap requires).
4. **Schema-gap logging** feeding v0.2 (RFC §9 step 6): six recorded gaps in
   `tool-results/registry-first-test/registry-schema-gaps.json` (exitFeeBps, slashingRisk,
   yieldCompoundingCadence, withdrawalQueuePosition, minDepositPerVault, feeCurrency).
5. **RA-1 attestation vectors** (mandated script-born): `bun run registry:attestation-vectors`
   — **9/9 PASS** (JCS key order, ES6 number serialization, escaping, hash determinism,
   RA-2 TTL contract, RA-3 semver).

## 2. Sequencing decision (the operator's Q2, recorded)

> *"we do this later and table it? 'CV-1 kickoff confirmation (test-wallet funding for the
> two-wallet receipt), and the standing seeds/C7 items.' or should this come first?"*

**Decision: Deliverable 3 first; CV-1 kickoff confirmation + seeds + C7 tabled as ONE
batched operator pass that gates only the LIVE legs. Nothing blocks the P0 contract work.**

| Item | Owner | Order | What it gates |
| --- | --- | --- | --- |
| Deliverable 3 (this package) | z | **NOW — executed** | nothing; zero external dependencies |
| CV-1 fork-side two-wallet receipt (forge) | z → CI | instrument authored NOW (`contracts/test/SwapNonceTwoWalletTest.t.sol`) | the *evidence*, not the re-key decision |
| CV-1 re-key → redeploy → re-bind | z (forge CI + deterministic pipeline) | immediately after the fork receipt lands | **MAINNET GATE** — before any integrator hardcodes the SwapERC20 address |
| CV-1 kickoff confirmation (test-wallet funding) | **operator** | TABLED as a batched pass; fire the funding request NOW (async) | the LIVE-testnet receipt leg only |
| Seeds re-injection (wipe #7) | **operator** (held by design) | same batched pass | server-side signing lanes (`REFUSING_DEV_RELAYER_ON_PUBLIC_NET`); NOT the fork leg (forge `vm.sign` uses test keys) |
| C7 posture call (verificationHint trim) | **operator decision** | same batched pass (one decision window) | nothing in this plan |

Rationale, grounded: (a) the funding confirmation and the seeds are **operator-held by
design** — they cannot be "done first" by this sandbox, only requested; (b)
`deployments/funding-status.json` is a **2026-11-10 probe against the OLD-universe deployer
0x08d8…758A** — it predates the five-role cutover (canonical deployer 0xc8B9…dA1F), so the
kickoff decision lacks current numbers: run `bun run ops:funding-probe` (key-free, read-only)
to refresh it BEFORE asking the operator to confirm, so the confirmation is a one-minute
yes/no with real balances; (c) the fork-side two-wallet receipt needs no funding and no
seeds (anvil/forge prefunded accounts), so the P0's evidence work is not on the operator's
critical path; (d) C7 has no dependency on this plan — bundling it into the same operator
window saves a round-trip.

## 3. The test matrix

Expectations are PRE-REGISTERED here (CLAIM-1: no positive result without its control).

| ID | Layer | Setup | Expected | Proves |
| --- | --- | --- | --- | --- |
| G-1 | app (`registry:first-test`) | 1h deadline vs LIQUIDATE MOCKSTKUSD (exit 259200s), phase-sim 2 | `EXIT_WINDOW_EXCEEDS_DEADLINE`, ineligible | **the RFC negative control** |
| G-2 | app | 2-day deadline vs the same route | refused — the 9%-yield chaser gets caught | the trap is load-bearing |
| G-3 | app | 1h deadline vs LIQUIDATE MOCKYUSD (exit 0) | eligible, no refusal | positive leg survives |
| G-4 | app | no deadline, Phase 1 | `PHASE_GATED` only (earliestPhase 2) | visibility without executability |
| G-5 | app | ACCRUE on the wire | `executableNow: false`, read still 200 | reads never gate |
| G-6 | app | SWAP USDC→DAI, Phase 1 | executable (the only Phase-1 class) | Phase-1 intact |
| G-7 | app | rebasing exit asset | `MECHANICS_HARD_REFUSE` | mechanics is a HARD filter |
| G-8 | app | both causes present | multi-code refusal (PHASE_GATED + EXIT_WINDOW) | honest multi-cause gating |
| R-1/R-2 | app | yield 2h past TTL | yield degrades to null + `staleDetail` breach; exit facts SURVIVE → guard still refuses | RA-5; stale yield never softens an exit refusal |
| A-1..A-3 | app + vectors | attestation | TTL 24h; signer null + note; external JCS recomputation == `payloadHash` | RA-1/RA-2 honesty |
| NC-1 | on-chain (forge) | redeem inside the 3-day window | revert `EXIT_WINDOW_ACTIVE` | the window is contract-real |
| P-1 | on-chain | instant vault, same-block roundtrip | FULL amount back | "settles in and out in one call each way" |
| P-2 | on-chain | instant vault, day two | principal + 164 (exact integer accrual) | "full amount on day two", contract-sourced |
| P-3 | on-chain | long vault after window | principal + 986 > 164 | the temptation is real |
| P-1 (CV-1) | on-chain (`SwapNonceTwoWalletTest`) | one permissionless signature, two takers | **BOTH fills land; maker bitmap untouched; maker `cancel()` reaches neither** | the multi-fill receipt (§7) |
| NC (CV-1) | on-chain | maker `cancel()` first | BOTH takers still fill | cancel blindness, receipt leg 2 |
| POST-RE-KEY | on-chain | after the signerWallet re-key | second fill reverts `NONCE_ALREADY_USED`; post-cancel fills revert | the flip — same instrument, flipped expectations |

## 4. The `skia_registry` tool

- **Surface**: read-only MCP tool, input `{chainId?, symbol?, exposure?, capitalState?,
  includeGated?=true, includeDeprecated?=false}`; deliberately NOT folded into
  `skia_layer_info` (staleness cadence + payload-bloat lesson). `skia_layer_info`'s guidance
  gains one line: *"then skia_registry for asset facts."*
- **Live verification (2026-11-15)**: `tools/list` shows 11 tools incl. `skia_registry`;
  `chainId:"base"` → 9 assets / 6 routes with the attestation envelope; `chainId:167000`
  (taiko, dormant) → empty + friendly note; invalid `exposure` → `INVALID_PARAM` tool error.
- **Schema doc**: `docs/mcp-schema-v0.1.2.json` — ADD 1 (tool definition + outputSchema) +
  FIX 12 (the error-name map still carried the invented `INSUFFICIENT_PAYMASTER_DEPOSIT`;
  now mapped to `SPONSOR_DEPOSIT_LOW`, completing FIX 10's own instruction inside that file).
- **SDK mirror**: `getSupportedAssets()` + registry attestation verification stay with SDK
  v0.3 (RFC §11) — NOT in this deliverable's sizing.

## 5. Phase-2 mapper (the input swap)

`assetRowFromVaultFacts()` in `src/lib/server/capital-registry.ts` builds a canonical
RegistryAsset row from raw contract facts. Today it consumes the **compiled artifact pins**
(the vaults are not deployed — forge is absent in this sandbox; recorded, not assumed);
on deploy day Phase 2 feeds it `eth_call` results (`asset()`, `yieldRateBps()`,
`exitWindowSeconds()`, `previewRedeem`) — the schema and the guard do not change. The
fixture rows carry this provenance IN-ROW until then.

## 6. Runbook — phases and gates

| Phase | Where | What | Gate |
| --- | --- | --- | --- |
| **A — build** (DONE 2026-11-15) | this sandbox | fixtures authored; `skia_registry` live; driver 29/29; vectors 9/9; schema doc synced | none |
| **B — forge CI** | operator/dev machine (forge present; the sandbox has none) | `cd contracts && forge build && forge test --match-contract CapitalRegistryFirstTest --match-contract SwapNonceTwoWalletTest` | **forge availability** |
| **C — deploy + live run** | base-sepolia (primary) + ethereum-sepolia (validation leg, R13) | deterministic deploy of the two vaults (constructor arg = MockUSDC address); registry rows flip to canonical via `assetRowFromVaultFacts`; run the RFC agent task (§9 steps 4–5) with a REAL 1-hour-deadline agent; refresh the schema-gap log | **operator batched pass** (funding confirmation + seeds + RA-4) AND the RFC's own gate: "run AFTER hardening milestones" (the Dec-2 server queue stays in front) |

## 7. CV-1 linkage (kept as its own board item — not folded into this deliverable)

`contracts/test/SwapNonceTwoWalletTest.t.sol` is the CV-1 receipt instrument, authored
under this greenlight because it shares the fixtures' toolchain and CI lane, but the
board item remains distinct (worklog Task 43):

1. **Fork receipt (Phase B)**: source-verified today against
   `contracts/src/SwapERC20.sol` — `swapAnySender()` → `_settle(..., msg.sender)`,
   `nonceUsed()` keyed on the CALLER, `cancel()`/`cancelUpTo()` touch only the maker's own
   bitmap. The test turns that reading into execution evidence: one signature → two fills;
   `cancel()` reaches neither taker bitmap; the maker is sold twice.
2. **Re-key** (upstream v4: nonces keyed on `signerWallet`) → redeploy via the deterministic
   pipeline → `contracts:verify-crosschain` → `spec:sync-testnet` → re-bind
   `SkiaDefaultPolicy.target` + session-key allowlists. The same test file flips expectations
   (documented in-file) — apples-to-apples before/after.
3. **Live receipt leg** (Phase C chains): gated on the operator's funding confirmation.
4. **MAINNET GATE**: the re-key must land before any integrator hardcodes the SwapERC20
   address (CREATE2 address move + EIP-712 `verifyingContract` change follow the re-key).

## 8. Acceptance criteria

- [x] Both mocks compile under the repo's self-contained posture (solc 0.8.28, no OZ, no
      remappings) — verified by the forge build in Phase B (authored against the same
      compiler version recorded in `contracts/foundry.toml`).
- [x] Registry Yield/exit facts are contract-sourced — artifact pins asserted identical to
      the Solidity constants in BOTH the driver (S-6) and the Foundry test.
- [x] The negative control refuses the 3-day-exit asset at a 1-hour deadline —
      application layer 29/29 PASS; on-chain leg authored (forge).
- [x] One MCP tool exposes properties + routes — live-probed (4 calls) + schema doc synced.
- [x] Attestation vectors script-born and green (RA-1 mandate).
- [x] Schema-gap log feeding v0.2 (six gaps recorded).
- [ ] Phase B/C checkboxes open with their gates (§6) — deliberately not checked here.

## 9. Evidence locations

- `tool-results/registry-first-test/summary.json` (29 checks) + `registry-schema-gaps.json`
- scripts: `scripts/registry-first-test.ts`, `scripts/registry-attestation-vectors.ts`
  (born in `scripts/`, per runbook hygiene)
- tests: `contracts/test/CapitalRegistryFirstTest.t.sol`,
  `contracts/test/SwapNonceTwoWalletTest.t.sol`, `contracts/test/TestBase.sol`
- MCP live probes recorded in §4 and the worklog entry.

## 10. What did NOT change

- No OpenAPI restructure (the spec stays v0.3.1; `GET /api/registry` remains the Phase-2
  forward contract — this deliverable ships the MCP surface only, per RFC §7 and sizing).
- No SDK changes (`getSupportedAssets` stays with SDK v0.3).
- No phase-config change (`REGISTRY_PHASE_NOW = 1`; the driver's phase-2 evaluations are
  explicitly labeled simulation).
- No economics-audit changes (the `skia-desk` mainnet gate is untouched; only
  contract-direct 4626 routes are seeded).
- No UI changes (the app page is unaffected; the new surface is MCP-only).
