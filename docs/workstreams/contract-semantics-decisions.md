# CONTRACT SEMANTICS DECISIONS — pre-deployment record (SP workstream)

Recorded 2026-12-21, BEFORE the chain-130 broadcast. Amended 2026-12-21
(round-two review; amendments marked **[round-two]**). Amended 2026-12-23
(§7 fee economics appended — the economics decision + qwen/gemini review).
Sources: the
Gemini/Copilot deep review of the merged SP-07/SP-01/SP-03 work — findings 3.1
(SwapERC20 order nonces) and 3.2 (SkiaAccount session-policy replacement +
`approve()` semantics). These are CONTRACT-LEVEL findings: they change what
the deployed bytecode does, not how the app calls it.

Why this record exists before Gate A: under the deterministic topology, changing
any of these semantics AFTER broadcast means a NEW deployment at NEW addresses
(new salts / new initCodeHash → new predicted manifest → new review) — never an
upgrade in place. The 130 broadcast is the FIRST v4-generation deployment (legC:
no on-chain precedent), so whatever semantics ship in the v4 artifacts are
permanent at those addresses. Deciding them in writing now is the last cheap
opportunity to get them right.

**[round-two] Decided ≠ implemented.** A decision recorded here is not an
implementation: each contract-level decision below carries an implementation
gate (E1–E4, §6). The mainnet DATE is gated on the CONTRACT WORK reaching
Verified — not on this document existing. E1–E4 are contract work on a
separate branch/PR, deliberately NOT appended to this docs-only record; the
branch structure (one branch vs per-contract branches) is an operator decision
to confirm before any code is cut **[operator decision CONFIRMED 2026-12-21:
ONE branch — `sp08/contract-semantics-v4` — sequential commits; see §6]**.

Cross-references (not restated here): the deploy-script broadcast gates
(b)–(e) landed on `sp07/deploy-mock-filter` (scripts/deploy-contracts.ts;
round-two added gate (e) — verification-evidence acceptance — and the
PRE-BROADCAST half of gate (c), which asserts the complete offline plan
against the SP-01 manifest BEFORE the first irreversible transaction); the
`amountOutMinimum` dust edge closed in code on `sp03/min-out-floor`
(src/lib/server/poros/execute.ts + the pure module `src/lib/server/poros/min-out.ts`
+ the `poros:min-out-regression` battery); the custody-disclosure trim + the
§4 audit disclosure landed on `docs/custody-trim`.

---

## §1 SwapERC20 order-nonce semantics — DECIDED: Design A (implementation gate E1)

**Finding (3.1).** SwapERC20's order-nonce semantics were inherited from the
AirSwap v4 fork WITHOUT an explicit Skia decision. Nonce semantics ARE the
order-flow replay protection: they define who can void an order, when, and what
"replay" means. Whatever they are, they fossilize at broadcast.

**Decision — Design A: maker-scoped, individually consumable,
maker-controlled cancellation.**

1. **Maker-scoped.** The nonce space is per maker (`nonce[maker][nonce]`). Two
   makers can independently sign orders carrying the same nonce; a nonce
   consumed by maker A never constrains maker B. This matches the audited
   AirSwap v4 lineage (per-party nonce maps) and keeps the fork delta minimal.
   **[round-two]** Audit lineage is PROVENANCE, not certification (§4): a
   minimal delta is good engineering; it does NOT mean "the fork's audit
   surface stays the upstream surface" — that phrasing is withdrawn.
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
- **[round-two]** A REVERTED fill does not consume a previously-UNUSED nonce:
  the EVM revert rolls the nonce mutation back with the rest of the state.
  Expiry hardens already-consumed nonces; it never retires unused ones.
  (§5-A tests 6a/6b split the expired-order property accordingly. Permanently
  retiring UNUSED nonces at expiry would be a separate, explicit economic rule
  — NOT adopted in v4; adding it later means a new contract generation, never
  an in-place change.)
