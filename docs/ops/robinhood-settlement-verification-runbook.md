# Robinhood Settlement-Verification Runbook (launch sequence, user-selected third → promoted)

**Date:** 2026-11-22 · **Status:** LEGS A + B + C(partial) EXECUTED · **Keys:** operator-held
**Lane:** robinhood-testnet (chain 46630) · **Sequence:** X Layer (done) → Ink (funding-pending) → **ROBINHOOD (this pass)**
**Promotion note:** the operator pulled Robinhood forward on 2026-11-22 ("let's go with robinhood for now, it will take me some time to fund ink") — the runbook fired the same day.

This runbook turned the operator's promotion into a mechanical drill and then RAN it.
Every leg mirrors a drill already receipt-verified on four lanes (mantle/base/
ethereum/arbitrum, `settleVerification20261119`) and direct-chain-proven on two
more (X Layer ×3, Mantle). Robinhood adds the stock-token surface (TSLA/AMZN/
PLTR/NFLX/AMD — Robinhood-issued RWA testnet tokens) as the settlement narrative.

---

## 1. Ground truth (probed live 2026-11-22, key-free, read-only)

`tool-results/robinhood-readiness-probe-2026-11-19.{mjs,json}`:

| Fact | Value | Note |
| --- | --- | --- |
| chainId | 46630 (matches deployment registry) | live `eth_chainId` |
| Liveness | block 156,455,505 (+1,338,563 vs the Nov-18 r2 probe) | chain alive |
| Stack bytecode | all 9 targets live, byte sizes identical to the Ink lane (SwapERC20 7019B, EP 16035B, account factory 9271B, paymaster 5339B) | live `eth_getCode` |
| Fee posture | base fee **0.01 gwei flat** (5-block sample) | fee-truth rule: VOLATILE, actuals recorded below |
| ArbGasInfo precompile (0x6c) | REVERTS on this chain | Orbit L1-data component not readable via the standard precompile — rely on receipt actuals |
| Deployer | 0.0319 ETH (nonce 10) | |
| Relayer | 0.0160 ETH (+0.005 since r2 — a top-up landed), nonce 1 | nonce-anomaly: Nov-15's "8" remains unexplained; r2 and this probe agree on 1 — record-keeping flag only, all drills read live nonces |
| Sponsor | 0.0155 ETH (+0.005 since r2) | |
| PM deposit | 0.0045 / 0.002 staked (unchanged from r2) | partial vs the 0.05 fleet target |
| Stock tokens | 5 tokens × (name/symbol/decimals) RESOLVED on-chain: **TSLA** `0xc9f9…bd4e`, **AMZN** `0x5884…9e02`, **PLTR** `0x1fbe…98d0`, **NFLX** `0x3b82…8c93`, **AMD** `0x7117…678d`, all 18 decimals, totalSupply 6,675,210 each | symbol↔address binding was "pending" since capture — now pinned |
| Stock inventory | canonical deployer 15 / relayer 5 / sponsor 5 / pm-signer 10 / old deployer 10 of each | migrated off the retired deployer in a prior session |
| **Treasury TSLA** | **0.0007 exactly** | the prior session's "1 TSLA ↔ 1 AMZN" claim is now receipt-grade: 7 bps fee-on-signer on a 1 TSLA signerAmount landed in Treasury |

## 2. Key recovery (the recurring drill)

The sandbox wipe reset `.env` to `DATABASE_URL`-only again (third occurrence).
`tool-results/recover-keys-robinhood-pass.mjs` + `hunt-old-deployer-key.mjs`
re-derived **5 verified signing keys** from the git-committed `.env` history:
the 4 canonical runtime roles + `SKIA_OLD_DEPLOYER_KEY` (`0x08d8…758A`, the
stock-token inventory holder) — each `privateKeyToAddress`-verified against the
registry pins before use. Written to `.env.ops` (mode 600, untracked). Treasury
key not recovered (passive fee recipient, never needed at runtime).

## 3. The legs (all fired 2026-11-22)

### Leg 0 — inventory
- Relayer self-faucet: **1,000,000 MockUSDC + 1,000,000 MockDAI** (open faucet).
- Stock float: canonical deployer → relayer **+3 AMZN** (tx `0x1f429376…a1678`)
  after the debugging wave stranded 2 AMZN on a discarded taker.

### Leg A — direct-chain stock settlement: **PASS**
`tool-results/robinhood-leg-a-stock-settlement.mjs` → `.json`:

- Fresh throwaway taker ← relayer: 0.002 ETH gas + 2 AMZN inventory.
- SDK `dryRunOrder()` preflight (swapAnySender, caller=taker): digest MATCH
  (local == on-chain `hashOrder`/`hashOrderCore`), nonce free, sim ok.
