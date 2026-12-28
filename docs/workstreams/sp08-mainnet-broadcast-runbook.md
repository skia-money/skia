# SP-08 chain-130 — broadcast → desk run → cutover runbook (post-E4)

Recorded 2026-12-23. Successor to `sp08-e1-e4-regeneration-runbook.md`: this
sequences the OPERATOR-SIDE steps from "Verified" to "Deployed" (the §6 state
machine in `docs/workstreams/contract-semantics-decisions.md`) — the
label-re-emitting predict run, the five-address broadcast, explorer
verification, the 0-bps desk run with MG1-8 evidence, and the
`unichain-mainnet.json` + cutover commit. Every step here runs where the keys
and forge artifacts live (operator machine): the artifact-less review
environment cannot sign, broadcast, or run the forge-linked scripts — that
separation IS the security model, and gate (a) is Pete-side by design.

## Preconditions (verify before step 1)

| # | Item | Status at recording |
|---|---|---|
| 0a | PR #35 (§7 fee-economics record) merged to main | open, clean — merge first |
| 0b | Registry wording-currency PR merged — the `erc4337.note` the broadcast emits must state the E2/E3 semantics + the §4 sentence (E4 runbook step 5) | open — merge first |
| 1 | Gate (a): topology env lanes match the ACTUAL offline keys — SKIA_DEPLOYER_KEY, the relayer lane, SKIA_PAYMASTER_SIGNER_ADDRESS, treasury | Pete-side, unchanged |
| 2 | Deployer `0x0227…BED4` funded with gas (deploy bundle; plus the proxy top-up if the Arachnid proxy is absent on 130 — gate (d) path) | funded per operator 2026-12-23 — re-verify balance at go |
| 3 | Relayer `0xaab8…7174` funded with gas (~< $1 confirmed 2026-12-23) | funded |
| 4 | Relayer holds NATIVE Circle USDC inventory on 130 — the desk run swaps INVENTORY; ETH covers gas only | OUTSTANDING — the one funding line left |
| 5 | SP-07 probe evidence accepted (gate e): verdict VERIFIED, verifierVersion >= 2, chainId 130 match, hard-gate dimensions verified, venue identity RESOLVED, P10 recorded | probe-v2 run, Pete-side |
| 6 | Sponsor `0x954c…3A5F` intentionally UNFUNDED until post-deploy (PM deposit/stake); paymasterSigner never needs gas; treasury is passive | per topology |

> **UPDATE 2026-12-29 (funding-narrative correction — Gemini catch, operator
> confirmed):** the "130 USDC funding target" quoted in later records was a
> transcription error — **130 is the CHAIN ID of Unichain mainnet**, never a
> funding goal. At current balances precondition 4 is SATISFIED for a
> micro-sized desk run: the relayer `0xaab8…7174` holds **1.144286 native
> Circle USDC** (`0x078D782b…57AD6`, name/symbol/decimals verified on-chain)
> plus **0.0005 ETH** gas (ample at ~0.0015 gwei). The 0.25–1.00 USDC smoke
> run needs NO top-up — a worst-case 1.00 USDC fill leaves ~0.14 USDC.
> Larger fills are a separate operator-side sizing decision. Probe:
> `python3 scripts/check_relayer_funding.py` (re-gated 2026-12-29; verdict
> RELEASED at current balances).