- Replay protection is per (maker, nonce) on one axis and the EIP-712 domain
  (name, version, chainId, verifyingContract) on the other; cross-chain replay
  is refused by the domain, never by the nonce map.
- §5-A tests are the acceptance floor for this decision (implementation gate
  E1, §6) before Gate A completes.

**[E1 verification, 2026-12-21 — the verify-first outcome: GAP CONFIRMED, E1
moves initCode.]** The verification pass (E1 protocol: prove Design A from the
shipped source before rewriting) read the deployed SwapERC20 source and found
the fork does NOT implement Design A:

- The shipped nonce map is keyed to the TAKER, not the maker: `nonceBitmap` is
  consulted and burned under `takerWallet` (= `sender.wallet` in `swap()`, the
  caller in `swapAnySender()`), and the cancel lanes (`cancel`, `cancelUpTo`)
  write the CALLER's own bitmap. The fork's docstring records the
  taker-scoping rationale ("one taker cannot grief another by burning nonces")
  — a Skia instantiation choice, not an AirSwap-lineage requirement. The
  earlier "matches the audited AirSwap v4 lineage (per-party nonce maps)"
  sentence described the per-party-map STRUCTURE only: the KEYING (maker vs
  taker) is the instantiation's choice, and Design A pins maker keying.
- Consequences under taker scoping, against §1's three properties: (a) the
  same maker-signed permissionless order (`sender.wallet == 0`) settles ONCE
  PER DISTINCT TAKER — each taker burns their own bitmap row while
  `transferFrom` pulls `signerAmount` (+ fee) from the maker EVERY time, so a
  bad-priced order can be re-filled by different taker addresses until the
  maker's balance or allowance drains — the exact "individually consumable"
  violation, and a real drain, not a hypothetical; (b) `cancel()`/`cancelUpTo()`
  executed by the MAKER write the maker's bitmap — which fills never consult
  under taker keying — so maker-controlled cancellation does not exist; the
  only working cancellation lane is taker-side, contradicting §1.3 outright.
- Per the E1 protocol ("only if a semantic gap appears does it move
  initCode"): the gap appeared — E1 RE-KEYS the nonce map to the maker
  (`nonceUsed(maker, nonce)` in `_settle`), re-shapes cancellation to
  `cancel(nonces[])` + the `cancelUpTo` watermark acting on the caller's own
  (maker-keyed) space, and adds the §5-A battery. **[E1 implementation]**
  Landed on `sp08/contract-semantics-v4` (commit `b67bdafb` + battery
  `4bd81dc`); SwapERC20 initCode moved → E4 regeneration triggered.

**[E1 precision on §5-A rows 5 and 8]** Cancellation is enforced by MAP KEYING,
not by a revert: `cancel`/`cancelUpTo` act on the CALLER's own nonce space
(there is no maker registry a revert could check against), and because fills
consult only the MAKER's space, a non-maker caller cannot void any maker's
orders — the caller's writes land in their own (otherwise unused) space. Row 5's
"a non-maker caller reverts" and row 8's "reverts" are therefore corrected to
the effect-based requirement both rows were protecting: a non-maker's
cancellation attempt MUST NOT affect any maker's orders (the maker's order
still fills afterward); whether the caller's self-space write succeeds is
immaterial. §5-A rows 5/8 below are updated to match.

## §2 SkiaAccount session-policy replacement — DECIDED: policy generations (implementation gate E2)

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

**[round-two] Additions (binding — part of the same decision):**
- **Authorization↔generation binding.** The policy generation an operation was
  authorized under MUST be bound into the signed authorization (the generation
  rides the signed payload — the EIP-712 userOpHash construction or the
  equivalent signed structure), and the binding is checked at BOTH boundaries:
  validation AND execution. A generation read only at validation time can be
  raced by a rotation between validation and execution — a stale-generation
  authorization that slips past validation must still be refused at execution
  (§5-B test 7). Authorization validated at generation N executes ONLY under
  generation N.
