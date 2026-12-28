# SPSEC/Morpho F4 wave — settlement token hardening + authority-row refusal (2026-12-25)

Status: IMPLEMENTED (branch `spsec/morpho-r1-token-hardening`, base main @
b5fcc587 — contract sources unchanged since d9d72b5, SwapERC20 blob
05d0ab0) — pre-broadcast hardening; NOT yet redeployed. Provenance: Morpho
governance pre-rollout review of post-SPSEC main + red-team round. Triage
recorded here; both fixes fold into ONE generation cascade so the
broadcast regenerates once, not twice.

## Review round

| # | Finding | Verdict | Severity | Disposition |
|---|---|---|---|---|
| R1 | typed `IERC20.transferFrom` declares `returns (bool)`; zero-return tokens (USDT-class) revert at ABI decode on a SUCCESSFUL transfer | TRUE — atomic revert (nonce rolls back, no partial fill, no fund loss): liveness only | HIGH liveness / 0 funds at risk | F4 `_callBool` wrapper (this wave) |
| R2 | signatures are `ecrecover`-only (EOA makers; no EIP-1271) | TRUE — by design for the launch venue: maker = relayer EOA, taker = SkiaAccount (no signature); contract signers ride `authorizedSigner` delegation | accepted posture | EIP-1271 next generation (F5 roadmap, post-broadcast) |
| E3-ext (red-team) | lane-1 sponsors ANY SwapERC20 calldata incl. `authorizeSigner`/`authorizeSender`; a session key that flips an `authorizedSigner` row mints STANDING signing authority over the account — the exact class E3 removed for approvals | TRUE | HIGH (privilege-escalation class) | E3 extension: account-level unconditional refusal (this wave) |

Upstream cross-check (verified against `airswap/airswap-protocols`
`source/swap-erc20/contracts/SwapERC20.sol`): upstream v4 already uses
`SafeTransferLib` (Solmate) for transfers and `isValidSignatureNow`
(EIP-1271) for signatures — the two Morpho findings are both gaps our
rewrite introduced relative to the audited upstream posture, which is why
R1 adopts the SafeTransferLib semantics exactly and R2 is queued as F5.

## What lands

### 1. F4 — settlement token hardening (contracts/src/SwapERC20.sol)

`_settle()`'s three `transferFrom` sites move from the strict typed
interface (reverts at ABI decode on zero-returndata tokens on SUCCESSFUL
transfers) to a self-contained `_callBool` wrapper (upstream v4's
SafeTransferLib posture, no OpenZeppelin):

    success AND code present AND (returndata empty OR decodes to true)

Behavior matrix:

| token class | pre-fix | post-fix |
|---|---|---|
| bool-returning (standard ERC20 / MockERC20) | settles | IDENTICAL outcomes + revert strings |
| zero-return (USDT-class) | UNSETTLEABLE (typed decode revert) | settles |
| explicit `false`, no revert | fails (`*_TRANSFER_FAILED`) | fails, same reason, nonce survives |
| reverts with own reason | reason bubbles | fails, uniform reason (masked — Solmate/OZ posture) |
| codeless address (misconfigured venue) | fails at decode | fails via code guard (parity kept) |

Every failed fill is ATOMIC: the nonce burn rolls back (E1 §1 — a reverted
fill never consumes). The wrapper is generic over calldata, so future
`approve`-toward-USDT-class call sites inherit the same compatibility.

### 2. E3 extension — authority rows are owner-managed (contracts/src/account/SkiaAccount.sol)

`_sessionCallAllowed` now refuses the settlement contract's AUTHORITY-ROW
selectors UNCONDITIONALLY on the session lane — the refusal beats any
allowlist (deliberate misconfiguration included). Selector denylist
(compile-time keccak; upstream v4 surface included so the deny holds for
any settlement generation that re-syncs to it):

| selector | value | surface |
|---|---|---|
| `authorizeSender(address,bool)` | `0xca4e7337` | shipped settlement |
| `authorizeSigner(address,bool)` | `0x8824aefe` | shipped settlement |
| `authorizeSender(address)` | `0x53755b8f` | upstream v4 shape |
| `authorizeSigner(address)` | `0xbfe51c10` | upstream v4 shape |
| `revokeSender(address)` | `0xab204282` | upstream v4 shape |
| `revokeSigner(address)` | `0xc34b44a0` | upstream v4 shape |