> **UPDATE 2026-12-29 (b) — 1301 F4 redeploy + env-wiring confirmation (Gemini
> catch, confirmed in `scripts/deploy-contracts.ts`):** the F4 generation is now
> LIVE on 1301 (runner redeploy, reported against main @ `6cf7b185`; keys
> cleared): SwapERC20 `0x022b70Cf…CFFA`, SkiaAccountFactory `0xffF46930…3781`
> (F6 SkiaAccount bytecode), SkiaPaymasterPolicy `0xff872c25…4dB6`; SkiaPaymaster
> RETAINED at `0xBAdf1cca…A0Ce` with its runtime policy rebound via
> `factory.adminCall` (the script's policy-driven reuse path). SP-07 re-verified:
> VERIFIED, `venueIdentityVerified=true`, anchor 67730169, sha256 `65badd99…03d`.
> Registry repinned: `deployments/unichain-sepolia.json` contracts.* carries the
> F4 addresses; `initCodeHash` / tx-hash backfill rides an idempotent 1301
> deploy re-run.
>
> ENV WIRING (why 1301's feeWallet / boot-default maker = deployer `0x0227…BED4`,
> and what step 2 MUST do about it): `treasuryAddress()` resolves
> `SKIA_TREASURY_KEY` → `SKIA_TREASURY_ADDRESS` → **deployer fallback**;
> `operationalWallets()` resolves relayer `SKIA_RELAYER_*` → **deployer
> fallback**; sponsor falls back to relayer. The 1301 redeploy ran with the
> address lanes unset — testnet-acceptable, but the chain-130 broadcast must
> export the step-2 block with the LITERAL approved addresses:
> `SKIA_TREASURY_ADDRESS=0xFa8f5669C624cC0A7fFBf8A00CE42B0166E132C4`,
> `SKIA_RELAYER_ADDRESS=0xaab81ec8d5d965C3bBBfA9971851512F09a87174`,
> `SKIA_SPONSOR_ADDRESS=0x954c2de1Bdd1810C7351D6f0976E51a937E34A5F`,
> `SKIA_PAYMASTER_SIGNER_ADDRESS=0x0e8E1011fA2e8Fba521a733AAdb26732EF4a6DA2`.
> Structural backstop: gate (c)-pre asserts the operational wallets against
> `unichain-mainnet.predicted.json` topology before the first transaction — a
> deployer fallback on 130 aborts with ZERO txs sent. Also: step 3's headline
> pins below (`0x9CE8F0…` / `0x3D93e5…`) predate the SPSEC/F4 generations —
> assert SwapERC20 `0x465b405a…1F86` and SkiaAccountFactory `0x5F4d51Ac…8cDb`
> per the current manifest.

## Step 1 — predict re-run (label re-emission; a near-ZERO diff)

```
bun scripts/predict-create2.ts --baseline-v4
```

- Expected diff vs the committed `deployments/unichain-mainnet.predicted.json`:
  the legB provenance label ONLY — now
  `unichain-sepolia-v4 baseline (chainId 1301)` (PR #34's single-source
  derivation). Addresses, salts, initCodeHashes, inputCommitment, topology,
  pins: BYTE-IDENTICAL.
- ANY other movement = artifact drift → STOP, do not broadcast; re-review.
  (The wording-currency PR does NOT widen this diff: predict-create2.ts emits
  no allowlist wording, and the custody-trim already applied the §4 sentence
  to the predicted manifest + its generator.)
- Commit the re-emitted manifest together with the run output saved as
  `docs/workstreams/receipts/sp08-130-predict-reemit.txt`. NEVER hand-edit
  the manifest — re-run, never edit (the #34 discipline).

## Step 2 — broadcast the five-address deterministic set

The set: SkiaFactory + SwapERC20 + SkiaAccountFactory + SkiaPaymasterPolicy +
SkiaPaymaster (the colloquial "five contracts"; mocks are excluded on mainnet
by gate b).

```
export SKIA_DEPLOYER_KEY=0x…                      # the funded deployer key
export SKIA_TREASURY_ADDRESS=0x…                  # approved topology
export SKIA_RELAYER_ADDRESS=0xaab8…7174
export SKIA_SPONSOR_ADDRESS=0x954c…3A5F
export SKIA_PAYMASTER_SIGNER_ADDRESS=0x…          # address-only lane is fine for DEPLOY
bun run contracts:deploy -- --network unichain-mainnet
```

- The `unichain-mainnet` NETWORKS entry is added by the CUTOVER commit (the
  script header says so). Gate (b)'s classification is name-based, so the
  entry is CONFIG-ONLY (chainId 130, RPC via `SKIA_EVM_RPC_UNICHAIN_MAINNET`
  override pattern, explorer). If it has not landed yet, add the entry FIRST
  — that is the code half of the cutover; every mainnet gate inherits it with
  ZERO further edits.
- The script runs the SP-07 gates in order and refuses BEFORE the first
  irreversible transaction on any failure:
  - (c-pre) the offline plan (addresses, salts, initCodeHashes, ctor args,
    topology wallets) is asserted against
    `deployments/unichain-mainnet.predicted.json` — ANY mismatch = ZERO
    deployment transactions;
  - (e) evidence acceptance — verdict/verifierVersion/chain/dimensions/
    resolved venue identity (precondition 5);
  - (d) if the Arachnid proxy is ABSENT on 130 (P10's expectation): explicit
    `--deploy-universal-proxy` (or `SKIA_ALLOW_UNIVERSAL_PROXY_DEPLOY=1`) AND
    the evidence's P10 record must AGREE with the live absence;
  - (b) mock filter — MockUSDC/MockDAI never reach a mainnet set.
- Abort criteria: any FATAL line above; an RPC chainId mismatch; a deployer
  balance too low for the bundle. A partially-completed run is IDEMPOTENT
  (preexisting artifacts are detected and skipped) — re-run, do not improvise.
- Expected success line: `[sp07-gate-c] deployed set matches
  deployments/unichain-mainnet.predicted.json (5 addresses, 0 mismatches) —
  legC v4 backstop verified`, plus the `[sanity]` block (owner == factory,
  feeWallet == TREASURY, EP bindings, defaultMaker == canonical relayer,
  policy.settlement == SwapERC20). Save the full console output as
  `docs/workstreams/receipts/sp08-130-broadcast.txt`.

## Step 3 — explorer verification vs the manifest

- Every one of the five addresses shows code on the 130 explorer; record
  creation tx hashes + block numbers (the registry carries them from the
  broadcast run's own writes — the same convention as the testnet
  registries).
- `bun run contracts:verify` (scripts/verify-deployment.ts) as the
  script-side parity pass; save output as
  `docs/workstreams/receipts/sp08-130-verify.txt`.
- Cross-check the two headline pins from the SP-01 manifest: SwapERC20
  `0x9CE8F0…` and SkiaAccountFactory `0x3D93e5…` land EXACTLY as predicted.

## Step 4 — the desk run (0 bps, execution proof, MG1-8 evidence)

- Inventory: the relayer holds native Circle USDC on 130 (precondition 4).
  This is an EXECUTION PROOF, not a revenue event: venue fee 0 bps (§7
  Phase 1); SwapERC20's 7 bps maker-rail protocolFee stays the only fee
  active anywhere.
- Harness: the funded desk-run path used on 1301, mirrored to 130 (the
  `poros:desk-battery` lane / operator harness — same quotes, same pinned
  venue output, same `amountOutMinimum` guards).
- Evidence floor: MG1–MG8 per-fill / per-refusal records captured to
  `docs/workstreams/receipts/sp08-130-desk-run.txt` (mirror the 1301 receipt
  structure): every fill's tx hash, quote-vs-executed delta,
  `amountOutMinimum` enforcement, and the refusal reason for every refused
  fill.
- Gate B reminder: SP-02 durable state, SP-04 per-tx/daily exposure limits,
  and real-signature auth (address-as-bearer is still a simulation) are
  tracked SEPARATELY — the desk run supplies the funded-run evidence Gate B
  needs, not the flip. `POROS_EXECUTE_ENABLED` stays OFF throughout this
  runbook.

## Step 5 — ship `deployments/unichain-mainnet.json` + the cutover commit

- The broadcast run (step 2) WRITES `deployments/unichain-mainnet.json` — the
  `<network>.json` registry convention (`unichain-sepolia.json` pattern): the
  five-address set, creation tx hashes, the `sp07Gates` block, the `erc4337`
  block (now carrying the wording-currency note), `operationalWallets`.
  NEVER hand-write it; the script emits it after the gate-c set-level
  assertion passes.
- The cutover commit = the NETWORKS entry (if not already in) + the emitted
  registry + the receipts (predict re-emit, broadcast, verify, desk run),
  one commit, cross-referencing PR #34 (legB label), PR #35 (§7), the
  wording-currency PR, and the E4 runbook.
- After this: Gate B triage on REAL evidence → the `POROS_EXECUTE_ENABLED`
  decision. Phase 2 (the fee wrapper) starts only after the proof lands —
  per §7 it is NOT on this critical path and does not touch the v4 set.

## Explicitly out of scope here

- `POROS_EXECUTE_ENABLED` flip (Gate B, post-desk-run).
- Phase 2 fee wrapper (its own gate per §7: own CREATE2 address, own manifest
  entry, own audit, execute-lane retarget off SwapRouter02).
- Canary expansion (Arbitrum → X Layer → Robinhood): this runbook per chain,
  after 130 proves out.

## Acceptance

Chain-130 reaches DEPLOYED when steps 1–3 pass in the operator environment
with receipts committed, and PROVEN when step 4's MG1-8 evidence is on file.
The `POROS_EXECUTE_ENABLED` decision and Phase 2 sequencing are gated
downstream (Gate B / §7) — this runbook promises no dates.
