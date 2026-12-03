# Ink Settlement-Verification Runbook (launch sequence #2)

**Date:** 2026-11-19 · **Status:** READY-PENDING-FUNDING · **Keys:** operator-held
**Lane:** ink-sepolia (chain 763373) · **Sequence:** X Layer (done, 3/3 settled) → **INK** → Robinhood

This runbook turns the operator's launch sequence into a mechanical drill: the
Ink lane is one funding wave away from its settlement-verification run. Nothing
here is creative work — every leg mirrors a drill already receipt-verified on
four lanes (mantle/base/ethereum/arbitrum, `settleVerification20261119`) and
direct-chain-proven on two more (X Layer ×3, Mantle).

---

## 1. Ground truth (verified, not assumed)

Readiness probed **live** 2026-11-21 (key-free, read-only):
`tool-results/ink-readiness-probe-2026-11-19.json` →
`tool-results/ink-readiness-probe-2026-11-19.mjs`.

| Fact | Value | Source |
| --- | --- | --- |
| chainId | 763373 (matches deployment registry) | live `eth_chainId` |
| Liveness | block 66,301,025 (+274,985 vs the Nov-15 probe) | live |
| Stack bytecode | all 9 targets live (proxy, factory, SwapERC20 7019B, MockUSDC/MockDAI, account factory, policy, paymaster, EP v0.7 16035B) | live `eth_getCode` |
| SwapERC20 | `0xe5Ee…4bAc` (CREATE2, salt `skia.swaperc20.v4.v1`) | deployments/ink-sepolia.json |
| EntryPoint | canonical v0.7 singleton `0x0000…032` | deployment registry |
| Paymaster | `0xB38b…1B48` — deposit **0**, stake **0** (unfunded) | live EP getDepositInfo |
| Fee posture | base fee ≈ **0.000000 gwei** sampled (5-block) | live sampling |
| Deployer | 0.0115 ETH (+0.0099 since Nov-15 — a top-up landed) | live |
| Relayer | 0.0002 ETH (**below** the 0.005 usability floor) | live |
| Sponsor | 0.0100 ETH (**below** the 0.052 capitalization requirement) | live |

The near-zero base fee is the whole Ink thesis confirmed on-chain: cheapest
sponsorship in the fleet (the ~45,000 settlements-per-$20 projection), clean
OP-stack, institutional adjacency. Fees are treated **VOLATILE** per the
adopted Mantle fee-truth rule — grant sizing pins to the BAD case and the E2E
run records ACTUAL receipt costs (L1-data fees still apply on Ink Sepolia).

## 2. Funding gate (operator, one wave)

| Role | Ask | Becomes |
| --- | --- | --- |
| SPONSOR | +0.042 ETH | 0.052 → covers paymaster deposit 0.05 + stake 0.002 |
| RELAYER | +0.01 ETH | faucet transfers + relay headroom |
| DEPLOYER | none | 0.0115 covers the funding-wave txs |
| PM-SIGNER | none | verifying-signer is not a spender |

Drill: same shape as the Task-44 capitalization runs
(`scripts/fund-paymaster.ts` / `scripts/fund-operational-wallets.ts` pattern —
stake THEN deposit via the EP, tx hashes recorded into
`deployments/funding-status.json` → `inkReadinessProbe20261119` gets a
`fundingRunFired` block). Key availability: if the sandbox wiped `.env`, the
recovery drill is the Task-44 git-history re-derivation (recorded there; mainnet
checklist carries the hygiene flag).

## 3. Verification legs (run on operator go)

**Leg A — direct-chain EOA settlement (the X Layer pattern).**
Fresh in-memory signer (throwaway key, nothing operator-owned at risk):
faucet transfers from relayer → MockUSDC/MockDAI inventory → 2 authorization
links (w0↔w1 pattern) → 6 approvals → swap() with exact-delta verification on
BOTH sides (signer paid amount + 7 bps fee, sender received exact amount,
Treasury collected in the swapped token) → replay → `NONCE_ALREADY_USED`.
Probe pattern: `tool-results/xlayer-factory-scan.mjs` +
`smart-e2e.ts` family; dryRun preflight via SDK `dryRunOrder()` BEFORE
broadcast (the Task-48 lesson: token-side reverts surface before the
authorization gate — approve first).

**Leg B — API commit/reveal lane (the Tetrad pattern).**
`settle-e2e-public-2026-11-19.mjs` with the network flipped:
`SKIA_EVM_NETWORK=ink-sepolia` + `SKIA_EVM_RPC_INK_SEPOLIA` override if the
official RPC caps estimate allowance (the Mantle lesson; drpc fallback is the
documented pattern). Wire proofs per lane: SV-3 same-key replay returns the
STORED response; SV-2 keyless retry returns 400 `ALREADY_REVEALED` (never 409,
never re-executed); txHash receipt-checked independently against chain RPC.
NOTE the singular-active-network model (SV-7): the flip is one env line + one
`spec:sync-testnet` re-run, restored to arbitrum-sepolia afterwards.

**Leg C — 4337 sponsored userOp (the queued edge).**
createAccount via SkiaAccountFactory (counterfactual address parity MUST equal
`0xF612…1b6E` — the cross-chain parity fact proven on mantle+arb), approve
userOp through SkiaPaymaster with the policy hook enforcing
target==SwapERC20. createAccount is the gas line item (~76% of session cost on
Mantle) — at Ink's near-zero base fee it is expected to be nearly free; RECORD
the actuals anyway. Success = `UserOperationEvent(success=true)`.

## 4. Acceptance criteria (all legs)

1. Exact deltas on both sides of every settled pair (base-unit arithmetic,
   decimals from the registry mechanics row — this is what the registry read
   path is FOR: settlement legs consume `GET /api/registry` as their facts
   source, closing the loop between the launch product and the launch
   sequence).
2. Treasury fee = 7 bps fee-on-signer, collected in the signer token.
3. Replay refusal `NONCE_ALREADY_USED` (taker-keyed bitmap burn visible).
4. Leg B: SV-2/SV-3 wire proofs green; error table semantics hold
   (`ALREADY_REVEALED=400` never 409).
5. Leg C: counterfactual address parity + `UserOperationEvent success=true`.
6. Actual per-tx costs recorded (receipt-effective gas price × gas used) —
   the fee-truth ledger row for Ink.
7. Results land in: `funding-status.json` (an `inkSettleVerified` block),
   the spec's generated `independentVerification` block (generator edit +
   regen, never hand-edited), release notes, worklog.

## 5. What ships to the spec afterwards

A v0.4.5 evidence pass (wire unchanged, generator-edited): Ink rows in
`independentVerification`, the fee-truth table row for Ink, and — only if the
operator widens scope — Robinhood's leg in the same wave (Robinhood stays
third on purpose: it is the highest-signal demo and deserves a rehearsed
protocol; its direct-chain TSLA↔AMZN proof already exists, the remaining work
is the API-lane and sponsorship rehearsal on a lane where the protocol has
already been rehearsed twice).

## 6. Honest scope

- Readiness ≠ verification: nothing settled on Ink through the API yet —
  robinhood/ink remain settlement-verification-pending until Leg A/B/C land.
- The near-zero base fee is a SAMPLED fact at one moment; the fee-truth rule
  (adopted v0.4.3) governs: re-measure at run time, record actuals.
- Blockscout verification is DISABLED on ink (Task 47 finding) — explorer
  legibility gates the PUBLIC push (Sourcify route recommended), not this
  internal rehearsal.