- **Spending counters are cumulative across generations.** A generation bump is
  a ROTATION, never a budget refill: per-token/per-key spending counters
  persist across generation changes and are reset ONLY by an explicit, separate
  owner action. A counter at its cap stays at its cap across a rotation
  (§5-B test 8). Otherwise a compromised session key could mint itself a fresh
  budget by triggering a policy rotation.
- **Factory administrative authority is bounded.** The factory's admin lane
  over an account is INITIALIZATION-time authority: it wires the boot-default
  maker and performs initialization-time policy setup. AFTER initialization,
  policy mutation is OWNER-authorized only. Any post-initialization factory
  exception must be explicitly enumerated in the contract, documented here, and
  reviewed as its own change — an implicit "the factory can also rewrite
  policies later" lane would answer the sovereignty question the wrong way: a
  platform that can silently rewrite its users' authorization policy is not
  sovereign infrastructure.

**Rejected alternatives — recorded:**
- *Clear-on-replace* (iterate + zero all nested entries for the keyHash):
  unbounded gas — a large allowlist makes replacement impossible, a liveness DoS
  with attacker-influenced iteration depth.
- *One flattened struct with a bounded entry count*: caps policy
  expressiveness (fixed-size allowlist) and still requires index bookkeeping
  that can drift from storage reality.

**Status (implementation gate E2, §6):** the shape above PLUS the round-two
additions are binding for the v4 contract generation. The exact Solidity
implementation + storage-layout change MUST land (with the §5-B tests) before
the chain-130 broadcast of the v4 SkiaAccountFactory pin. Shipping v4 without
the generation discipline — or with a validation-only generation read, or with
a counter-resetting rotations — would fossilize the flawed behavior at the
predicted addresses. **[E2 implementation note]** Landed on
`sp08/contract-semantics-v4` (commits `9a64196` + `c42e5ad` + battery
`88521a2c`). The `policyGeneration` counter is implemented as PER-GROUP
counters (targets+selectors / makers / budgets) so a sequential owner
configuration flow (policy → makers → caps) does not have each write
invalidate the previous group's rows at read time; the AUTHORIZATION BINDING
covers the WHOLE tuple (all group counters + the account-level boot-posture
epoch), so every observable invariant in §5-B holds exactly — any write for
the key in ANY group, plus any boot-posture retarget, invalidates in-flight
authorizations at both boundaries. The binding is realized as the doc's
"equivalent signed structure": the session signature binds the KEY (recovery);
the account binds the GENERATION TUPLE state-side at validation and re-verifies
it at the execution boundary (`STALE_SESSION_GENERATION`) — putting the tuple
INSIDE the signed digest is impossible without knowing the signer before
recovery. Factory authority: verified BOUNDED structurally (the only lane into
accounts is `createAccount()` initialization; no post-init factory lane
exists) and now documented in the factory natspec.

## §3 Approval authority — DECIDED: `approve()` is NOT a session-key capability (implementation gate E3)

**Finding (3.2b).** An ERC-20 approval granted by the account is a STANDING
authorization to a spender; the session policy's per-swap bounds (targets,
selectors, caps) do not constrain what that spender can later pull. A session
key that may call `approve()` can mint an unlimited, policy-free allowance to
any address — the policy bound is bypassed without ever submitting a swap.

**Decision (round-two amendments applied):**
- Session keys carry NO approval authority — **[round-two] UNCONDITIONAL in the
  first mainnet generation** ("by default" removed: a default implies an
  overridable posture; this is a hard restriction): `approve()` (and
  `increaseAllowance`/`decreaseAllowance` and permit-style delegates) are not
  in the session-key selector allowlist, and the boot-default relayer maker
  posture never includes them.