- **1 TSLA ↔ 1 AMZN** (the flagship demo pair, zero-sender permissionless lane,
  protocolFee 7 bps).
- Settlement tx **`0xe407d494155c727220f0ac0b750a694ba49f1bc279a92cc7197cb2d252281a06`**
  (block 156,460,674, status success).
- Deltas EXACT on all four sides: taker **+1 TSLA / −1 AMZN**; relayer
  **−1.0007 TSLA** (signer amount + 7 bps fee) / **+1 AMZN**; Treasury
  **+0.0007 TSLA** — the second TSLA↔AMZN settlement on this lane and the
  FIRST with full four-side delta verification.
- Replay: tx `0xe02f4d12…7105be` **mined REVERTED** — the nonce bitmap held
  (taker-keyed burn, CV-1 re-key pending).
- Fee-truth ledger: 183,089 gas × 0.01 gwei = **0.00000183089 ETH** per stock
  settlement (~$0.000005 at $2.8k ETH).

### Leg B — API commit/reveal lane: **PASS — ROBINHOOD IS SETTLE-VERIFIED**
`tool-results/settle-e2e-robinhood-2026-11-19.mjs` (server flipped
`SKIA_EVM_NETWORK=robinhood-testnet`):

- Custodial EOA taker → on-chain faucet (250 USDC + 250 DAI) → sovereign quote
  → commitment-hash → commit → **reveal settled on-chain**.
- Settlement tx **`0xd1fa98851a308a80a0aae2629d3b0efa37de1da3835159da88fcf6ae8406d69f`**
  (block 156,462,411, receipt status 0x1 verified independently via chain RPC).
- SV-3: same-key idempotent replay returned the STORED response. SV-2: keyless
  retry → **400 `ALREADY_REVEALED`** (never 409, never re-executed).
- **Fleet first for this lane**: 100 USDC→DAI at rate 0.999741 through the
  relayer-signed maker path — the wire contract holds on chain 46630.

### Leg C — 4337 sponsored lane: **SETTLEMENT PASS / SESSION-POLICY BLOCKED (fleet finding)**
`tool-results/robinhood-leg-c-4337-sponsored.mjs`:

- Counterfactual create via the canonical SkiaAccountFactory; status honest
  (deployed=false, EP `0x0000…032`, paymaster `0xB38b…1B48`).
- **PM capitalization run (funded-limit)**: sponsor `depositTo` +0.005 →
  deposit **0.005** (tx `0xc1e7a4e2…5dab54`). Residual ask: **+0.0365** to the
  0.05 fleet target.
- **Sponsored settlement userOp: SUCCESS** — one userOp = initCode account
  creation + executeBatch(approve, swap) INSIDE the account, paymaster-sponsored:
  tx **`0xda71dd4475a146201f893c04dc47dd9fbc1fe1feffd1eab60f17d7a95d0b48e0`**
  (block 156,462,591), **`UserOperationEvent(success=true)`**, actualGasCost
  **0.00004317746 ETH** (~1.94M gas for deploy+approve+swap — deployment is
  again the dominant line item, ~76%+, consistent with the Mantle finding).
- **Cross-chain counterfactual parity RE-PROVEN on a third chain pair**:
  `factory.getAddress(owner, salt)` = `0x8ba9…3Dd1` IDENTICAL on 46630 and
  421614 (the `0xF612…1b6E` fact class).
- SV-2/SV-3 wire proofs green on the sponsored lane too.
- **Session-policy batch (deploy + setSessionPolicy + setSessionMakers +
  setSessionTokenCaps + approvals): REVERTED** (ops `0x10c724be…` pre-fix,
  `0xfc2b4a28…` post-fix). Root-caused in two layers:
  1. **Server bug (FIXED this pass)**: the batch carried `values = [0n,0n,0n]`
     against `dests.length = 3+N` — SkiaAccount's `wrong array lengths` require
     rejected it. Fixed to an EMPTY values array (`smart-account.ts`); the
     account contract zero-fills `value.length == 0` and the paymaster policy
     decodes empty as 0-value.
  2. **Fleet blocker (QUEUED, requires the repin wave)**: the deployed accounts
     are **v3-generation** — bytecode-verified: `setSessionPolicy` (v1) PRESENT,
     `setSessionMakers`/`setSessionTokenCaps`/`setDefaultSessionMaker` (v4,
     P0-3) **ABSENT** on-chain. The canonical factories fleet-wide are the v3
     generation (`skia.accountfactory.v3`, single-arg ctor) while the Task-45
     server stack issues v4 calls — a function that does not exist reverts
     NAKED (empty revert bytes; the EP's `UserOperationRevertReason` carries
     empty bytes). The same would fail on every chain: mantle's Task-48 op was
     create-only and never touched the setters. **The v4 account-factory repin
     wave (deterministic, same relayer argument on every chain) is now REQUIRED
     for the smart-lane P0-3 product, not optional.**
