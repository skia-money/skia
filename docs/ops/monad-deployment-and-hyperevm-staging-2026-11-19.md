# Monad Deployment Reproduction + HyperEVM Staging — 2026-11-19

**Scope:** operator-desk report relayed 2026-11-19. Two work units: (1) Monad
testnet rehearsal completed AND turned into a full canonical-set deployment —
the deployment mechanism itself was recovered and is now operator-owned; (2)
HyperEVM testnet staged to "everything but gas" with deployment pre-verified
in simulation. Wire/spec UNCHANGED this pass (spec stays v0.4.4; Monad +
HyperEVM rows ride the v0.4.5 evidence pass).

**Verdicts:**

- **Monad (chain 10143): LIVE** — all seven canonical contracts deployed at
  the program addresses with byte-identical runtime code; full rehearsal
  battery green; launch sequence intact, Monad slotted **fourth** (deployed,
  rehearsed, but gas-priced out of the cheap tier).
- **HyperEVM (chain 998): STAGED** — deployment pre-verified in simulation,
  zero gas spent; single blocker is an operator-only faucet claim.
- **Deployment sovereignty: PROVEN** — the canonical set was reproduced by a
  wallet that never held the original deployer key. "Same address everywhere"
  is now a reproducible property, not a custody artifact.

---

## 1. Monad — deployment reproduction (the headline)

### 1.1 Chain of custody recovered

No Skia code existed on Monad, so the deployment mechanism was
reverse-engineered from the **Robinhood explorer** creation transactions:

- `SkiaFactory` deploys through the **Arachnid CREATE2 proxy**
  (`0x4e59b44847b379578588920cA78FbF26c0B4956C`) with `salt ++ initcode`
  calldata — the same universal proxy already pinned in
  `scripts/lib/deterministic.ts`.
- The six other contracts deploy through
  **`SkiaFactory.deploy(bytes32,bytes)`** (selector `0xcdcb760a`) —
  permissionless by design (a CREATE2 address binds the initCodeHash, so a
  front-runner deploys the identical contract and gains nothing).

The original salts and initcodes were pulled from the creation transactions
and **recompute-verified before spending a single wei**: CREATE2 math matched
all seven known addresses exactly.

### 1.2 Execution and result

- Executed from **w0 `0x6B50d0B663d88Af60a977b03Ef00f02c43D2bE35`** — a
  wallet that never held the original deployer key. All seven contracts
  landed at the program addresses (SkiaFactory
  `0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42` and children) with
  **byte-identical runtime code**.