- If a FUTURE policy grade explicitly grants approval capability, it is
  constrained ON-CHAIN and **[round-two] the allowlist remains
  target-and-selector PAIRED — never a bare target allowlist**: the spender
  MUST be the settlement contract (SwapERC20 / the pinned router set) via an
  explicit `(spender, approve-selector)` allowlist entry, the standing
  allowance is governed by the same per-token cap that governs swaps, and the
  grade is a separate reviewed contract-generation change (never shipped as a
  silent capability). Granting approval authority to a non-settlement spender
  is refused at validation time — never merely discouraged off-chain.
  **[E1-verified precision on the pairing words]** The SHIPPED session
  mechanism enforces INDEPENDENT `target` and `selector` allowlists — the
  effective permission is their CROSS-PRODUCT
  (`sessionTargetAllowed[key][target] && sessionSelectorAllowed[key][selector]`),
  not a paired-entry table — plus the round-one approval-drain guard (the
  approve-call's spender argument must itself be an allowlisted target). In
  the approval lane the spender IS the approve call's `target`, so
  "(spender, selector)" and "(target, selector)" name the same axis; the
  inaccurate part is the word "paired" describing the shipped mechanism — it
  is NOT paired today. The paired-table requirement is a requirement ON THE
  FUTURE GRADE (an upgrade from cross-product to explicit pairs), not a
  description of the shipped code. **[E3 implementation]** Landed on
  `sp08/contract-semantics-v4` (commit `0bbcce4` + battery `143891b4`): the
  session lane refuses `approve`/`increaseAllowance`/`setApprovalForAll`
  UNCONDITIONALLY — even under a policy that deliberately allowlists the
  approve selector AND the settlement spender (§5-C tests 1/2 pin this) — so
  no allowlist shape can grant approval capability in the shipped v4
  generation, and the pairing question is deferred entirely to a future grade.
- The OWNER's own approvals are unaffected (owner authority is absolute by
  design). This decision scopes the SESSION-KEY lane only.

## §4 The audit disclosure — canonical home (round-two: wording replaced)

**[round-two]** The fork lineage carries prior audits; Skia's additive sections
do not. Audit lineage is PROVENANCE, NOT CERTIFICATION: upstream audits cover
upstream code — they do not certify Skia's modifications, their integration, or
the resulting deployed composition. The bare word "unaudited" is banned from
every disclosure surface (topology doc, manifests, registry notes, READMEs,
external summaries); use THIS disclosure, verbatim:

> Skia derives components from previously audited upstream implementations of
> AirSwap and eth-infinitism account abstraction. Skia-specific modifications,
> their integration and the resulting deployed system have not yet received an
> independent security audit.

