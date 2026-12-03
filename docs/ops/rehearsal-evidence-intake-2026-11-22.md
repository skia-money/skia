# Ops Record — Nov-22 Rehearsal Evidence Intake (settle lane · real-venue lending · mock venues)

**Status:** Intake complete (Task 54, 2026-11-23) · **Spec:** v0.4.6 UNCHANGED (record-keeping pass — no wire change) · **Registry:** v0.2.0 + verification-ledger attachments (payloadHash churns once; clients re-fetch via the existing 304 path)
**Provenance:** operator-relayed rehearsal reports from the 2026-11-22 session; every tx receipt-verified on-chain by the operator BEFORE relay. Truncated hashes recorded AS RELAYED — full digests live in the dossier rehearsal addenda (§4.1 X Layer settle, §4.7 Sepolia real-venue) and project memory. Nothing here invented or reconstructed.
**Authority:** z.ai intake + adjudication. The next-rep offers embedded in the relay are ruled in §5.

---

## 0. One-paragraph reading

One session (2026-11-22, Sunday) produced three standing fixtures: (1) the program's first **official↔official settle through SwapERC20 on X Layer testnet** — 4.0 USDC_TEST ↔ 4.0 USD₮0, fee exact to the wei, nonce burned by replay — executed on an EIP-712 stack re-derived **from contract views alone** (no archived state; the contract vouches); (2) the program's **first real-protocol lending loop** — a full supply→collateral→borrow→repay→withdraw cycle against REAL Aave v3.6 on Ethereum Sepolia, position deliberately left open as a health-factor fixture; (3) the **F1 rehearsal ground** on X Layer — a MockLendingPool + MockXOKB pair whose reserves mirror the Aave X Layer mainnet asset set, batteries receipted, liquidation surface owner-controlled. Together these are the rehearsal template the F1 adapters will be accepted against, and the verification-ledger entries the Task 53 capability rows were waiting for.

## 1. Fixture 1 — X Layer official↔official settle (SwapERC20)

**Order:** signer w0 sends 4.0 USDC_TEST ↔ sender w1 sends 4.0 USD₮0 · fee 7 bps · nonce 1001 · 24-hour expiry · digest `0x29398db7…4eec82`.
**Signing-stack recovery (before any gas was spent):** party typehashes brute-forced to exact matches — `Signer/Sender/Affiliate(address wallet,address token,uint256 amount)`; the composed type string reproduces the on-chain `ORDER_TYPEHASH` byte-for-byte: `Order(uint256 nonce,uint256 expiry,uint256 protocolFee,Signer signer,Sender sender,Affiliate affiliate)`. The §3 encodeType of `docs/settlement-interface-reference.md` is now CHAIN-DERIVED, not source-derived.
**Calldata shape proven by simulation:** selector `0x5558ecb6` + 12 order words + ABI-dynamic 65-byte signature; the contract decoded the full payload and reverted precisely `INVALID_SIGNATURE` on the dummy sig — a decode proof, not a decode failure, not a nonce/expiry rejection.

| Step | Tx | Gas | Result |
| --- | --- | --- | --- |
| Approve (w0: USDC_TEST → SwapERC20) | `0x4017083a…1a26` | 55,785 | ✓ |
| Settle 4.0 USDC_TEST ↔ 4.0 USD₮0 | `0x00a2d143…f0f97` | 173,949 | ✓ |
| Replay identical signature | `0x029810d8…0b294` | 52,216 | ✓ status 0 — `NONCE_ALREADY_USED` |

**Verified deltas** (Transfer events — after catching the RPC serving a stale post-block read; the re-read discipline is already in the runbook's node-quirks ledger, now twice-receipted):

- **w1 (sender):** −4.0 USD₮0 → +4.0 USDC_TEST — the FULL amount; the sender never pays the fee.
- **w0 (signer):** +4.0 USD₮0 → −4.0028 USDC_TEST — the 4.0 leg + 0.0028 fee = exactly 7 bps, on top, in the signer token.
- **Treasury:** +0.0028 USDC_TEST — exact 7 bps, and the Treasury's FIRST USDC-denominated accrual in program history.

**Fee-semantics pin:** matches `settlement-interface-reference.md` §4 exactly (`feeAmount = signerAmount × protocolFee / 10_000`, charged to the signer in the signer token, on top of the signer amount; sender receives full). A documented claim is now a receipted one, on the canonical F4 asset set — USDT0/USDC are the same assets Aave serves on X Layer MAINNET, so this is the settle lane rehearsed against the asset set the mainnet market actually serves.

## 2. Fixture 2 — Sepolia real-venue lending loop (Aave v3.6)

**Honest inventory first:** the operator's Sepolia wallet holds 60 Circle USDC (`0x1c7D…7238`), 0.0002 cirBTC (`0x3a3f…bB3`), ~1.09 ETH, plus program battery mocks. Finding: **Circle USDC and cirBTC are NOT Aave Sepolia reserves** (the market runs on Aave's own test tokens; the on-chain mint faucet is DISABLED) — the check-before-assume instinct was correct, and those tokens stay queued for the desk lane (§5.2), not for Aave supply.

