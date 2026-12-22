# SP-08 E1–E4 — verification + regeneration runbook (`sp08/contract-semantics-v4`)

Recorded 2026-12-21. Implements the §6 state machine (Decided → Implemented
→ Verified → Deployed) from `docs/workstreams/contract-semantics-decisions.md`
for the contract work on `sp08/contract-semantics-v4`. This runbook is the
E4 gate: it sequences the forge batteries, the artifact regeneration, and
the manifest re-emission that move the branch from Implemented to Verified
and wire the new pins into the broadcast path.

## What landed (Implemented)

Sequential commits on `sp08/contract-semantics-v4` (base: main @ 435e6cc):

| Gate | Commit | What |
|---|---|---|
| E1 | `b67bdafb` | SwapERC20 maker-scoped nonces + maker-controlled cancellation (§1 Design A). E1 ran verify-first per protocol; the verification CONFIRMED the shipped taker-keyed bitmap diverges from Design A (§1 [E1 verification]) — a multi-fill drain on permissionless orders, and no maker-controlled cancellation. initCode moved. |
| E1 | `4bd81dc` | §5-A forge battery (`contracts/test/SwapERC20NonceSemantics.t.sol`) — rows 1–8 incl. the 6a/6b split and the row-2b global-consumption drain assertion. |
| E2 | `9a64196` | SkiaAccount policy generations (§2): per-group generation counters (the documented refinement of the doc's per-key counter), generation-tagged entries with lazy invalidation, cumulative spend counters, boot-posture epoch, and the authorization↔generation binding enforced at BOTH validation and the execution boundary (`STALE_SESSION_GENERATION`). |
| E2 | `c42e5ad` | SkiaAccountFactory authority-boundary natspec (§2 round-two addition 3: bounded factory authority, initialization-time only). |
| E2 | `88521a2c` | §5-B forge battery (`contracts/test/SkiaAccountPolicyGenerations.t.sol`) — rows 1–8 plus the revoke (1b) and fresh-binding (7b) precision rows. |
| E3 | `0bbcce4` | SkiaAccount unconditional approval refusal (§3): approve/increaseAllowance/setApprovalForAll refused on the session lane even under a deliberately permissive policy; settlement allowances are owner-side standing grants; the future-grade paired-table requirement recorded. |
| E3 | `143891b4` | §5-C forge battery (`contracts/test/SkiaAccountApprovalAuthority.t.sol`) — the unconditional refusal under a permissive policy, the owner authority boundary, and the settlement-lane regression row. |

## E4 — the verification + regeneration sequence

Every step below runs where forge exists (operator machine or CI). Nothing
here can run in the artifact-less review environment — that is WHY the
batteries are source-complete and the regeneration is sequenced.

### Step 1 — compile

```
cd contracts && forge build
```

solc 0.8.28, optimizer 200 runs, evm_version paris (foundry.toml — unchanged;
the E1–E3 sources compile under the pinned settings).

### Step 2 — run the §5 batteries (the Verified floor)

```
forge test --match-contract SwapERC20NonceSemanticsTest          # §5-A rows 1–8
forge test --match-contract SkiaAccountPolicyGenerationsTest     # §5-B rows 1–8 (+1b/7b)
forge test --match-contract SkiaAccountApprovalAuthorityTest     # §5-C rows 1/2/4 + regression
```

All three must pass with zero failures. A failure re-opens the
corresponding decision (§1/§2/§3) — never "merge with a known red".

### Step 3 — regenerate the SP-01 prediction manifest

```
bun scripts/predict-create2.ts
```

- Topology args are UNCHANGED (same keys, same EntryPoint pin) → salt
  preimages unchanged (`skia.factory.v1`, `skia.swaperc20.v4.v1`,
  `skia.accountfactory.v4`, `skia.paymasterpolicy.v1`, `skia.paymaster.v2`).
- E1–E3 changed initCode → every initCodeHash moves → every predicted
  address moves (SkiaAccountFactory AND SkiaAccount move together — the
  factory embeds SkiaAccount creationCode via `type(...).creationCode`).
- The regenerated `deployments/unichain-mainnet.predicted.json` REPLACES the
  committed manifest. Commit it with the battery evidence (step 2 output) in
  the same push. NEVER hand-edit the manifest.
- The `inputCommitment` line stays keyed to the (unchanged) topology argument
  set; the per-contract `initCodeHash`/`predictedAddress` fields are what move.

### Step 4 — the deploy preflight consumes the new set with ZERO script edits

The SP-07 pre-broadcast preflight (gate (c) pre-broadcast half,
`sp07/deploy-mock-filter` / PR #26) reads
`deployments/<network>.predicted.json` and asserts the complete OFFLINE plan
against it BEFORE the first irreversible transaction — manifest re-emitted in
step 3 → the preflight asserts the NEW set automatically (any mismatch = ZERO
deployment transactions). Gate (e) still requires accepted probe evidence
with a resolved venue identity. This is the §6 wiring: "E4 re-runs
predict-create2.ts, re-emits the manifest, and the deploy script's
pre-broadcast preflight asserts the NEW set."

### Step 5 — registry wording currency (before the cutover commit)

The deploy script's emitted registry strings still describe the round-one
session semantics. Before the chain-130 broadcast, update in
`scripts/deploy-contracts.ts` (the emitted `erc4337.note`):

- "target+selector allowlists" → the E2/E3 semantics: independent
  target×selector allowlists with NO approval authority (E3 unconditional
  refusal), per-key maker allowlist + per-token 24h caps, and the E2 policy
  generations (replace/revoke/retarget bump generations; counters cumulative
  across rotations; authorizations bound to the generation tuple at both
  boundaries).
- The paymaster policy's "ERC20 approvals granted TO SwapERC20" line stays
  accurate (the POLICY lane is unaffected — E3 scopes the ACCOUNT session
  lane only).
- Mirror the same updates in `scripts/predict-create2.ts` notes if the
  emitted manifest carries them. Keep the §4 audit-disclosure sentence
  verbatim.

### Step 6 — reviewer attention items (recorded, never silent)

1. **E2 execution-boundary binding residual**: two IDENTICAL-content session
   ops inside ONE handleOps bundle — the first execution consumes the
   binding and the second executes unchecked. Closed for every single-op
   bundle and all distinct-content bundles; the validation boundary is
   airtight in all cases. Documented in-code (`_checkOpGeneration`) — accept
   as a known residual or harden in a follow-up; decide during review.
2. **E2 per-group counters** are a documented refinement of the doc's single
   per-key counter: one counter per ROW GROUP (policy/makers/budgets), so a
   sequential owner configuration flow (policy → makers → caps) does not
   have each write invalidate the previous group's rows at read time. The
   AUTHORIZATION BINDING covers the whole tuple (+ the boot-posture epoch),
   so the doc's observable invariants (§5-B 1–8) hold exactly. Noted in the
   decisions doc §2 alongside this runbook.
3. **§5-A rows 5/8 are effect-based [E1 precision]**: cancellation is
   enforced by MAP KEYING (fills consult only the maker's space) — a
   non-maker's cancel writes their own space and cannot void any maker's
   orders; there is no maker registry a revert could check against. The
   decisions doc rows are updated to the effect-based requirement.
4. **Native cap posture (pre-existing, unchanged)**: a session op with
   value > 0 and EMPTY inner data is refused (the plain-transfer branch
   requires value 0); the 24h native cap is reachable via calldata-bearing
   value ops. Surfaced for review; NOT changed in E1–E3 (outside decision
   scope).

### Step 7 — what E1–E4 do NOT block

- Gate (a) (topology vs the actual offline keys) — Pete-side, unchanged.
- The probe-v2 run on 130 (P10) — Pete-side, mechanically required by gate (e).
- Gate B stays OFF — E1–E4 are deployment-semantics gates; execution
  enablement is untouched.

## Acceptance

E1–E4 reach VERIFIED when steps 1–3 pass in one environment and the
regenerated manifest is committed with the battery output. The chain-130
broadcast DATE remains gated on the decisions doc §6: Verified → Deployed,
plus gate (a) and gate (e) — this runbook promises no dates.

### Session Allowlist Semantics (PR #29 Clarification)
- **Shipped behavior:** `SkiaAccount._sessionCallAllowed` enforces **independent** target and selector allowlists evaluated at their respective per-group generations (plus unconditional refusal of approval selectors under E3). It does **not** ship a paired `(target, selector)` authorization table.
- **Deferred scope:** A tuple-keyed `(target, selector)` allowlist remains a future approval-capable grade and is out of scope for this PR.