Wording discipline: never shorten to "unaudited" alone (it overstates — the
audited lineage is real), never to "audited" alone (it understates — the
additive sections are not), and never to the withdrawn round-one label
("forked from audited upstream ... while Skia's additive sections ... are
unaudited" — it implied the upstream audits cover the delta). The
custody-disclosure trim (`docs/custody-trim`) applies this disclosure to the
topology doc, the predicted manifest, and its generator; this section is the
canonical home and the arbiter of the wording. Reference-portal and
grant-documentation surfaces are operator-side and must carry the same
sentence verbatim.

## §5 Adversarial test list — the acceptance floor before Gate A completes

Every row is a test that must exist and pass against the deployed semantics.
The list is the floor, not the ceiling.

**A. SwapERC20 nonce semantics (Design A) — gate E1:**
1. Same nonce, different makers, both orders valid → both swaps succeed
   (maker scoping).
2. Same nonce, same maker, twice → second swap reverts (single consumption).
3. `cancel(nonces[i])` then swap with that nonce → reverts.
4. Swap first, cancel afterward → cancel of a consumed nonce reverts or
   no-ops, and the re-presented order still reverts (consumption is permanent).
5. `cancelUpTo(watermark)` voids all unconsumed nonces ≤ watermark in the
   CALLER's own (maker-keyed) space; already-consumed nonces stay consumed.
   **[E1 precision]** a non-maker caller's cancelUpTo writes only the CALLER's
   own nonce space and cannot void any maker's orders — the maker's orders
   still fill (map keying is the enforcement; there is no maker registry to
   revert against).
6. **[round-two — split into 6a/6b]**
   6a. Expired-deadline order whose nonce was NEVER consumed: the swap reverts
       AND the nonce REMAINS USABLE — re-presenting at the same nonce with a
       fresh deadline succeeds (the revert rolls the nonce mutation back; a
       failed fill does not strand the nonce).
   6b. A nonce that WAS consumed (or cancelled): stays permanently invalid —
       expiry does not revive it; re-signing identical order fields at the same
       nonce with a fresh deadline still reverts (no expiry-replay).
7. Cross-domain replay: the same signature against a different chainId / name /
   verifyingContract fails (EIP-712 domain axis, not the nonce map).
8. Sender/relayer-side cancellation attempt → **[E1 precision]** cannot affect
   any maker's orders (the attempt writes only the caller's own nonce space;
   the maker's order still fills afterward) — no sender-side or
   relayer-side cancellation lane exists.

**B. SkiaAccount policy generations — gate E2:**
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
7. **[round-two]** Authorization binding: an authorization SIGNED while the
   generation was N (the generation is bound into the signed payload) that
   reaches execution after a bump to N+1 → REFUSED at the execution boundary
   even though the signature itself is valid — the binding is checked at BOTH
   validation and execution.
8. **[round-two]** Counter persistence: a per-token counter at its cap is NOT
   reset by a generation bump — rotation ≠ budget refill; the counter resets
   only via an explicit, separate owner action.

**C. Approval authority — gate E3:**
1. Session key calls `approve(arbitrary spender)` → refused (selector not
   allowlisted) — **[round-two] unconditional in v4; no policy grade reachable
   from the shipped artifacts grants it.**
2. Future explicit grade: `approve(spender ≠ settlement)` → refused at
   validation even when the grade nominally allows approvals.
3. **[round-two]** Future explicit grade: `approve(settlement, amount)` →
   succeeds ONLY under an explicit `(spender, approve-selector)` PAIRED
   allowlist entry (never a bare target allowlist) and the per-token cap
   accounts for the standing allowance.
4. Owner approvals remain unrestricted (authority boundary check).

## §6 Status + gate mapping (round-two: implementation gates E1–E4)

**[round-two]** Decided ≠ implemented: each contract-level decision is an
implementation blocker with the state machine Decided → Implemented →
Verified (adversarial tests pass) → Deployed (baked into the broadcast
artifacts). The chain-130 broadcast DATE is gated on E1–E4 reaching Verified —
this record promises no dates. E1–E3 change initCode, so every initCodeHash and
predicted address moves: E4 re-runs scripts/predict-create2.ts, re-emits the
SP-01 manifest, and the deploy script's pre-broadcast preflight (gate c,
pre-broadcast half) asserts the NEW set before anything broadcasts.