**The loop ran against REAL Aave v3.6 via the Sepolia WETH reserve (an open-deposit WETH9 clone):**

| Step | Tx | Gas |
| --- | --- | --- |
| Wrap 0.5 ETH → WETH | `0x11ea78f4…` | 132,949 |
| Approve WETH → Pool | `0x6919697a…` | 128,385 |
| Supply 0.5 WETH | `0x86a8d54e…` | 383,667 |
| setUserUseReserveAsCollateral | `0xfea853f3…` | 95,631 |
| Borrow 50 USDC | `0x0876eea0…` | 494,928 |
| Repay 50 USDC | `0xd906fb9f…` | 240,057 |
| Withdraw 0.25 WETH | `0xe14713f6…` | 363,533 |

Position state receipt-verified on-chain (aWETH minted on supply, oracle reading $4,000 ETH / $1 USDC, borrow executed at size). The position is deliberately LEFT OPEN — 0.25 WETH (~$1,000 at oracle) of collateral standing as a **live health-factor fixture** for CV-1/SV-5 monitoring and future liquidation modeling.

**Adapter-relevant facts (the real payload of this fixture):**

1. **Glamsterdam repricing:** supply ≈ 384k, borrow ≈ 495k gas — roughly double vanilla-EVM assumptions. Venue adapters on post-Glamsterdam L1 need materially bigger gas envelopes; feeds adapter gas budgets and sponsor-policy sizing.
2. **`getUserAccountData` legacy selector returns 480 bytes of ZEROS on v3.6.** Position state must be computed from reserves/aTokens or the current data-provider views. Trap class: a *silent-zero oracle* — an adapter coding against the legacy selector reads a clean zero position while underwater.
3. **Entry pattern for faucet-disabled markets:** wrap native → supply WETH. Any Aave test market with an open-deposit WETH reserve admits the full cycle with no external faucet.

**What it does NOT prove:** X Layer mainnet Aave market parameters, Tydro specifics, and the liquidation path — the liquidation path was deliberately NOT exercised on a real venue; that is what the mock pool is for (§3).

## 3. Fixture 3 — X Layer mock venues (the F1 rehearsal ground)

| Contract | Address | Shape |
| --- | --- | --- |
| MockLendingPool | `0xE4A5D653469538DC0DEAF320CfF5D6b26580d30a` | Aave v3 surface: supply / withdraw / borrow / repay / setUserUseReserveAsCollateral / getUserAccountData / liquidationCall |
| MockXOKB | `0x27EF42A1621E76491AFb2e71B67856c9B0125A99` | xETH-style exchange-rate staking: deposit / redeem / simulateYield |

**Configuration:** reserves USD₮0 / USDC_TEST / USDG at 80% LTV · 85% liquidation threshold · 105% bonus, $1 mock-oracle prices — the exact F4 asset set. Pool seeded with 20 USD₮0 of borrowable liquidity. The venue stays live and funded as the standing rehearsal ground.

**Battery receipts:** lending — supply 10 USDC (165,567 gas) → collateral on → borrow 5 USD₮0 (171,503) → repay → withdraw-all → account state fully zeroed. Staking — deposit 0.05 OKB → simulateYield 0.005 → exchange rate exactly 1.10 → redeem half returns 0.0275 OKB, 0.025 shares still staked and earning. Deploy + configure + both batteries ≈ 0.00007 OKB.

**Why a mock is the point, not a compromise:** a failure surface we control. Prices are owner-set, so when the CV-1/SV-5 liquidation rehearsal is scheduled, a mock price gets cratered on purpose and `liquidationCall` runs — something no real venue lets you schedule. F1 adapters are built against this surface and assert against receipted ground truth, not theory; mainnet activation remains a flag flip on attested rows (the Task 53 declare-now-execute-later posture).

**Custody decision:** the mock addresses are deliberately NOT added to `deployments/xlayer-testnet.json` — the canonical pin set stays pure under the codehash discipline. The mocks live in this record only.

