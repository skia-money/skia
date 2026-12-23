# SPSEC wave — Delynith Security private disclosure (2026-12-18)

Status: **FIXED on main pending merge — BROADCAST HOLD in force.**
Received: 2026-12-18 (private security disclosure, Delynith Security).
Verified / fixed / battery-tested: 2026-12-23.
Disclosed against: commit `4af2a2e` (pre-SPSEC SwapERC20 generation).

## Findings — all three CONFIRMED against main, all three FIXED

### F1 — CRITICAL — SwapERC20 sender-authorization keying

`swap()` checked `authorizedSender[signer.wallet][msg.sender]` while
`authorizeSender(account, bool)` writes `authorizedSender[msg.sender][account]`
(sender-keyed). The two keys never met, so:

- the sender-delegation lane was dead code, and
- an attacker M could SELF-authorize under the signer key
  (`authorizeSender(M, true)` sets `authorizedSender[M][M]`), then present a
  SELF-SIGNED order with `signer.wallet = M` and `sender.wallet = victim`:
  the pre-fix check passed and `_settle` pulled `sender.token` from the
  VICTIM'S STANDING APPROVAL to the settlement contract.

**Source note (upstream comparison):** the vulnerable keying was Skia's own
rewrite slip, NOT an upstream trait — AirSwap SwapERC20 v4 reads
`senderAuthorized[order.sender.wallet][msg.sender]` with the write
`senderAuthorized[msg.sender][sender]` (spender-keyed, the same shape the fix
restores).

**Fix:** `swap()` reads `authorizedSender[sender.wallet][msg.sender]`; mapping
+ doc comments corrected; battery `contracts/test/SwapERC20SenderAuthorization.t.sol`
(row 1 reconstructs the disclosed attack end-to-end; rows 2-5 prove the legit
lane, revocation, and grant non-crossing).

### F2 — HIGH — paymaster stake lifecycle unrecoverable

`IEntryPoint.sol` (trimmed subset) omitted `unlockStake()` /
`withdrawStake(address payable)` and `SkiaPaymaster` had no passthrough: a
staked paymaster could never exit the EntryPoint.

**Fix:** both interface declarations added (byte-identical upstream v0.7
`IStakeManager` signatures — required to compile against the canonical
singleton) + `onlyOwner` passthroughs on the paymaster (upstream
BasePaymaster shape). Battery `contracts/test/SponsorshipGateHardening.t.sol`
rows 10-12 exercise the full lifecycle through a selector-exact mock
EntryPoint and pin the owner gate.

### F3 — HIGH — sponsorship gate holes (SkiaDefaultPolicy)

1. Lane 3 (`_callAllowed`) was an unconditional pass for ANY 0-value call to
   `userOp.sender` — a sponsored self-approve could arm a drainer against
   tokens held by the ACCOUNT itself, paid for by Skia's sponsorship.
2. A fake "account" contract (validates any signature) could be used as a
   free-gas pump for arbitrary self-execution.
3. Settlement and approval lanes ignored attached `value`.
4. `executeBatch` with a mismatched NON-EMPTY `values[]` panicked OOB
   (`values[i]`) instead of refusing the op.

**Fix (SkiaDefaultPolicy v2 ctor `(settlement, accountFactory)`):**
- lane 3 = VERIFIED factory-created SkiaAccount (new unfakeable
  `createdAccount` registry on SkiaAccountFactory — only the factory writes
  it; the CREATE2 derivation pins the factory as the only possible deployer
  at a factory-derived address) × the FIVE owner-lane session-policy
  selectors (`setSessionPolicy` / `revokeSessionKey` /
  `setDefaultSessionMaker` / `setSessionMakers` / `setSessionTokenCaps`);
- settlement + approval lanes require `value == 0`;
- `executeBatch` arity guard (values[] empty or arity-matched);
- `address(0)` factory pin disables lane 3 entirely (fail-closed).
Timing is safe for lazy-deploy: under EP v0.7 handleOps the initCode factory
call (registry write) runs BEFORE paymaster validation consults the policy.