| Item | Gate | Status | Blocks |
|---|---|---|---|
| §1 SwapERC20 nonce Design A | E1 | IMPLEMENTED on `sp08/contract-semantics-v4` (`b67bdafb` — E1 verification CONFIRMED the shipped taker-scoping gap; see §1 [E1 verification]) — Verified pending the §5-A forge battery (E4 runbook) | 130 broadcast of the v4 artifacts; §5-A tests |
| §2 policy generations (+ binding + cumulative counters + bounded factory lane) | E2 | IMPLEMENTED on `sp08/contract-semantics-v4` (`9a64196` + `c42e5ad`; per-group counters + both-boundary binding — see §2 [E2 implementation note]) — Verified pending the §5-B forge battery | 130 broadcast of the v4 SkiaAccountFactory pin; §5-B tests |
| §3 approval authority (unconditional + paired allowlists) | E3 | IMPLEMENTED on `sp08/contract-semantics-v4` (`0bbcce4` — unconditional session-lane refusal; pairing precision recorded in §3) — Verified pending the §5-C forge battery | §5-C tests; any future approval-granting grade |
| §4 audit disclosure | — | DECIDED (round-two wording; applied on `docs/custody-trim`) | every disclosure surface (repo, reference portal, grant docs) |
| §5 adversarial test list (incl. 6a/6b split, B7/B8) | E4 | BATTERIES SOURCE-COMPLETE on `sp08/contract-semantics-v4` (§5-A `4bd81dc`, §5-B `88521a2c`, §5-C `143891b4`) — execution pending the forge environment (E4 runbook) | Gate A completion |
| E4 proof regeneration | E4 | RUNBOOKED — `docs/workstreams/sp08-e1-e4-regeneration-runbook.md` (commit `5b589261`) sequences the batteries + predict-create2 re-emission; initCode changes move every pin | SP-01 manifest re-emission; deploy preflight asserts the new set |
| `amountOutMinimum` dust edge | — | CLOSED in code (round-two: precise 0-bps wording + `poros:min-out-regression` battery) | — |
| Deploy-script gates (b)–(e) | — | LANDED (round-two: pre-broadcast preflight = fail-BEFORE-spend; evidence acceptance (e)) | `sp07/deploy-mock-filter` (scripts/deploy-contracts.ts) |
| §7 fee economics (Phase 1 = no code; Phase 2 wrapper) | — | DECIDED (docs-only record; Phase 2 wrapper = post-desk-run work with its own review cycle) | future wrapper deploy + manifest entry + execute-lane retarget |

Gate (a) — topology must match the actual offline keys — is PETE-SIDE and is
not affected by this record. The broadcast additionally waits on the probe-v2
run (P10 records universal-proxy presence on 130; the deploy script's gate (e)
mechanically requires accepted evidence with a RESOLVED venue identity).

**[round-two]** E1–E4 are CONTRACT work on a separate branch/PR — deliberately
NOT appended to this docs-only record. **[operator decision confirmed
2026-12-21]** They land as ONE branch — `sp08/contract-semantics-v4` — with
SEQUENTIAL commits (E1 verify-first → E2 → E3 → E4), because E2/E3 both change
SkiaAccount: a single branch means ONE initCode regeneration proof, ONE
manifest re-emission, and ONE preflight assertion update instead of three.
E1 ran verify-first per protocol and CONFIRMED A GAP (see §1 [E1
verification]) — it is an initCode change, not a documentation-only pass.
This record stays the arbiter of the semantics those gates implement.

---

## §7 Fee economics — DECIDED: uniform cross-chain two-layer output skim

**[2026-12-23]** Sources: the §7 economics decision (Option A) reviewed by
qwen and gemini; both reviews incorporated. This section is the canonical home
for the fee model. Its placement rules are CONTRACT-LEVEL constraints (they
protect initCode stability — the same asset §1–§3 just regenerated), so they
live in this record, not in an app-level doc.

Basis-point reference: 1 bp = 0.01% — 7 bps = 0.07% ($0.07 per $100 of
executed output); the Phase-2 all-in cap (14 bps) = 0.14%. Market calibration:
consumer wallets and bridge routes commonly take 25–100 bps (e.g. ~25 bps
Rabby, ~100 bps on some bridge aggregators) — the capped Skia stack sits below
half of the low end of that range.

**Decision — ONE canonical model on every mainnet chain (Unichain 130 first,
then Arbitrum, X Layer, Robinhood).** Rationale: byte-identical CREATE2
deployments, no per-chain config drift, one uniform fee update moves every
chain. Two phases — and they are not the same kind of work:

**Phase 1 — chain-130 desk run (now): execution proof only, 0 bps venue fee.**
- The funded desk run is an execution proof: relayer gas + native Circle USDC
  (not test) inventory + the pinned-router approval. No treasury skim on Poros
  venue fallback during proof-of-execution.
