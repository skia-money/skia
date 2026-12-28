# F4 wave — 2026-12-28 session record (fork-decision upgrade + funding verification)

Primary record: `docs/workstreams/spsec-morpho-r1-f4-wave.md` (the wave, its
triage, and its batteries) + the 2026-12-28 addendum inside it. This file is
the session record of the 2026-12-28 execution pass.

## What happened on 2026-12-28

1. **Relayer funding verified on-chain** (operator reported "$1"): the relayer
   `0xaab81ec8d5d965C3bBBfA9971851512F09a87174` holds **1.144286 native USDC**
   (`0x078D782b760474a361dDA0AF3839290b0EF57AD6` — name/symbol/decimals read
   from the contract and matched against the SP-07 pin) of the **130** target,
   plus **0.0005 ETH** gas. Step 4 broadcast HOLD stands — shortfall 128.86
   USDC. Re-check: `python3 scripts/check_relayer_funding.py` (new ops probe).
2. **Fork decision** (operator): fork the audited core, adapt minimally;
   audited library primitives are a base we adapt and own. Consequence: the
   wave's hand-rolled `_callBool` was upgraded to the vendored audited
   `SafeTransferLib.trySafeTransferFrom` (same predicate, same leg strings —
   see the wave-record addendum for the full rationale).
3. **Upstream-surface completion**: `authorize(address)` 0xb6a5d7de and
   `revoke()` 0xb6549f75 (upstream v4.3's actual pair) joined the session-lane
   authority-row denylist; battery row D5 pins the refusal.
4. **Claim correction**: "AirSwap v4 domain-compatible" → "AirSwap-inspired
   original" everywhere (contract header, deployment doc, both spec yamls,
   divergence ledger). Historical release notes left as dated records. The two spec-yaml
   one-liners land via the follow-up docs pass (content-API size limits);
   the contract-header, deployment-doc, and divergence-ledger corrections
   are on this branch.
5. **Battery floor**: 54/54 across 7 suites (forge 1.11.0, solc 0.8.28).

## Reconciliation note (branch hygiene)

The branch carried a complete 2026-12-25 implementation (`_callBool` F4 +
6-selector E3 extension + batteries + wave record). The 2026-12-28 pass was
applied ON TOP of that tip (`850600c`) — nothing was clobbered; the upgrade
is recorded in the wave-record addendum, and the only superseded artifact is
the `_callBool` wrapper itself (removed; `SafeTransferLib` vendored in its
place per the fork decision).

## Cascade status (Leg C)

- Steps 1–2 of the wave-record checklist DONE (forge build + 54/54 battery
  floor).
- Step 3 (`bun scripts/predict-create2.ts` → refreshed
  `deployments/unichain-mainnet.predicted.json`) runs post-merge against the
  merged artifacts.
- Steps 4–7 (1301 redeploy generation proof, SP-01 re-run, SP-07 re-pin,
  preflight, release notes) are the documented post-merge path — the 1301
  redeploy needs the operator's funded deployer key, which never enters this
  sandbox.

## CORRECTION 2026-12-29 — the "130 target" was a chain-ID misreading (funding verdict withdrawn)

Gemini's independent review caught it; the operator confirmed: the funding
report was "1.144286 USDC on chain 130" — transcribed in item 1 above as
"1.144286 of the 130 target". 130 is the CHAIN ID of Unichain mainnet. No
130-USDC funding target ever existed, so the "shortfall 128.86 USDC → Step 4
broadcast HOLD" verdict is WITHDRAWN — it measured a target that was never
real.

Corrected state (live re-probe 2026-12-29 via `mainnet.unichain.org`,
chainId 0x82; token identity re-verified: name=USDC symbol=USDC decimals=6):

- Relayer `0xaab8…7174` holds **1.144286 native Circle USDC**
  (`0x078D782b…57AD6`) plus **0.0005 ETH** gas — hundreds of settlements of
  gas headroom at ~0.0015 gwei.
- The **micro-sized Step 4 desk-run smoke test (0.25–1.00 USDC fills) is
  UNBLOCKED at current balances — no top-up required** (a worst-case 1.00
  USDC fill leaves ~0.14 USDC of inventory; gas is ample).
- Any larger-fill inventory remains a SEPARATE operator-side sizing
  decision — it gates fill SIZE, not the smoke test.
- `scripts/check_relayer_funding.py` is re-gated accordingly: the synthetic
  130-USDC shortfall verdict is replaced by the micro smoke-test sufficiency
  check (USDC ≥ the worst-case 1.00 fill; ETH ≥ 0.0001 gas floor).

The on-chain facts in item 1 (token address, decimals verification, 0.0005
ETH) stand unchanged; only the "130 target / HOLD" interpretation is
corrected. The wave record carries the matching addendum, the broadcast
runbook's preconditions carry the same note, and the two spec-yaml one-liners
referenced in item 4 landed 2026-12-28 via PR #44.