### F3b — HIGH — SwapERC20 payable entry points

`swap()` / `swapAnySender()` were `payable` while the contract has NO
`receive()`/`fallback()` and no native-extraction path: attached ETH was
permanently stranded. Both are non-payable now (rows 6-8 of the sender-
authorization battery).

## Generational consequences (address math)

All moved artifacts are first-of-generation (no on-chain precedent anywhere):

| Contract | Move | Proof shape in predict-create2.ts Leg C |
|---|---|---|
| SkiaAccountFactory | v3 → v4 (unchanged from P0-3) | old 1-arg arg-list REJECTED by current ABI |
| SkiaPaymasterPolicy | v1 → v2 (SPSEC F3 ctor) | old 1-arg arg-list REJECTED; 2-arg encodes; pin differs |
| SwapERC20 | pre-SPSEC → SPSEC (F1/F3b) | args stable: recorded args encode; pin differs; a stale pre-fix build REPRODUCES the recorded pin and FAILS the gate |
| SkiaPaymaster | pre-SPSEC → SPSEC (F2) | args stable: recorded args encode; pin differs; stale build FAILS the gate |

Gate check (2026-12-23, offline `--verify-only` run on the post-fix build):
Leg A ✓ · Leg B 3/3 strict known-answers + all four generation proofs ✓ ·
Leg D emitted the new-args prediction (policy pins settlement + accountFactory).

## Deploy-side coupling (same-PR, mandatory)

- `scripts/deploy-contracts.ts`: policy args resolved as
  `[swapERC20, skiaAccountFactory]` in BOTH the planning pass and the deploy
  loop (a stale 1-arg broadcast would revert at the policy deployment — the
  preflight is script-vs-script self-consistent and does NOT check contract
  ctors on-chain); deploy sanity now asserts
  `SkiaDefaultPolicy.accountFactory == SkiaAccountFactory.address`.
- `scripts/predict-create2.ts`: `ResolvedCascade.skiaAccountFactory` added;
  policy spec args `(c) => [c.swapERC20, c.skiaAccountFactory]`; Leg C
  generation proofs per the table above.
- **Repair riding this wave:** PR #39 (757cb16) introduced a TypeScript
  syntax error in `deploy-contracts.ts` (`.map((k, , ) => …)` — double
  elision) that made the deploy script unparseable by bun. Fixed here; the
  script now builds again.

## BROADCAST HOLD (order)

The chain-130 operator broadcast sequence (merge → pull → deploy → verify →
fund → 0-bps desk run → receipts → Gate B triage) is ON HOLD until every
pre-mainnet gate below is green. No broadcast may start from a pre-fix
artifact generation.

1. This PR merged to main.
2. `cd contracts && forge build && forge test` on the operator machine —
   43 tests green (5 suites) including both SPSEC batteries.
3. `bun scripts/predict-create2.ts --verify-only …` — gate PASS on the
   post-fix build (generation proofs prove no stale artifact).
4. Testnet redeploy wave (1301) for the SPSEC generation + repin registry:
   record the new on-chain pins into
   `deployments/known-answers/` (next baseline) so Leg B returns to strict
   re-derivation; parity evidence re-run (verifierVersion/anchorBlock/P10
   posture unchanged, artifacts re-pinned).
5. NETWORKS/unichain-mainnet entry re-confirmed on merged main (PR #39
   content) — done: entry landed and merged 2026-12-23 04:34Z.
6. Then, and only then, resume the operator sequence from `merge → pull`.

## Disclosure-response record

- All three findings verified independently against main before any fix.
- Fix + regression batteries (21 new test rows across two batteries) landed
  same-wave; upstream-comparison provenance recorded (F1 was a Skia rewrite
  slip, not an upstream trait).
- Delynith Security's fixed-price full-review quote ($600 USDC) was declined
  for now: the response is open-source fixes + regression batteries +
  provenance record (this file + PROVENANCE.md SPSEC section). Re-evaluate an
  independent audit before un-gating mainnet execution beyond the first
  capped desk run.