- Revenue active during Phase 1: x402 per-call fees + the EXISTING SwapERC20
  7 bps maker-rail protocolFee (treasury) — already in the deployed semantics;
  no new economics code.
- unichain-mainnet.json ships the five-contract set ONLY. The fee wrapper is
  NOT in it. Phase 1 adds no economics code anywhere.

**Phase 2 — canonical mainnet standard (post-desk-run, all chains): Option A,
two-layer explicit output skim, mirroring SwapERC20's maker-rail fee.**
Pinned integers — "enforced on-chain" requires numbers:

| knob | default | hard cap | enforcement |
|---|---|---|---|
| `protocolFeeBps` | 7 | 25 | wrapper setter: `require(new <= 25)` |
| `integratorFeeBps` | 0 | 7 | wrapper setter: `require(new <= 7)` |
| `maxTotalFeeBps` | — | 14 | wrapper: `require(protocolFeeBps + integratorFeeBps <= 14)` |

- The EFFECTIVE all-in ceiling is `maxTotalFeeBps` = 14 (0.14%). The 25
  protocol cap is future headroom only, subordinate to the 14 total until a
  deliberate decision re-pins the total.
- Defaults are setter-configurable WITHIN the caps (so "one uniform fee
  update" is a real lever, not a redeploy). The CAPS are bytecode constants:
  raising a cap means a new wrapper generation (new CREATE2 address, new
  manifest entry), never an in-place change — the same doctrine as §1: what
  fossilizes at broadcast is the BOUND, not the default.

**Placement rules (binding, both rails):**
1. **The integrator fee lives in the settlement/wrapper layer on BOTH rails —
   NEVER inside SwapERC20.** An integrator slot inside SwapERC20 (Order struct
   or function param) mutates its initCodeHash → its CREATE2 address → a full
   manifest re-cascade of the set E1–E4 just regenerated. SwapERC20 keeps its
   7 bps protocolFee → treasury and its stable address, unchanged. Maker rail:
   a wrapper around settlement adds the optional integrator skim. Venue rail:
   the Poros wrapper takes protocol + integrator.
2. **The Poros fee wrapper is a NEW contract surface, not a config flip:**
   separate deployment with its own CREATE2 address, its own manifest entry,
   its own audit/verification, and an execute-lane retarget (the lane targets
   the wrapper instead of SwapRouter02 directly). Phase 2 is real engineering
   — a contract plus an execute-lane change — gated after the desk-run proof,
   with its own review cycle.

**Receipts & disclosure:**
- Every fee-taking fill emits
  `PorosFeeCollected(tokenOut, protocolFeeAmount, treasury,
  integratorFeeAmount, integratorFeeRecipient)` — protocol and integrator
  revenue independently verifiable per receipt.
- Fee disclosed in the quote + the evidence pack; zero hidden spreads or
  quote spoofing; fees are deducted explicitly from the executed `amountOut`.
- **Fee is SEPARATE from slippage:** `amountOutMinimum` stays the user's guard
  from the pinned venue output; the fee is a fixed-bps skim, never a
  positive-slippage skim.

**Rejected alternative — recorded so it stays rejected:** an integrator fee
slot inside SwapERC20 (struct field or function param). Rejected because it
mutates initCodeHash → CREATE2 address → full manifest re-cascade, re-opening
the regeneration this record just closed. Any proposal that silently mutates
SwapERC20's initCode for fee purposes is refused on this section alone.

**Drawer:** Option B (surplus share) is research-drawer only, not a per-chain
variant; it does not graduate without a new decision record.

**Status:** DECIDED. Phase 1 requires no code (true of the shipping artifacts
today). Phase 2 is future contract work with its own gate and does not touch
the v4 five-contract broadcast set — it is not a Gate A blocker.