Rationale: `authorizeSigner(attacker, true)` executes with
`msg.sender == this account`, so it writes
`authorizedSigner[account][attacker]` — a STANDING signing authorization
over the account. A delegate so granted signs ANY order as this account,
outside the maker allowlist (WHO) and the per-token caps (HOW MUCH), and
the grant is invisible to `_enforceOrderConstraints` (not swap-shaped
calldata). The revoke variants would let a compromised key disrupt the
owner-configured delegation lanes. Authority rows are OWNER-managed
standing state; the session lane can neither grant nor revoke them.

### 3. Policy triage (deliberately NOT changed)

`SkiaDefaultPolicy` lane-1 still sponsors settlement-targeted calldata
including authority selectors. The policy cannot distinguish owner-signed
from session-key-signed ops; the account boundary is the authority
boundary (session ops are refused there), and owner-signed admin ops (the
documented SkiaAccount-as-maker delegation path) remain sponsorable. The
account-level refusal carries the entire security delta; a policy-side
narrowing would only break owner-sponsored admin ops with zero security
gain.

## Batteries

- `contracts/test/SwapERC20TokenCompatibility.t.sol` — F4 rows 1–4
  (zero-return settle end-to-end incl. fee leg; false-return fail-closed;
  reverting token uniform reason; codeless guard parity).
- `contracts/test/SkiaAccountSettlementAuthorityRefusal.t.sol` — §5-D rows
  D1–D4 (signer family refused under an allow-everything policy; sender
  family ditto; owner grant lands; settlement lane unaffected).

## Generation cascade (Leg C) — refresh checklist

F4 changes SwapERC20 initCode; the E3 extension changes SkiaAccount
initCode (and therefore SkiaAccountFactory initCode, which embeds the
account creationCode). Salt preimages are UNCHANGED (same topology args:
`skia.factory.v1`, `skia.swaperc20.v4.v1`, `skia.accountfactory.v4`,
`skia.paymasterpolicy.v1`, `skia.paymaster.v2`) — every initCodeHash moves,
every predicted address moves. Per
`docs/workstreams/sp08-e1-e4-regeneration-runbook.md` (E4 sequence):

1. `cd contracts && forge build` (solc 0.8.28 / optimizer 200 / paris).
2. Full battery floor: §5-A/B/C + F4 + §5-D — zero failures.
3. `bun scripts/predict-create2.ts` → re-emit
   `deployments/unichain-mainnet.predicted.json` (NEVER hand-edit); commit
   with battery output.
4. 1301 redeploy (fresh generation proof) + SP-01 simulation re-run.
5. SP-07 mainnet parity evidence re-emitted (anchor + sha256 under
   `tool-results/sp07-mainnet-parity/`).
6. SP-07 pre-broadcast preflight consumes the NEW set automatically
   (manifest re-emission = the wiring; any mismatch = zero deployment
   transactions).
7. Wave record + release-notes entry appended at merge.

## Broadcast hold (unchanged)

Step 4 relayer funding — 130 native USDC to `0xaab8…7174` — remains the
ONLY blocker (operator-side). F4 merges BEFORE the redeploy so the cascade
regenerates once.


---

## ADDENDUM 2026-12-28 — fork-the-audited-core upgrade + upstream-surface completion

Operator decision (2026-12-28, after the divergence sweep): fork the audited
core and adapt minimally; audited library primitives (Solady/OZ-class) are a
base we adapt and own. Applied on top of this wave, SAME generation:

1. **F4 upgraded** — the hand-rolled `_callBool` wrapper is replaced by
   Solady's audited `SafeTransferLib.trySafeTransferFrom`, vendored VERBATIM
   (`contracts/src/utils/SafeTransferLib.sol`, blob-verified
   `5b322124c13b6dcd39e4e66495d258dcf53c3d9e`; provenance:
   `contracts/src/utils/PROVENANCE.md`). Same acceptance predicate, same
   leg-specific revert strings — the relayer error taxonomy and this wave's
   battery are unchanged. Audit scope for the primitive: the empty set.