**Node-quirk (re-confirmed):** the X Layer RPC serves `eth_call` state reads about one block behind — confirmed twice on 2026-11-22. Adapters must confirm via receipts and delayed re-reads, never a single immediate read.

## 4. Claim-class mapping (what a receipt does and does not say)

| Claim | Class after intake | Evidence |
| --- | --- | --- |
| SwapERC20 fee model (signer-pays, on-top, signer token; sender full) | **receipted** (was source-pinned) | §1 deltas, 7 bps exact |
| EIP-712 type system (nested Order + party typehashes) | **receipted** (was source-pinned) | §1 ORDER_TYPEHASH byte-match re-derived from chain views; sim decode proof |
| X Layer official↔official settle lane | **receipted** | §1 tx trio; Treasury first USDC accrual; replay burn |
| Aave-family adapter mechanics (supply/collateral/borrow/repay/withdraw calldata + gas) | **receipted** (engine-family, real Aave v3.6) | §2 loop |
| xETH-style exchange-rate staking shape | **receipted** (mock rehearsal ground) | §3 MockXOKB battery |
| Glamsterdam gas envelopes | **receipted** | §2 gas table |
| Liquidation path | **NOT rehearsed** on a real venue | deliberate — scheduled via the mock pool (§3) |
| Venue existence (Aave v3 native X Layer / Tydro on Ink / xETH xBETH) | **UNCHANGED — asserted, pending-pin at F1** | mocks ≠ venue pins; no mainnet address was learned |

Boundary rule applied: receipts upgrade MECHANICS claims only. Venue-existence rows stay `asserted` until F1 chain reads pin addresses and parameters — the never-fabricate discipline extends to what a receipt does NOT say.

## 5. z.ai adjudication — the next reps, ruled

1. **Unequal-amount settle — APPROVED, priority 1.** Rationale: equal legs cannot distinguish the fee basis. Contract truth is already source-pinned (`feeAmount = signerAmount × protocolFee / 10_000` — the contract ALWAYS bases on the signer leg); what this rep pins is the **desk quote convention** under unequal legs (fee quoted on the signer leg vs the larger leg vs the notional) AND it receipts the contract formula live on unequal amounts. Design: e.g. 4.0 USDC_TEST ↔ 4.5 USD₮0 with `protocolFee` set per the convention candidate; same battery — sim-decode → execute → delta-verify → replay-burn.
2. **Sepolia USDC↔cirBTC settle — APPROVED, priority 2.** First BTC-pair settle and first Treasury accrual in genuine Circle USDC. Prerequisites BEFORE spending gas: (a) cirBTC decimals + order-amount scaling check; (b) leg distribution — the 0.0002 cirBTC sits in the operator wallet, split signer/sender legs first; (c) approvals both sides. Then the standard battery.
3. **USDG leg (X Layer) — APPROVED, priority 3.** First third-stable settle; USDG is in the F4 asset set and already a mock-venue reserve. Prerequisite: USDG balance in w0/w1 — the mint/faucet path for the mock USDG must be checked before committing the rep.
4. **Staking-side rehearsal — DONE, acknowledged.** The MockXOKB battery (§3) closes out the mock-venue offer; the X Layer staking side is rehearsed.

**Rehearsal-template adoption:** every future venue rep runs the same battery shape — **execute, verify by deltas, replay-burn** — now the standing acceptance template for F1 adapters (resolves the rehearsal-battery clause of Task 53 open item 1; the F1 target pins themselves remain the gate).

## 6. Repo changes (this intake)

- **NEW** this record.
- **EDIT** `docs/settlement-interface-reference.md` — chain count seven → eight live (monad-testnet joined 2026-11-19); §4 gains the Nov-22 X Layer receipt line; §8 gains the replay-burn receipt.
- **EDIT** `src/lib/server/capital-registry.ts` — `REHEARSAL_INTAKE_REF` attached to the lending/staking capability rows and the six external-venue routes (X Layer xETH / xBETH / aUSDC, Ink aUSDC). Robinhood legal-class rows deliberately NOT touched — this intake bears no RHJ claim.
- **EDIT** `scripts/registry-first-test.ts` — new CG-12 leg (41 → 42): rehearsal refs ride the rows they rehearse and ONLY those (negative arm asserts TSLA does not carry the ref).
- **Spec UNTOUCHED** — v0.4.6 stands; payloadHash churns once via the added refs, covered by the documented ETag posture (clients re-fetch once via the 304 path).
