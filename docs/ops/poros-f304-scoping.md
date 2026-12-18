# Poros F-304 dual-path settle — scoping (chunk 5, part 1)

Date: 2026-12-09. Owner: z.ai build. Status:
DESIGN-INTENT SCOPING — docs-only; nothing implemented, registered, or on the
wire by this document. Operator decision recorded 2026-12-10: the §7
economics question is DECIDED and the §5 dust ceiling is APPROVED. §4's
anchor thresholds were PINNED from the measured cadence 2026-12-13 (99
blocks / 45 s — c9c8eda) BEFORE the first live execution. §8's funded desk
run EXECUTED 2026-12-18 — the gate is CLOSED (closure record: §8 below;
evidence: tool-results/poros-desk-run-2026-12-18/, 4af2a2e).

This is the in-repo PRD section for F-304 (chunk-plan item 5, change-list §8:
"scoped separately with its own PRD section"). It scopes the EXECUTION leg —
executing a venue route through the API, i.e. the relayer submits the venue
swap (change-list §5 first bullet) — with AC-F304-a/b as acceptance criteria
(§8). House rules carry over unchanged: additive-only wire (deprecate, never
remove); CLAIM-1 — every declarative sentence either cites ground truth or is
marked design intent. Citations point at
docs/ops/poros-fallback-change-list.md ("§" below) and named source files.

## 1. What F-304 is — and its boundary (ground truth)

- The quote lane is live and spec'd (F-303; spec v0.4.8, poros/spec-v048).
  The execution lane is not: "A fallback quote is executable by the caller
  against the venue directly ...; executing it through the API (relayer
  submits the venue swap) is the F-304 dual-path settle work" (§5 first
  bullet). F-304 builds exactly that API path — nothing else.
- Boundary: commit/reveal is NOT touched. The rail structurally declines
  venue routes today (§5 second bullet; /api/reveal requires a bound
  relayer-signed quote — src/app/api/reveal/route.ts) and F-304 does not
  relax that: venue execution gets its own additive path.
- Contracts: zero new on-chain surface. The venue swap targets the EXISTING
  public SwapRouter02 on 1301 (0xd1AAE39293221B77B0C71fBD6dCb7Ea29Bb5B166,
  §5) — no Skia contract changes.