2. **E3-extension surface completed** — upstream v4.3's ACTUAL grant/revoke
   pair, `authorize(address)` (0xb6a5d7de) and `revoke()` (0xb6549f75), joins
   the denylist. The original table carried the v2-era single-argument shapes
   (`authorizeSender(address)`/`authorizeSigner(address)`) but missed the
   functions upstream v4.3 actually ships — the deny now covers any
   settlement generation that re-syncs to the real upstream surface. Battery
   row D5 pins it.
3. **Claim correction** — the "AirSwap v4 domain-compatible" header claim was
   FALSE (different domain `SwapERC20/4`, nested Order typehash, no
   interoperability) and is corrected everywhere to "AirSwap-inspired
   original": contract header, `docs/testnet-deployment.md`, both spec yamls
   (`mvp-spec-v0.4.0.yaml`, `mvp-spec-v0.4.7.yaml`), and the divergence
   ledger's update block. Compatibility is claimed ONLY against the Skia
   relayer (`src/lib/server/order-crypto.ts`); no audit inheritance and no
   AirSwap interop is claimed or implied. The two spec-yaml one-liners are
   applied in the working tree and land via the follow-up docs pass
   (content-API size limits defer them from this commit set).
4. **Policy triage CONFIRMED (unchanged)** — the sweep's defense-in-depth
   suggestion for policy lane-1 was reviewed and REJECTED for exactly the
   reason recorded in §3 above: SkiaDefaultPolicy cannot distinguish
   owner-signed from session-key-signed ops, so a policy-side narrowing would
   break owner-sponsored admin ops with zero security gain. The account
   boundary is the authority boundary.
5. **Battery floor** — 54/54 across 7 suites (§5-A/B/C + §5-D with D5 + the
   F4 battery rows 1–6; new rows 5/6 pin the SENDER-leg and FEE-leg
   false-failure taxonomy strings the relayer maps on).
6. **Funding status at upgrade time (on-chain, 2026-12-28)** — relayer
   `0xaab8…7174` holds 1.144286 native USDC (`0x078D782b…57AD6`, name/symbol/
   decimals verified on-chain) of the 130 target — shortfall 128.86 — plus
   0.0005 ETH gas. Step 4 broadcast HOLD unchanged (operator-side). Probe:
   `python3 scripts/check_relayer_funding.py`.

Cascade consequences UNCHANGED: initCode moves (SwapERC20 + SkiaAccount +
SkiaAccountFactory) → the same Leg C refresh; salt preimages unchanged.

---

## ADDENDUM 2026-12-29 — funding-narrative correction: the "130 target" never existed

Gemini's independent review caught a transcription error that the 2026-12-25
"Broadcast hold" section and addendum item 6 both inherited: the operator's
funding report was "1.144286 USDC on chain 130" — **130 is the CHAIN ID of
Unichain mainnet, NOT a USDC funding target**. The fabricated "shortfall
128.86 → Step 4 HOLD" verdict is WITHDRAWN.

Corrected funding state (live re-probe 2026-12-29, chainId 0x82; token
identity re-verified name=USDC symbol=USDC decimals=6):

- Relayer `0xaab8…7174` holds **1.144286 native Circle USDC**
  (`0x078D782b…57AD6`) + **0.0005 ETH** gas (ample at ~0.0015 gwei).
- The **micro-sized Step 4 desk-run smoke test (0.25–1.00 USDC fills) is
  UNBLOCKED — no top-up required**.
- Larger-fill inventory is a separate operator-side sizing decision gated by
  fill SIZE — not a broadcast blocker.
- `scripts/check_relayer_funding.py` re-gated to the micro smoke-test
  sufficiency check; the synthetic 130-USDC target is gone.

Bookkeeping: the two spec-yaml one-liners deferred by addendum item 3 landed
2026-12-28 via PR #44 (`fix/f4-yaml-claim-corrections`) — that follow-up docs
pass is closed.

Everything else in this record stands untouched: the F4 SafeTransferLib
upgrade, the completed E3 authority-row denylist (incl. upstream
`authorize(address)` 0xb6a5d7de / `revoke()` 0xb6549f75), battery rows 1–6 +
D1–D5, the 54/54 floor, the claim correction, and the post-merge Leg C
cascade refresh (`4e07f04` re-emission + the label follow-ups). The
broadcast runbook carries the matching precondition note.