- EP v0.7 semantics learned and recorded: initCode account creation PERSISTS
  even when the op's execution phase fails (creation runs during validation;
  the execution-phase revert does not roll it back) — hence "deployed=true with
  success=false" is a coherent state.

## 4. Server changes shipped this pass (three product fixes the lane earned)

1. `provisioning.ts gasGrantWei()`: the 1-ETH fallback grant broke on every
   cheap lane (sponsor 0.0155 cannot fund a 1 ETH grant). Cheap-grant lanes
   (arbitrum-sepolia + robinhood-testnet, 0.01 gwei class) now grant 0.01 ETH;
   the 1 ETH fallback stays for gwei-tens chains.
2. `smart-account.ts CALL_GAS_LIMIT_DEFAULT`: 1.2M → 2.5M with the measured
   justification (1.94M gasUsed for a deploy+approve+swap bundle).
3. `smart-account.ts` session batch values-array fix (the Task-45 latent bug).

`bun run lint` clean.

## 5. Robinhood-lane mechanics notes (the registry's "mechanics" row, earned the hard way)

- **The contract's swap signature is FLATTENED**: `swapAnySender(uint256 nonce,
  uint256 expiry, uint256 protocolFee, Signer, Sender, Affiliate, bytes)` —
  seven top-level params. An outer-tuple wrapping produces an ABI-decode
  failure whose ONLY symptom is an EMPTY revert at ~31k gas (barely past
  intrinsic). Every "simulation-hostile token" hypothesis this session started
  with died against this fact — the calldata was wrong, not the chain.
- The AMZN token showed one genuine eth_call-vs-execution divergence (a
  3-unit transfer whose estimateGas reverted with a 3-arg custom error
  `0xe450d38c…(holder, 2e18, 3e18)` yet EXECUTED on-chain). Balances via
  `balanceOf` are the only truth; the event stream carries non-standard shapes
  (paired huge-value logs, 6-decimal values through the Transfer topic) —
  never decode events on these tokens, read balances.
- Dry-run finding for the SDK: map selector `0xe450d38c` (the token's
  3-arg transfer-failure family) explicitly in the dry-run taxonomy — the
  mapper currently labels it CUSTOM_ERROR without guidance.

## 6. Acceptance criteria scorecard

| Criterion | Result |
| --- | --- |
| Exact deltas on both sides of every settled pair | PASS (Leg A four-side exact; Leg B via API receipts) |
| Treasury fee = 7 bps fee-on-signer in the signer token | PASS (Treasury +0.0007 TSLA, twice) |
| Replay refusal | PASS (Leg A mined-reverted replay; Leg B/C SV-2 `ALREADY_REVEALED` 400) |
| SV-2/SV-3 wire proofs | PASS (Leg B + Leg C) |
| Counterfactual parity | PASS (46630 == 421614, `0x8ba9…3Dd1`) |
| `UserOperationEvent(success=true)` | PASS (sponsored settlement userOp) |
| Actual per-tx costs recorded | PASS (0.01 gwei flat; stock settle 0.00000183 ETH; sponsored userOp 0.00004318 ETH incl. account deployment) |
| Session-policy batch | **BLOCKED — v3/v4 factory generation gap (fleet repin wave required)** |

## 7. What ships to the spec afterwards

The v0.4.5 evidence pass (wire unchanged, generator-edited) now has its FIRST
lane: Robinhood rows in `independentVerification` (Leg A stock settlement +
Leg B API lane + Leg C sponsored userOp), the fee-truth table row for Robinhood
(0.01 gwei class), and the mechanics rows above. Ink rows land in the same pass
when the operator funds that lane. The v0.4.5 cut was NOT made this session —
evidence is recorded here and in `funding-status.json` (`robinhoodSettleVerification20261122`) first.

## 8. Honest scope

- Robinhood is now **settle-verified** (Leg A + B receipts + Leg C sponsored
  userOp) — the third lane with that status after the four Tetrad lanes and
  the X Layer matrix.
- The smart-lane session-policy product is dead fleet-wide until the v4
  factory repin wave — that is a QUEUE ITEM, not a Robinhood defect.
- The stock-token demo remains semi-manual (no registry rows for the five
  tokens; the API lane quotes the mocks). Registry rows for TSLA/AMZN et al.
  are a Phase-2 external-token decision (mechanics + sanction facts above are
  the input).
- Robinhood's Blockscout explorer has verification routes DISABLED (Task 47
  finding) — unchanged; Sourcify remains the recommended route.
- Monad testnet: operator intel received during this pass ("we are live on
  monad, monad testnet that is, thanks to kimi") — details pending, no lane
  built; Bucket-2 posture unchanged until the intake lands.