- Target chain: Unichain (Skia's first mainnet target, §8 preamble) —
  testnet 1301 first, per the §5 funded-desk-run gate.
- Executor authorization boundary (recorded at the 2026-12-10 red-team
  pass): the execute route authenticates the bearer but does NOT bind it
  to the quote — any valid bearer can execute any stored venue-route row
  and direct the output to any recipient. Correct under the F2 economics
  (every wallet is operator-owned) and the concrete reason any third-party
  caller (F3) gates on F-305 plus the external-debtor Phase-2 work (§7) —
  recorded here so the gate has teeth, not just a label.

## 2. Ground truth the executor stands on (cites)

Every stored venue-route quote row already carries (§2, §7; spec v0.4.8
PorosRoute):

- `routeSource: "uniswap-v3"` + the route block: adapter, venueChainId,
  RESOLVED venue-side token addresses, pool, feeTierBps, per-address
  documentation sources — addresses are never invented (docs-sourced, §4).
- `blockNumber`: the anchor (latest-2 at quote start); every probe read is
  pinned to it, and re-running the probes at that block reproduces the
  evidence (SetPay ask #1, §7). scripts/poros-probe.ts (chunk 3) makes that
  literally runnable.
- `degraded` + `probes[]`: degraded: true means the best-pool COMPARISON was
  incomplete — the chosen pool itself is fully verified at the anchor (§7).
- `anchorLagBlocks` (chunk 2, ADVISORY): computed at quote time; the server
  does not gate on it — the executor acts on it (§8 correction paragraph).
- `unsignedIntent` is null and `signerWallet` is the zero address
  (AC-F303-01, §2): there is NO maker signature on a venue route, so
  execution authorization is a NEW problem F-304 owns (§5 below).

## 3. Execution flow (DESIGN INTENT — proposed shape, subject to implementation review)

- One NEW additive endpoint (proposed name `POST /api/poros/execute`;
  commit and reveal untouched). Request: `{ quoteId, recipient, requestId }`.
  Only a stored venue-route row (the `poros: true` payload, §5) is
  acceptable here; relayer-signed quotes are REFUSED — one path per quote
  kind, the mirror of the rail's structural decline.
- Executor steps, in order:
  1. Load the stored row; refuse anything that is not a venue-route row.
  2. AC-F304-a gate (§4): re-read the venue head; refuse ANCHOR_STALE.
  3. AC-F304-b ceiling (§5): authorize the amount; refuse over-ceiling.
  4. AC-F304-c idempotency (§6): a replayed requestId returns the STORED
     outcome — never a re-execution.
  5. Submit SwapRouter02 exact-input on the venue chain from the relayer
     operational key (SKIA_RELAYER_KEY — the same key class that signs the
     layer-info attestations, where a dev key on a public net refuses
     fail-closed).
  6. Reconcile: poll the receipt, store the execution outcome keyed by the
     idempotency key, answer with the route facts + tx hash + evidence pack.
- Transport honesty carries over from §7: an UNKNOWN submission outcome
  (transport fault after submit) is resolved by receipt/nonce
  reconciliation — NEVER by a blind second submission (SetPay's
  double-execution rule; AC-F304-c).

## 4. AC-F304-a implementation shape (DESIGN INTENT)

- At execution: `head` = venue eth_blockNumber; `lagBlocks` = head −
  route.blockNumber; `lagSeconds` = now − quoteCreatedAt (the 90s quote TTL
  and the expiry field are spec'd — QuoteResponse.expiry, spec v0.4.8; when
  a stored row lacks a created-at column, createdAt reconstructs as
  expiry − 90s). When EITHER axis exceeds its per-chain threshold: REFUSE
  with the NEW retryable error `ANCHOR_STALE` (503), naming both readings
  and requiring a re-quote. ANCHOR_STALE registers in error-registry.ts
  (transport group) AT IMPLEMENTATION, per §8 ("subject to the registry
  convention at implementation"); distinct from QUOTE_EXPIRED (wall-clock
  commitment deadline, live), NO_ROUTE (verified absence, live) and
  UPSTREAM_UNREACHABLE (venue UNKNOWN, live) — all §7.
- Wall-clock TTL gate FIRST (hardened at the 2026-12-10 red-team pass):
  row.expiry < now refuses QUOTE_EXPIRED (400 — same code, field and
  re-quote recovery as the commit path) BEFORE the anchor gate. The anchor
  gate's seconds axis is a freshness policy, never a de-facto TTL: with the
  proposed 45s threshold the two coincide, and an operator who later pins a
  looser lagSeconds must not silently legalize expired quotes ("a
  commitment cannot outlive its evidence", §7).
- PROPOSED thresholds (unichain) — to be pinned by the MEASURED cadence at
  the desk run, per §8 ("measured per-chain values are to be pinned at F-304
  scoping, not asserted here"; the relayed ~1s cadence is an ESTIMATE, not a
  measurement):
  - `lagBlocks ≤ 30` AND `lagSeconds ≤ 45`.
  - Rationale: the 90s quote TTL bounds wall-clock drift from above; on a
    ~1s-cadence chain 30 blocks ≈ 30s IF the estimate holds, so the seconds
    axis catches what the block axis over-trusts, and the block axis catches
    reorg-depth risk the clock cannot see. The measured cadence (§8)
    confirms or replaces both numbers BEFORE the first live execution.
- Config surface: one per-venue-chain row in the network config (network.ts
  convention), additive.

## 5. AC-F304-b implementation shape (DESIGN INTENT)

- When the stored `route.degraded` is true, the execution amount must be
  within the FIXED DUST BOUND (§8's recorded decision — a fixed bound, not a
  fraction-of-normal; §8's rationale stands: the residual risk is
  price-optimality, not executability). A NON-degraded quote for the same
  (chain, tokenIn, tokenOut) lifts the ceiling (§8).
- PROPOSED numeric: 10 USD notional equivalent per execution, per
  (chain, tokenIn, tokenOut), computed from the quote's OWN quoted amounts —
  the quote is the on-chain-verifiable price at the anchor, so no second
  price feed is introduced. Config: env surface
  (POROS_DEGRADED_CEILING_USD, default 10) — §8 leaves "numeric value and
  config surface" to scoping; APPROVED by the operator 2026-12-10 as the
  AC-F304-b fixed dust bound — a lane-proving number with its review
  trigger at F3, not a volume setting (§7).
- Scope (ground truth + §8): the ceiling gates EXECUTION AUTHORIZATION only,
  never quote issuance — quotes stay honest and un-gated (§8 scope bullet).
- RECORDED DECISION DUE (2026-12-10 red-team pass; gate: before F3, NOT
  before the desk run): the ceiling lift is PAIR-SCOPED, has NO TTL, and
  scans an arbitrary window (the last 100 rows) — a small clean quote
  anywhere in recent history authorizes a large degraded execution later,
  i.e. degraded evidence riding clean evidence's authorization. Harmless
  for the desk run (operator-owned quotes end to end). Before F3 the
  operator decides: DROP the lift (recommended — per-quote honesty: a
  degraded quote is capped, full stop; uncapped size means executing a
  clean quote of that size), or bind it to amount-and-recency. Either way
  this amends the §8 recorded decision, the CEILING_EXCEEDED when-text and
  its spec rows — recorded in change-list §10 so it cannot stand
  unexamined. Same pass, hygiene debt recorded: usdNotionalFromQuote's
  Number() on decimal strings is float math on a money field (nil at dust
  scale; the house-style fix is integer base-units comparison against a
  base-units-expressed ceiling).

## 6. AC-F304-c — execution idempotency (DESIGN INTENT; new AC, cites §7's deferral)

- Recorded here from §7's deferred paragraph as a named acceptance criterion:
  the idempotency key is sha256(sender + quoteId + recipient + amountInRaw +
  requestId) (SetPay's pattern, §7; hardened at the 2026-12-10 red-team
  pass — the QUOTE is bound into the preimage, so a reused requestId across
  two quotes names two attempts, and a replay's stored outcome can only
  ever be the presented quote's outcome); one stored execution row per key;
  nonce/receipt reconciliation BEFORE any second attempt; UNKNOWN outcomes
  are resolved by reconciliation, never by re-submission. The invoice lane's
  existing discipline (per-invoice idempotency keys, single-fire reveal —
  §7) is the pattern to mirror.
- Claim-first (hardened at the 2026-12-10 red-team pass — closes the
  check-then-insert race): the execution row is CREATED before submission
  and the unique constraint is the once-only gate; a concurrent same-key
  loser's create conflicts (P2002) and takes the replay path against the
  winner's row — the reveal lane's claim discipline (guarded updateMany,
  SV-2) shaped for a create-gated key. Gates stay ahead of the claim, so a
  refused request burns no idempotency key. A claim that never submits
  (crash before writeContract) answers UNKNOWN forever — never a verified
  negative; the caller re-presents with a NEW requestId.
- Confirmation bar (recorded so no future patch lowers it): RECEIPT-ONLY
  confirmation. An advancing submission nonce is reconciliation evidence
  ("the tx may still land"), never a promotion to confirmed — the nonce
  cannot distinguish our tx from another tx by the same sender.

## 7. Economics — DECIDED (operator decision recorded 2026-12-10)

The scoping originally left who fronts venue-side inventory and how the
relayer is repaid OPEN; the relayer lane's inventory model does not
transfer 1:1 — venue tokens (Circle USDC, WETH) are not Skia mock
inventory, and the two surfaces are disjoint (§4's getPool probe). The
operator decided 2026-12-10; the decision is recorded here in the
war-room framing, with the two scoped candidates kept for the record:

- (a) relayer-fronts: the operational wallet executes from its own venue
  inventory and is repaid by the caller's tokenIn settlement (mirrors the
  relayer-lane maker role).
- (b) caller-funds-first: the caller's tokenIn lands first (deposit/escrow
  on the venue chain), then the relayer swaps it — no fronted inventory.

The decision:

- Mechanism: (a) — relayer fronts, caller repays — recorded per the
  war-room framing as (c)-implemented-as-(a): the MECHANISM is (a); the
  POLICY is the cap — the desk float is a sized, loss-limited position,
  and the ceiling is the policy, not an adjective on the mechanism.
- Ground truth for the mechanism choice: chunk 5 part 2 (PR #5, e87ebf1)
  already implemented the pre-flight that matches (a) — venue-side
  inventory + SwapRouter02 allowance are checked BEFORE any signature and
  refuse RELAYER_INVENTORY when unprovisioned; never sign blind
  (src/lib/server/poros/execute.ts). Caller-funds-first (b) is REJECTED
  for this round: it needs a new pre-flight (a caller deposit/escrow
  confirmation leg) that exists nowhere in the tree.
- Ceiling: 10 USD (the POROS_DEGRADED_CEILING_USD default,
  src/lib/server/poros/execute.ts) is APPROVED explicitly as the
  AC-F304-b fixed dust bound (§5) — a lane-proving number, NOT a volume
  setting. Review trigger: F3, the first third-party caller — the number
  is re-approved in that context, so the default cannot become policy by
  silence (approved-once-and-never-revisited is the same fossilization
  with better paperwork).
- Repayment leg: named chunk F-305, scoped to the invoice family (DESIGN
  INTENT; its own PRD section when it opens, per the F-304 convention).
  The venue swap creates a debt and the invoice family already records
  debts: issue_invoice at venue-execution time creates the receivable;
  acknowledge_invoice is the credit moment; pay_invoice settles through
  the existing rail. SetPay's subscription-instalment shape, inverted —
  the first real receivable on the books, born from a real trade.
  - BOTH GATES (recorded so F-305 cannot be misread as unlocking F3 by
    itself): desk-run repayment works WITHIN the current role law — the
    creditor must be the desk relayer (settleInvoiceSwap refuses 403
    INVOICE_PARTY_MISMATCH otherwise:
    src/lib/server/chain/settlement.ts, "the invoice lane settles
    desk-issued claims..."), and the debtor signs the payment Order
    against the server-custodial TESTNET key that grants the allowance
    leg (src/app/api/reveal/route.ts; the custodial-key/signer assertion
    in settlement.ts). Third-party repayment inherits the EXTERNAL-DEBTOR
    Phase-2 gate ("external debtors settle by executing their own orders
    — Phase 2", src/app/api/reveal/route.ts). F-305 plus the
    external-debtor Phase-2 gate TOGETHER form the hard gate for any
    third-party caller (F3); neither alone unlocks it.
  - Ordering (a design choice inside F-305, recorded so the F3 shape does
    not default to issue-after-execute): the DESK RUN issues the invoice
    at execution — the claim is born with the receipt it cites. For F3,
    the credit moment moves EARLIER: the caller acknowledges the
    obligation BEFORE execution — the desk fronts against a signed
    claim, not against goodwill.
- Permit2 pull-first: LOGGED as a Phase-2 evaluation item, not decided.
  Float-first ships now. The provenance objection is NOT that Permit2 is
  bad (SetPay uses it well) — a pull-first design puts a Skia contract in
  the custody path, which re-labels the affected routes' executor
  classification from contract-direct to skia-desk, and the capital
  dossier gates skia-desk routes on the economics-audit inventory section
  (docs/economics-audit.md). If adopted, the affected routes re-label to
  skia-desk and inherit that gate. Recorded here pre-emptively so it
  cannot be re-litigated as new.

Economics-independence stands: AC-F304-a/b/c gate ANY execution path, and
no economics code ships beyond what chunk 5 part 2 already gates
(inventory pre-flight + ceiling). F-305 is the only new surface this
decision names — scoped, not built.

## 8. Prerequisites for the live proof (cites §5, §8)

- The funded desk run on 1301 (§5 third bullet) remains the gate: a funded
  relayer operational wallet (venue-side inventory + gas) and SwapRouter02
  allowance provisioning for the executing wallet.
- The MEASURED Unichain cadence — pins §4's thresholds before the first live
  execution (§8's to-be-pinned values, now carrying proposed defaults).
- Smoke path: the poros-probe evidence pack (chunk 3 CLI) at the anchor →
  execute → receipt + reconciliation evidence — extends the §7
  reproducibility claim from quoting to execution.
- GATE CLOSED (2026-12-18): the live proof ran end to end and its evidence
  is archived (tool-results/poros-desk-run-2026-12-18/, PR #15, 4af2a2e).
  Quote qt_858ec988c5ab0847 (anchor 70704668, 100bps pool, degraded=false)
  → probe cross-check reproduced the evidence at the anchor (head =
  anchor + 1 block: the measured ~1s cadence, not staleness) → execute
  px_d89e4de052eaa636 → tx
  0xf8e780c30cd53eefb84fb77317a8b1254d6907b2592b086bd469560bb785657b
  confirmed at block 70704675 under the AC-F304-a gate (lagBlocks 2/99,
  lagSeconds 1/45); AC-F304-b never engaged (degraded=false, 5 USDC below
  the 10-USD bound); AC-F304-c replayed the stored outcome verbatim (200
  replayed:true, same executeId, same txHash). The receipt was
  INDEPENDENTLY decoded at the venue RPC for the §11 review — zero
  discrepancies against the archived pack. Battery outcomes recorded per
  runbook §10 (change-list §10): S1 contract-MATCHED on the 2026-12-17
  runs with the instrument corrected receipt-first (5bf8c463); S2–S4 NOT
  YET RUN, recorded honestly as standing drills. Standing captures: the
  fixed-harness battery re-run and the fly single-instance evidence
  (change-list §10). §11 posture: Phase 2 planning may OPEN; the key
  ceremony stays LOCKED; F3 still gates on F-305 + external-debtor
  Phase-2 TOGETHER; amountOutMinimum stays 0n.

## 9. Chunk-5 sequencing (ground truth)

Chunk plan (§8): 1 DONE 2026-12-07 (main 6112d41); 2 landed —
poros/anchor-lag-advisory (e5c1e4d + tsc-parity fix 75ac0ab, 2026-12-08);
3 DONE 2026-12-08 (poros/probe-cli @ 7d8acdb); 4 landed — poros/spec-v048,
the v0.4.8 spec round (2026-12-09); 5 = this scoping commit, then the F-304
implementation series that follows it, sequenced only after 1–4 (now
satisfied). The implementation series carries its own commits and change-list
lines per the §8 convention: each chunk = named deliverable + AC ID + commit
+ a change-list line.