- Deploy gas (Monad's own schedule): SkiaFactory 468k → mocks, SwapERC20
  2.15M, SkiaAccountFactory 2.72M, Policy, Paymaster. **Total ≈ 9.2M gas ≈
  0.94 MON.**
- Key-independence proof: the deployment no longer depends on the original
  deployer key at all. Anyone holding the payloads can stand the stack up on
  any EVM chain at the program addresses.

### 1.3 Full battery — all green

- Domain separator correctly chain-bound to 10143 (dynamic-domain design
  holds on the 8th chain).
- Counterfactual account parity for the 7th chain (SkiaAccountFactory math).
- Faucets / auth links / approvals OK.
- Settlement 100 DAI ↔ 100 USDC — exact deltas, Treasury +0.07.
- Replay reverts `NONCE_ALREADY_USED`.
- `createAccount` + `handleOps` UserOp through the canonical EntryPoint
  v0.7 (`0x0000000071727De22E5E9d8BAf0edAc6f37da032`) — Monad came
  **pre-furnished**: canonical EntryPoint AND all three CREATE2 proxies
  (Arachnid, Safe Singleton, CreateX) already deployed chain-side.

### 1.4 Monad-specific findings (measured, not modeled)

- **F1 — Monad runs its own gas schedule.** Plain transfers cost 27,300
  (vs 21,000 vanilla); storage ops ~+48%; `createAccount` 2.27M (vs 1.71M).
  Read: a milder, self-imposed version of the Glamsterdam direction — state
  growth is priced up on new chains. Corroborates the fee-posture gate that
  keeps Mantle conditional and slots Monad out of the cheap tier.
- **F2 — PVG is charged in full, never refunded.** A generous 1M
  `preVerificationGas` cost the account **0.163 MON of the 0.35 funded** on
  a 102-gwei chain. Size PVG realistically per chain, or route through the
  paymaster (single deposit, sized once, absorbs prefund variance).
- **F3 — first `handleOps` reverted `AA21 didn't pay prefund`.** Max prefund
  (0.163 MON) exceeded the 0.05 MON parked in the account.
  **Standing rule: fund 4337 accounts against the MAX —
  `maxFee × (PVG + verificationGasLimit + callGasLimit)` — never the
  expected burn.**

### 1.5 Dossier state

7/7 sequence venues live (X Layer, Ink, Robinhood, Monad, Arbitrum, Base,
Ethereum; Mantle stays conditional), the deployment-reproduction section, and
Monad in all tables — sequence intact with Monad fourth.

---

## 2. HyperEVM — staging report (everything but gas is done)

### 2.1 Chain posture

Official RPC healthy: chain **998**, block ~70.26M, gas **0.1 gwei**.
**Pre-furnished:** canonical EntryPoint v0.7 AND all three CREATE2 proxies
(Arachnid, Safe Singleton, CreateX) already deployed. No Skia code yet.

### 2.2 Deployment pre-verified in simulation (zero gas spent)

- Simulated the factory deploy through the Arachnid proxy — returns exactly
  `0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42` (canonical program address —
  parity locked before spend).
- All seven deploys estimated against real chain state; every one fits the
  **3M block gas limit**:

| Contract | Est. gas | vs 3M limit |
|---|---|---|
| SkiaFactory | 360,265 | ok |
| SwapERC20 | 1,656,757 | ok |
| MockUSDC / MockDAI | ~595k each | ok |
| SkiaAccountFactory | 2,095,858 | ok — **70% of block, the tightest** |
| SkiaPaymasterPolicy | 514,044 | ok |
| SkiaPaymaster | 1,257,849 | ok |
| **Total** | **7,075,525** | **≈ 0.0007 HYPE at 0.1 gwei** |

### 2.3 The one operator-only blocker

w0 holds 0 HYPE and there is **no programmatic faucet** (the API 404s; the
faucet is web-only). Claim testnet HYPE for
`0x6B50d0B663d88Af60a977b03Ef00f02c43D2bE35` via the Hyperliquid testnet
app, or send from any funded HyperEVM testnet wallet:

- **0.005 HYPE** covers the full deployment ~7x over;
- **0.05 HYPE** covers deployment plus the entire validation battery.

### 2.4 Fire sequence (on standby, runs on the word)

factory → six children → parity verification → smoke checks → full battery
(faucets, auth links, settlement, replay, 4337 account + UserOp).

---

## 3. Payload custody (crown jewels, correctly framed)

- The recovered salts + initcodes are persisted desk-side as
  **`skia-deployment-payloads.json`** — kernel resets can no longer strand a
  redeployment. Repo destination when committed:
  **`deployments/skia-deployment-payloads.json`**.
- Framing: salts + initcodes are **public data** (re-derivable from creation
  transactions) — treat them as *integrity-critical canonical config*, not
  secrets. Losing them costs convenience, not security; a tampered copy is
  the real hazard.
- Verification protocol (any payload set, any chain):
  1. `keccak256(initCode) == initCodeHash` pin in `deployments/<net>.json`;
  2. CREATE2 recompute == program address (seven-of-seven before spend);
  3. live `extcodehash` == recorded runtime hash after deployment.

## 4. Standing rules adopted (from Monad lessons)

- **R-M1:** fund 4337 accounts against the max prefund
  `maxFee × (PVG + VGL + CGL)` — never the expected burn (AA21 lesson).
- **R-M2:** size PVG against the chain's own gas schedule; prefer paymaster
  routing on gas-expensive chains.
- **R-M3:** new-chain onboarding = payload replay: recompute → deploy →
  parity check → battery; first check the pre-furnished infra checklist
  (EntryPoint + three CREATE2 proxies) and the block gas limit fit
  (SkiaAccountFactory is always the tightest deploy).

## 5. Propagation status

- `docs/testnet-deployment.md` — canonical table + funding table updated
  (monad-testnet LIVE, hyperevm-testnet PENDING-faucet).
- `docs/deterministic-deployment.md` — reproduction-proven section + 4337
  funding rule added.
- Spec yaml **stays v0.4.4** (wire unchanged this pass); Monad/HyperEVM
  chain keys + sequence text ride the **v0.4.5 evidence pass** together with
  the Ink legs. `deployments/monad-testnet.json` /
  `deployments/hyperevm-testnet.json` registry files land from the desk with
  the real tx hashes (never fabricated).
- Mantle fee-truth posture: already corrected in v0.4.4 (~50 gwei measured +
  L1-data component) — no stale entry remains.
