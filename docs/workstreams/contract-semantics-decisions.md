# CONTRACT SEMANTICS DECISIONS — pre-deployment record (SP workstream)

Recorded 2026-12-21, BEFORE the chain-130 broadcast. Sources: the Gemini/Copilot
deep review of the merged SP-07/SP-01/SP-03 work — findings 3.1 (SwapERC20 order
nonces) and 3.2 (SkiaAccount session-policy replacement + `approve()` semantics).
These are CONTRACT-LEVEL findings: they change what the deployed bytecode does,
not how the app calls it.

Why this record exists before Gate A: under the deterministic topology, changing
any of these semantics AFTER broadcast means a NEW deployment at NEW addresses
(new salts / new initCodeHash → new predicted manifest → new review) — never an
upgrade in place. The 130 broadcast is the FIRST v4-generation deployment (legC:
no on-chain precedent), so whatever semantics ship in the v4 artifacts are
permanent at those addresses. Deciding them in writing now is the last cheap
opportunity to get them right.

Cross-references (not restated here): the deploy-script broadcast gates (b)/(c)/(d)
landed on `sp07/deploy-mock-filter` (scripts/deploy-contracts.ts); the
`amountOutMinimum` dust edge closed in code on `sp03/min-out-floor`
(src/lib/server/poros/execute.ts); the custody-disclosure trim + the label below
landed on `docs/custody-trim`.

---

## §1 SwapERC20 order-nonce semantics — DECIDED: Design A

**Finding (3.1).** SwapERC20's order-nonce semantics were inherited from the
AirSwap v4 fork WITHOUT an explicit Skia decision. Nonce semantics ARE the
order-flow replay protection: they define who can void an order, when, and what
"replay" means. Whatever they are, they fossilize at broadcast.

**Decision — Design A: maker-scoped, individually consumable,
maker-controlled cancellation.**

1. **Maker-scoped.** The nonce space is per maker (`nonce[maker][nonce]`). Two
   makers can independently sign orders carrying the same nonce; a nonce
   consumed by maker A never constrains maker B. This matches the audited
   AirSwap v4 lineage (per-party nonce maps) and keeps the fork delta minimal —
   the fork's audit surface stays the upstream surface.
2. **Individually consumable.** Every order binds EXACTLY ONE declared nonce,
   consumed atomically by the swap that fills it. No nonce buckets, no
   incrementing-sequence mode, no "any-nonce-below-watermark" fast path on the
   settlement lane. One fill burns one nonce; a second fill of the same order
   reverts.
3. **Maker-controlled cancellation.** Only the maker (or the maker's authorized
   session key per the account-stack policy) cancels: explicit
   `cancel(nonces[])` for named orders, and the upstream bulk `cancelUpTo`
   watermark retained but maker-only like every other authorization lane. No
   sender-side or relayer-side cancellation exists.

**Rejected alternative — recorded so it stays rejected:** Design B, a global
monotonic sequence nonce (permit-style "current nonce" model). Rejected because
(a) it serializes concurrent orders per maker — a desk filling parallel orders
must pre-agree on ordering or collide on-chain; (b) it moves the fork away from
the audited lineage it inherits; (c) "cancel one stale order without voiding
later signed ones" becomes impossible.

**Consequences that are part of the decision (not incidental):**
- A consumed nonce stays consumed forever, INCLUDING after the order's deadline
  passes. Deadline expiry does NOT revive an order; the maker re-signs at a
  fresh nonce. This kills the expiry-replay shape: sign, let expire, re-present
  the same signature under later market conditions.
- Replay protection is per (maker, nonce) on one axis and the EIP-712 domain
  (name, version, chainId, verifyingContract) on the other; cross-chain replay
  is refused by the domain, never by the nonce map.
- §5-A tests are the acceptance floor for this decision before Gate A completes.

## §2 SkiaAccount session-policy replacement — SPEC'd: policy generations

**Finding (3.2a).** Session policies live in nested mappings keyed by keyHash
(per-key target/selector allowlists, per-token caps). Replacing a policy does
NOT clear the nested mappings: entries from the replaced policy remain readable
in storage, so "replace" can silently fail — a stale allowlist entry or cap from
the old policy can survive a rotation and keep authorizing under the same
keyHash.

**Decision — policy generations (epochs), lazily invalidated:**
- Every account carries a monotonically increasing `policyGeneration` counter
  PER keyHash (uint256). Every policy write for that keyHash — replace, revoke,
  retarget — bumps it.
- Every nested-mapping entry records the generation it was written under; the
  authorization path consults an entry ONLY when its generation equals the
  CURRENT generation for that keyHash. Stale-generation entries are ignored at
  read time (lazy invalidation) — replacement never pays to iterate-and-zero
  the old entries.
- Replacement writes the new entries at the new generation; the old
  generation's entries become permanently unreadable without being cleared.
  Replacement cost is therefore independent of the old policy's size.
- The generation bump is OWNER/admin-lane only (account owner directly, or the
  factory admin lane). A session key can never reset or rewind its own policy
  generation — otherwise a compromised session key could restore its own
  superseded policy by re-bumping generations.

**Rejected alternatives — recorded:**
- *Clear-on-replace* (iterate + zero all nested entries for the keyHash):
  unbounded gas — a large allowlist makes replacement impossible, a liveness DoS
  with attacker-influenced iteration depth.
- *One flattened struct with a bounded entry count*: caps policy
  expressiveness (fixed-size allowlist) and still requires index bookkeeping
  that can drift from storage reality.

