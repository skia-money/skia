# Poros F-304 dual-path settle — scoping (chunk 5, part 1)

Date: 2026-12-09. Owner: z.ai build, operator approval pending. Status:
DESIGN-INTENT SCOPING — docs-only; nothing implemented, registered, or on the
wire by this document.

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
  config surface" to scoping; this is the proposal, pending operator
  approval.
- Scope (ground truth + §8): the ceiling gates EXECUTION AUTHORIZATION only,
  never quote issuance — quotes stay honest and un-gated (§8 scope bullet).

## 6. AC-F304-c — execution idempotency (DESIGN INTENT; new AC, cites §7's deferral)

- Recorded here from §7's deferred paragraph as a named acceptance criterion:
  the idempotency key is sha256(sender + recipient + amountInRaw +
  requestId) (SetPay's pattern, §7); one stored execution row per key;
  nonce/receipt reconciliation BEFORE any second attempt; UNKNOWN outcomes
  are resolved by reconciliation, never by re-submission. The invoice lane's
  existing discipline (per-invoice idempotency keys, single-fire reveal —
  §7) is the pattern to mirror.

## 7. Economics — the OPEN decision (recorded, not decided here)

The scoping does NOT decide who fronts venue-side inventory or how the
relayer is repaid on the venue path. The relayer lane's inventory model does
not transfer 1:1 — venue tokens (Circle USDC, WETH) are not Skia mock
inventory, and the two surfaces are disjoint (§4's getPool probe). Two
candidates, both DESIGN INTENT, for the war room / operator:

- (a) relayer-fronts: the operational wallet executes from its own venue
  inventory and is repaid by the caller's tokenIn settlement (mirrors the
  relayer-lane maker role).
- (b) caller-funds-first: the caller's tokenIn lands first (deposit/escrow
  on the venue chain), then the relayer swaps it — no fronted inventory.

No economics code ships until this is decided. AC-F304-a/b/c are
economics-independent: they gate ANY execution path.

## 8. Prerequisites for the live proof (cites §5, §8)

- The funded desk run on 1301 (§5 third bullet) remains the gate: a funded
  relayer operational wallet (venue-side inventory + gas) and SwapRouter02
  allowance provisioning for the executing wallet.
- The MEASURED Unichain cadence — pins §4's thresholds before the first live
  execution (§8's to-be-pinned values, now carrying proposed defaults).
- Smoke path: the poros-probe evidence pack (chunk 3 CLI) at the anchor →
  execute → receipt + reconciliation evidence — extends the §7
  reproducibility claim from quoting to execution.

## 9. Chunk-5 sequencing (ground truth)

Chunk plan (§8): 1 DONE 2026-12-07 (main 6112d41); 2 landed —
poros/anchor-lag-advisory (e5c1e4d + tsc-parity fix 75ac0ab, 2026-12-08);
3 DONE 2026-12-08 (poros/probe-cli @ 7d8acdb); 4 landed — poros/spec-v048,
the v0.4.8 spec round (2026-12-09); 5 = this scoping commit, then the F-304
implementation series that follows it, sequenced only after 1–4 (now
satisfied). The implementation series carries its own commits and change-list
lines per the §8 convention: each chunk = named deliverable + AC ID + commit
+ a change-list line.
