# Key Substitution Log — Runtime Keys vs Canonical Topology

> Purpose: the canonical five-role topology (v0.2.0 "Pentad") asserts role
> provenance. When a runtime key is operated by a substitute, that substitution
> MUST be legible outside the worklog — to the contracts, to auditors, and to
> any future E2E that assumes canonical addresses. This file is the audit log.
> Rule: **a substitution window opens only with an entry here, and closes only
> with an entry here.**

## OPEN WINDOW #1 — RELAYER (2026-11-11 → open)

| Field | Value |
|---|---|
| Role | RELAYER (maker/order signer + inventory lane) |
| Canonical address | `0x7F1ae3b7129aDd1E7F18d86084ea3d10aD6a4437` |
| Substitute address | `0x36cF754A5b9A3A1C62b9d63F13Ca438B9EA4C3cC` (DB custodial vault wallet, "Demo Wallet") |
| Window opened | 2026-11-11 (Task 32, sandbox `.env` wipe #3) |
| Trigger | `SKIA_RELAYER_KEY` lost; canonical key derived from `SEED_A_ONEOFF` (env-injected one-off, not persisted; prior `/tmp` snapshot gone) |
| Restoration condition | Operator re-injects `SEED_A_ONEOFF`; swap-over must be a LOGGED EVENT here (window closed) + a settlement smoke test signed by the canonical key |

### Contract legibility (verified on-chain 2026-11-11)

- **Legible by construction.** Every order carries a fresh maker signature; the
  chain verifies it against `signerWallet` at settlement (`SwapERC20._settle` →
  ecrecover). The current lane is taker-executes (`msg.sender == sender.wallet`
  on `swap()`), which requires **no** `authorizeSender` entry — so the
  substitute leaves no authorization trace and needs none.
- **Standing authorization probe** (`tool-results/probe-relayer-legibility.mjs`):
  `authorizedSender[signer][executor]` for 4 key pairs × 7 chains —
  all `false` for the substitute (0x36cF…). Relic on record:
  `authorizedSender[0x7F1a…4437][0x7F1a…4437] = true` on **ethereum-sepolia
  only** — the Task-30 five-role test lane; harmless, revoke when the canonical
  relayer returns if we want a clean authorization surface.
- **What the substitution does NOT cover**: the canonical relayer's on-chain
  inventory (mock token balances accumulated under `0x7F1a…4437` during
  deployments) is NOT available to the substitute — the substitute self-faucets
  its own inventory. Fee lane (TREASURY constructor-wired `0x8463…558c`) is
  unaffected; the fee recipient does not depend on the relayer identity.

### Scope of the substitute

- Runtime env only (`SKIA_RELAYER_KEY` in `.env`). The seven
  `deployments/*.json` registries still name the canonical relayer — they are
  deployment facts, not runtime state, and stay untouched.
- SPONSOR lane currently falls back to the relayer identity (single-key
  posture, `clients.ts`), so the substitute is de-facto the gas-grant sponsor
  too. Note: the substitute's 0.01 ETH on arbitrum-sepolia is NOT sufficient
  for the paymaster capitalization run (target 0.05 deposit + 0.002 stake per
  chain) — that run stays blocked until the canonical SPONSOR key
  (`SEED_B_ONEOFF`) returns or external funding arrives.

## CLOSED WINDOWS

### CLOSED WINDOW #1 — RELAYER (opened 2026-11-11, closed 2026-11-12, Task 34)

| Field | Value |
|---|---|
| Closed | 2026-11-12 (operator delivered the canonical seeds; P0 re-injection executed) |
| Canonical key restored | `SKIA_RELAYER_KEY` derives `0x7F1ae3b7129aDd1E7F18d86084ea3d10aD6a4437` — VERIFIED offline by HD derivation (`m/44'/60'/0'/0/1` of SEED A) against the registry pin before wiring |
| Swap-over sequence | (1) canonical key wired to `.env` + dev server restarted on the canonical topology; (2) substitute vault wallet `0x36cF…C3cC` swept its gas to the canonical relayer (tx `0x4b7df0b7e1925d58aa5530648cea9b752158d08524fcd8b92ed8256de052820b`, 0.0095 ETH; substitute drained to 0.00048 dust); (3) sponsor lane re-provisioned on the active chain (relayer → sponsor 0.003 ETH, tx `0x48914c236f7c1db73239e21ead76273656817899a0949207eafc1a77d60c80fc`) |
| Canonical-key smoke test | PASS — full lifecycle (quote → commit → reveal) with quote maker `0x7F1a…4437`; settlement tx `0x4d3d172dc226181e86c5d50309f5053977e847cfea33513703bb878590a3e30d` (arbitrum-sepolia block 328695234); SwapERC20 Swap event's indexed `signerWallet` = `0x7f1ae3b7…4437` — the chain's ecrecover honored the canonical maker signature. Probe: `tool-results/canonical-smoke.mjs` |
| Residuals | Substitute wallet holds only dust (0.00048 ETH); its DB vault key remains as ordinary custodial inventory. The relic `authorizedSender[0x7F1a…4437][0x7F1a…4437] = true` on ethereum-sepolia (Task-30 lane) is again CANONICAL — no revoke needed. Sponsor gas policy right-sized for the restored lane: `SKIA_USER_GAS_GRANT_ETH=0.002` (was the 0.01 default; the substitute-era fallback had masked the sponsor's actual balance) |
| Window rule re-affirmed | Next wipe that loses canonical keys opens a NEW window here, with a fresh substitute entry + contract-legibility probe |

## Recovery history (why this file exists)

1. Wipe #1 — `.env` lost; recovered from `/tmp/my-project/.env` snapshot; all
   six keys re-verified by offline HD math (`tool-results/verify-env-rehydration.mjs`).
2. Wipe #2 — same recovery path.
3. Wipe #3 (2026-11-11) — `/tmp` snapshot gone; seeds unrecoverable from disk.
   Service restored via DB custodial vault rehydration; this window opened.
   Standing lesson: **seeds are env-injected one-offs and MUST be re-injected by
   the operator; the sandbox wipe is a scheduled event to be drilled, not an
   incident** (see worklog Task 33 for the zero-cost-recovery drill plan).
4. Wipe #5 (2026-11-13, found on Task 35 entry) — `.env` reduced to `DATABASE_URL`
   again between sessions. NO substitute ever operated, so no window opened: the
   runtime went dark, not substituted. Canonical keys re-injected the same session
   by re-running `tool-results/reinject-canonical-keys.mjs` with the operator-
   delivered seeds (5/5 pin matches; `ETHERSCAN_API_KEY` re-added; dev server
   hot-reloaded env). Zero-cost recovery is now the standing drill: seed
   re-injection to smoke-ready in under 10 minutes.