**Status:** SPEC'd — the shape above is binding for the v4 contract generation.
The exact Solidity implementation + storage-layout change is tracked as a
contract change and MUST land (with the §5-B and §5-C tests) before the
chain-130 broadcast of the v4 SkiaAccountFactory pin. Shipping v4 without the
generation discipline would fossilize the stale-mapping behavior at the
predicted addresses.

## §3 Approval authority — DECIDED: `approve()` is NOT a session-key capability

**Finding (3.2b).** An ERC-20 approval granted by the account is a STANDING
authorization to a spender; the session policy's per-swap bounds (targets,
selectors, caps) do not constrain what that spender can later pull. A session
key that may call `approve()` can mint an unlimited, policy-free allowance to
any address — the policy bound is bypassed without ever submitting a swap.

**Decision:**
- Session keys carry NO approval authority by default: `approve()` (and
  `increaseAllowance`/`decreaseAllowance` and permit-style delegates) are not
  in the session-key selector allowlist, and the boot-default relayer maker
  posture never includes them.
- If a future policy grade explicitly grants approval capability, it is
  constrained ON-CHAIN: the spender MUST be the settlement contract (SwapERC20
  / the pinned router set), and the standing allowance is governed by the same
  per-token cap that governs swaps. Granting approval authority to a
  non-settlement spender is refused at validation time — never merely
  discouraged off-chain.
- The OWNER's own approvals are unaffected (owner authority is absolute by
  design). This decision scopes the SESSION-KEY lane only.

## §4 The precise unaudited label — canonical home

The fork lineage carries prior audits; Skia's additive sections do not. The
bare word "unaudited" is banned from every disclosure surface (topology doc,
manifests, registry notes, READMEs, external summaries); use THIS label,
verbatim:

> Forked from audited upstream (AirSwap SwapERC20 v4; eth-infinitism
> account-abstraction v0.7). Skia's additive sections — session keys,
> sponsorship telemetry, the on-chain sponsorship-policy hook — and all
> wiring/deployment are UNAUDITED.

Wording discipline: never shorten to "unaudited" alone (it overstates — the
audited lineage is real), never to "audited" alone (it understates — the
additive sections are not). The custody-disclosure trim (`docs/custody-trim`)
applied this label to the topology doc, the predicted manifest, and its
generator; this section is the canonical home and the arbiter of the wording.

## §5 Adversarial test list — the acceptance floor before Gate A completes

Every row is a test that must exist and pass against the deployed semantics.
The list is the floor, not the ceiling.

**A. SwapERC20 nonce semantics (Design A):**
1. Same nonce, different makers, both orders valid → both swaps succeed
   (maker scoping).
2. Same nonce, same maker, twice → second swap reverts (single consumption).
3. `cancel(nonces[i])` then swap with that nonce → reverts.
4. Swap first, cancel afterward → cancel of a consumed nonce reverts or
   no-ops, and the re-presented order still reverts (consumption is permanent).
5. `cancelUpTo(watermark)` voids all unconsumed nonces ≤ watermark;
   already-consumed nonces stay consumed; a non-maker caller reverts.
6. Expired-deadline order: the swap reverts AND the nonce REMAINS consumed —
   re-signing identical order fields at the same nonce with a fresh deadline
   still reverts (no expiry-revival).
7. Cross-domain replay: the same signature against a different chainId / name /
   verifyingContract fails (EIP-712 domain axis, not the nonce map).
8. Sender/relayer-side cancellation attempt → reverts (no such lane).

**B. SkiaAccount policy generations:**
1. Replace policy for keyHash → a target present only in the OLD policy is
   REFUSED immediately after replacement (stale entry ignored via generation
   check).
2. Replace policy, re-grant the same target with a SMALLER cap → the smaller
   cap binds; no stale larger-cap read survives.
3. A session key attempting to bump/rewind its own policy generation → reverts
   (owner/admin-lane only).
4. An op validated at generation N that reaches execution after a bump to N+1
   → refused (generation read at execution time, not cached across the
   entrypoint call).
5. Replace a LARGE allowlist → gas cost is independent of old-policy size
   (lazy invalidation; no iterate-and-zero).
6. Owner retargets defaultMaker / rotates keys → the boot-posture change takes
   effect only via a generation bump; no mixed-generation reads.

**C. Approval authority:**
1. Session key calls `approve(arbitrary spender)` → refused (selector not
   allowlisted).
2. Future explicit grade: `approve(spender ≠ settlement)` → refused at
   validation even when the grade nominally allows approvals.
3. Future explicit grade: `approve(settlement, amount)` → succeeds and the
   per-token cap accounts for the standing allowance.
4. Owner approvals remain unrestricted (authority boundary check).

## §6 Status + gate mapping

| Item | Status | Blocks |
|---|---|---|
| §1 SwapERC20 nonce Design A | DECIDED (this record) | 130 broadcast — semantics stated pre-deployment; §5-A tests |
| §2 SkiaAccount policy generations | SPEC'd (shape binding; implementation tracked) | 130 broadcast of the v4 SkiaAccountFactory pin; §5-B tests |
| §3 Approval authority | DECIDED (default posture) | §5-C tests; any future approval-granting grade |
| §4 precise unaudited label | DECIDED (canonical home) | every disclosure surface |
| `amountOutMinimum` dust edge | CLOSED in code | `sp03/min-out-floor` (positivity throw after Step 4.5) |
| Deploy-script gates (b)/(c)/(d) | LANDED | `sp07/deploy-mock-filter` (scripts/deploy-contracts.ts) |

Gate (a) — topology must match the actual offline keys — is PETE-SIDE and is
not affected by this record. The broadcast additionally waits on the probe-v2
run (P10 records universal-proxy presence on 130, the prior for gate (d)).
