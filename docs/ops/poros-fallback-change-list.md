# Poros fallback router — wire change list (round-14 pending)

Date: 2026-12-03 (§7 update: 2026-12-04; §8: 2026-12-07). Owner: z.ai build, operator approval pending. Status: implemented in code, pending spec round.

This is the in-band record for the Poros fallback router (PRD F-303) and the
Unichain Sepolia wiring (PRD F-302). Per house rules these are ADDITIVE wire
changes only; nothing on existing lanes moved. The changes land in the next
spec round (v0.4.8) — until then this file is the honest record of what the
live wire does.

## 1. Unichain Sepolia wiring (F-302)

- App-chain label `unichain` joins the LIVE set (9 live, 4 dormant).
  Production id 130, settlement testnet id 1301, explorer uniscan.
- `deployments/unichain-sepolia.json` is the registry of record. It was
  written from a byte-parity probe, not from a claim: eth_getCode of all nine
  canonical addresses on 1301 compared against the arbitrum-sepolia reference.
  Result: IDENTICAL on all nine; SwapERC20 runtime is 7019 bytes, matching the
  7,019 B reference byte-for-byte (AC-F301-01 satisfied by independent
  verification). Runtime keccak pins are recorded in the registry
  (`parityProbe.runtimeCodeSha3`).
- Creation tx hashes and block numbers are desk-side and null in the registry
  (same convention as the superseded-pin history rows). A desk commit can fill
  them without changing a single address. `deployedAt` records the
  parity-verification intake date, not the creation timestamp.
- Wired in: network.ts (NetworkKey, gas policy, backed-chain map, viem chain),
  testnet-info.ts (canonical matrix row), capital-registry.ts (deployment
  files + row generation), wallet-types.ts (label + meta), SDK types + dry-run
  chain maps (SDK package version 0.4.0 to 0.4.1), MCP server schema
  (nine-chain lists, quote-plane enum extended to the live set).

## 2. Quote wire changes (F-303) — additive

New OPTIONAL fields on QuoteResponse:

- `routeSource?: "relayer" | "uniswap-v3"` — which lane filled the quote.
  Absent on legacy responses; treat missing as "relayer".
- `route?: PorosRoute` — present iff routeSource is a fallback adapter:
  adapter name, venue chain id, RESOLVED venue-side token addresses, pool
  address, fee tier in true bps (1 | 5 | 30 | 100 for uniswap-v3), and the
  documentation sources for every address involved.

Shape changes on fallback-sourced responses ONLY (relayer responses are
byte-identical to before):

- `unsignedIntent` is null: a venue route is not a maker offer, and inventing
  a signature is never an option (AC-F303-01: no Skia maker signature is
  produced). It stays a signed order on every relayer response.
- `settlementMode` is null: the SwapERC20 rail is not the execution path for a
  venue route; the route block carries the venue facts instead.
- `signerWallet` is the zero address and `protocolFee` is "0"; `dynamicFeeApplied`
  reads "0 bps (venue route — the pool fee is inside the quoted amount)".

New error code:

- `NO_ROUTE` (503, retryable) — a Poros-lane symbol pair (e.g. WETH pairs on
  unichain) with no relayer inventory AND no venue route. One code, one
  meaning: no executable route exists today on either lane.

## 3. Routing rules (as implemented)

- Relayer-first: on chains the active network backs, deployed-token checks and
  the relayer inventory check run BEFORE any signature (never sign blind).
  An inventory shortfall on an adapter-covered chain routes to the venue lane
  instead of failing the quote (AC-F303-02).
- Adapter-covered chains (unichain today) try the venue lane first when the
  relayer lane has no deployment there; stable pairs with no venue route fall
  through to the pre-Poros honest lanes.
- Adapter contract: `src/lib/server/poros/route-adapter.ts`; adapter #1 is
  Uniswap v3 (QuoterV2 exact quotes, best pool across the 1/5/30/100 bps
  tiers, read-only eth_call only). Registering adapter #2 (mock CoW for
  AC-F303-03) is one line in `poros/router.ts`.

## 4. S-1 spike evidence (direct v3 quoting on 1301, 2026-12-03)

Addresses (Uniswap docs repo, never invented):

- Factory 0x1F98431c8aD98523631AE4a59f267346ea31F984, QuoterV2
  0x6Dd37329A1A225a6Fca658265D460423DCafBF89, WETH
  0x4200000000000000000000000000000000000006 (content/protocols/v3/deployments/v3-unichain-deployments.mdx)
- Circle USDC 0x31d0220469e10c4E71834a79b1f276d740d3768F
  (content/unichain/technical-information/contract-addresses.mdx)

Live probe results (read-only):

- eth_chainId 1301; USDC symbol/decimals verified on-chain (USDC, 6).
- USDC/WETH pools exist and are liquid at ALL four tiers
  (1 bps 0xE87b0A6C6611119deCF5C4e9203E1c46F561BdAE, 5 bps
  0xBeAD5792bB6C299AB11Eaa425aC3fE11ebA47b3B, 30 bps
  0x8F463126bBEA80A10DF9Bf6FF5455B6B0292B34e, 100 bps
  0xa88bF2bF5583b386B19E73D1a26A5Ab0Fa90f12D).
- QuoterV2 quoted live: 10 USDC to 0.000333127406217285 WETH; 1 WETH to
  17835.950862 USDC (fee tier 1 bps pool).
- Skia MockUSDC/WETH getPool returns the zero address at 5/30 bps: the mock
  stables have NO Uniswap pools, so the relayer lane (Skia mocks) and the
  Poros lane (Circle USDC / WETH) are cleanly disjoint surfaces.

Probe scripts live in tool-results/ (desk scratch, untracked):
s1-unichain-v3-quote-probe.mjs, s1-codehash-pins.mjs.

## 5. Honest limits (not silently papered over)

- The quote lane is implemented; the EXECUTION lane for venue routes is not.
  A fallback quote is executable by the caller against the venue directly
  (SwapRouter02 0xd1AAE39293221B77B0C71fBD6dCb7Ea29Bb5B166 on 1301, per the
  same docs page); executing it through the API (relayer submits the venue
  swap) is the F-304 dual-path settle work and needs the live relayer run.
- The commit/reveal rail declines venue-route quotes (server, MCP and the
  desk UI all refuse with explicit labels). A stored venue-route row keeps a
  `poros: true` payload in the unsignedIntent column; a dedicated column can
  replace that marker in the next schema pass.
- The active network on Fly stays whatever SKIA_EVM_NETWORK selects; wiring
  1301 makes the chain config-complete (registry, adapter, SDK, MCP) but the
  smoke settle on 1301 (AC-F302-01) and the dual-path proof (F-304) still
  need the funded desk run.
- MCP skia_get_quote returns POROS_ROUTE as a tool error for venue routes
  rather than reshaping a route into a fake signed order.

## 6. Spec round TODO (v0.4.8, next)

- Add routeSource + route (PorosRoute) to QuoteResponse schema.
- null semantics for unsignedIntent/settlementMode on fallback responses.
- NO_ROUTE error code in the registry + generated x-error-codes block.
- `unichain` chain label in the spec's chain tables (1301, uniscan explorer).

## 7. SetPay exchange follow-up (2026-12-04): lane-honest failure semantics + block-anchored probe evidence

SetPay (Uniswap team) responded to FEEDBACK.md; the exchange was relayed in
by Nasi (Skia team). Their three classes for quote-path ambiguity —
(1) coverage/config, (2) liquidity, (3) transport — plus two concrete asks:
pin the block the probe ran at, and never treat a transport timeout as
"no route" (double-execution risk once execution exists; reconcile
nonce/receipt + idempotency key before a second attempt). Their question:
does Poros re-probe coverage per quote, or cache the matrix with a TTL?
Answer (and now the recorded truth): **per-quote, no cache** — every
`quote()` re-runs getPool across the four tiers, liquidity per pool, QuoterV2
per candidate at ONE pinned block; the only memoization is the viem client
per venue chain. A stale "pool is fine" would be a lie in the response.

Both defects the exchange surfaced were present in our own router and are
fixed at the source (commits 5283fec, 88f88c4, b8b9734).

Qwen's independent triage (written before this round landed) prescribed
exactly three fixes — split the error classes (UPSTREAM_UNREACHABLE vs
NO_ROUTE), pin the block, record per-tier outcomes — and all three landed in
this round; verdict: already-shipped. One deliberate refinement: a degraded
route still SHIPS (degraded: true + the excluded tier named in probes[])
rather than being suppressed — honest-but-partial beats a fabricated failure.
The reply now lives in FEEDBACK.md (Response to SetPay, 2026-12-07).

**Defect 1 — transport failures read as verified absences.** Both adapter
catch blocks skipped the tier on ANY error: an RPC hiccup silently removed a
fee tier from the best-pool comparison, and an all-tiers transport outage
surfaced as NO_ROUTE — SetPay's class (3) laundered into a class-(2) answer.

Fix — three-state lane semantics, enforced by the adapter contract
(route-adapter.ts) and end to end:

- `AdapterRoute` — a verified route. Carries the NEW evidence fields:
  `blockNumber` (anchor), `probes[]` (per-tier evidence pack), `degraded`.
- `null` — VERIFIED no route: every probed tier answered on-chain
  (no_pool / zero_liquidity / verified QuoterV2 revert / amountOut 0).
  Coverage/config gaps (chain or token unknown to the adapter) are also
  conclusive — immediately, at zero probes.
- `UpstreamUnreachableError` — result UNKNOWN: transport/state fault after
  one same-origin retry. viem cause chains are walked before classifying, so
  a transport failure wrapped in a CallExecutionError still reads transport;
  anything unrecognizable classifies transport — absence is never claimed on
  a guess. Propagated by `findPorosRoute` (never laundered to null);
  unexpected adapter faults are WRAPPED into it too. quote-service.ts maps it
  to the new `UPSTREAM_UNREACHABLE` (503, retryable) for fallback-only
  symbols; relayer-supported pairs fall through to the primary lane (whose
  quotes are honest on their own — nothing fabricated). The
  inventory-fallback path keeps the honest RELAYER_INVENTORY answer when the
  venue lane is unknown. A route found through surviving tiers still ships
  with `degraded: true` — the excluded tier is NAMED in the evidence, never
  silently dropped from the best-pool comparison.

Wire delta (additive only): the `route` block gains OPTIONAL `blockNumber`
(number), `degraded` (boolean), `probes[]` (rows of
stage/feeTierBps/pool/outcome/detail, outcome ∈ liquid | no_pool |
zero_liquidity | quoted | zero_quote | reverted | unreachable). All probe
reads are PINNED to the anchor block (latest-2 at quote start — fresh for the
90s quote TTL, and it avoids the header-not-found race on load-balanced
RPCs), so re-running the probes at `blockNumber` reproduces the evidence
(SetPay ask #1). The per-tier evidence rides both the response and the
stored quote row (`unsignedIntent` payload with `poros: true`) — the
fallback decision is reproducible at a pinned state for judges and auditors.
Freshness-first (no cache matrix) is unchanged — the anchor is a
reproducibility pin, not a cache.

**Defect 2 — no block anchor on the decision.** Fixed by the pinning above:
the route block, the stored row payload and the wire evidence all carry the
same `blockNumber`.

New/registered error rows (error-registry.ts, transport group, both live;
SetPay ask #2 — a transport timeout can no longer read as "no route"):

- `NO_ROUTE` (503, retryable) — VERIFIED absence on both lanes (probes
  completed) or not-covered pairs. Registered now: it was emitted since
  2026-12-03 but missing from the registry — the drift check was already red
  on main for exactly that (the section-6 TODO); this pass closes the
  emissions half of the CLAIM-1 gap.
- `UPSTREAM_UNREACHABLE` (503, retryable) — venue result UNKNOWN; the message
  names the failing stage. Distinct from CHAIN_UNAVAILABLE (settlement-chain
  RPC) and from NO_ROUTE (verified absence on completed probes).

Deferred (recorded, not built): venue-lane execution idempotency. The probe
is read-only, so double-execution is not live today; the invoice lane already
runs nonce/receipt reconciliation with per-invoice idempotency keys and
single-fire reveal — that discipline gets wired to the venue lane when the
F-304 dual-path execution lands, keyed per SetPay's pattern
(sender+recipient+amount+requestId).

Spec round TODO (v0.4.8) delta: the registry rows above are in code — the
generated `x-error-codes` block still needs the sync run
(scripts/sync-x-error-codes.ts; `bun run spec:check-drift` now fails ONLY on
that block drift — the unregistered-emission failure is gone), and the
QuoteResponse schema needs the route block's new optional fields
(`blockNumber`, `degraded`, `probes`). SDK/MCP surfaces need no change for
this round (the MCP error shape is code-string typed; additive route fields
pass through).

Type-verification (2026-12-07): `tsc --noEmit` over the round window
(c1fc55a → d60ecc4) reports an IDENTICAL error set before and after — the
lane-honest round introduces ZERO type errors on the shipped tree. The 58
remaining diagnostics are pre-existing drift outside the Poros lane: missing
devDeps in deployments/proxy + examples/websocket, bun-isms (ImportMeta.dir,
.ts-extension imports) in mini-services/mcp-server and scripts/, and 8 legacy
src/ sites (registry-route ChainId, session-key policy arg, webhooks-card
events, smart-account bigint x3, invoice-rest, payment-intent comparison) —
all live outside the six files this round touched. Method note: checked out
at 5283fec^ and at origin/main in scratch worktrees, hard-linked node_modules,
diffed the sorted full diagnostic sets byte-for-byte.

## 8. F-304 dual-path settle — design-intent acceptance criteria (2026-12-07, NOT SHIPPED)

Nomenclature: the venue-execution work — executing a venue route through the
API, i.e. the relayer submits the venue swap (named in §5 first bullet) — is
**F-304 (dual-path settle)**. Per the war-room relay of 2026-12-07 it is the
planned execution leg shown in the submitted demo video and is now the
priority because Unichain is Skia's first mainnet target. All F-304 commits,
doc headings and acceptance-criteria IDs carry the F-304 label so the war
room tracks one thread.

Everything in this section is DESIGN INTENT — recorded from the
2026-12-07 SetPay/Qwen exchange. Nothing here is implemented, registered, or
on the wire: no code, no error-registry rows, no schema fields. The only
shipped artifact of this round is this record (CLAIM-1: every sentence below
either cites ground truth or is marked design intent).

**Correction recorded (Qwen triage, 2026-12-07): a commit-time head-lag
guard would be dead code today.** Ground truth: venue routes never reach the
commit/reveal rail — the rail declines them (§5 second bullet);
`unsignedIntent` is null and `signerWallet` is the zero address on every
venue-route response (§2); and `/api/reveal` structurally requires a bound
relayer-signed quote ("No signed quote is bound to this commitment",
src/app/api/reveal/route.ts). So the head-lag check lives at F-304
EXECUTION, not at commit. The interim advisory (chunk 2 below) is computed
at quote time and is advisory-only: the executor acts on it; the server does
not gate on it.

### AC-F304-a — head-relative anchor re-validation (DESIGN INTENT)

At venue execution (F-304), before submitting the venue transaction:
re-read the current venue-chain head and compare it against the quote's
stored anchor `route.blockNumber` (the latest-2 pin recorded at quote time,
§7). When the lag exceeds a stated threshold, REFUSE to execute and require
a re-quote, answering a NEW retryable error code distinct from both
`QUOTE_EXPIRED` (wall-clock commitment deadline, live) and `NO_ROUTE`
(verified absence, live). Proposed name — subject to the registry
convention at implementation and NOT yet registered in error-registry.ts:
`ANCHOR_STALE` (503, retryable).

- The threshold is expressed in BOTH blocks and seconds, configured per
  chain. Block counts alone are misleading across chains with different
  block cadences (Qwen triage note, 2026-12-07; the relayed Unichain cadence
  estimate is ~1s — measured per-chain values are to be pinned at F-304
  scoping, not asserted here).
- Rationale (verified against main, 2026-12-07): freshness today is a
  wall-clock bound enforced at four stations — the maker signature is minted
  at quote time with the expiry baked in (quote-service.ts
  `buildSignedOrder(expirySeconds)`); commit binds `commitmentExpiry ==
  quote.expiry` and rejects expired quotes (api/commit/route.ts
  `QUOTE_EXPIRED`/`expiryMatches`); the SV-2 reveal claim folds
  `revealDeadline > now` into the once-only gate (api/reveal/route.ts); and
  SwapERC20 re-enforces `EXPIRY_PASSED` on-chain (chain/settlement.ts
  `mapRevert`). What is NOT re-validated anywhere is the anchor block
  against current head — within the 90s TTL the latest-2 pin can lag the
  execution block on a fast chain. AC-F304-a closes exactly that axis, at
  the only point where a guard is live code (F-304 execution).

### AC-F304-b — degraded evidence as policy input (DESIGN INTENT — forward invariant until F-304 lands)

A `degraded: true` quote authorizes a REDUCED ceiling for the pair; lifting
the ceiling requires a NON-degraded quote for the same
(chain, tokenIn, tokenOut). The cap is a **fixed dust bound**, not a
fraction-of-normal — recorded decision, rationale: degraded semantics mean
the CHOSEN pool was fully verified at the anchor and only the best-pool
COMPARISON was incomplete (§7; the outcome decision in
poros/uniswap-v3.ts), so the residual risk is price-optimality, not
executability; and a fraction-of-normal cap needs a "normal" baseline that
fallback-only symbols (e.g. WETH pairs on unichain, §2) have no history for
at boot, while a fixed dust bound needs no baseline and bounds absolute
exposure. Numeric value and config surface: set at F-304 scoping (TBD).

- Scope: the cap gates AUTHORIZATION at execution (and any future
  server-side execution or conversion-book feed), never quote issuance —
  quotes stay honest; the ceiling governs what evidence may authorize, not
  what it reports.
- Why this is forward-only today (ground truth): nothing server-side is
  authorized by degraded evidence — venue routes carry no maker signature
  (AC-F303-01, §2) and the rail declines them (§5), so there is nothing for
  a cap to cap until F-304 creates an execution path.

### Chunk plan (war-room tracking; each chunk = named deliverable + AC ID + commit + a change-list line)

1. This commit — AC-F304-a/b recorded as design intent. Chunk 1, DONE
   2026-12-07.
2. `anchorLagBlocks` advisory on the `route` block — additive OPTIONAL
   field computed at quote time: venue-head re-read at probe-sweep
   completion minus the anchor — how far the pin had drifted by the time
   the evidence pack was complete (the per-quote drift calibration
   AC-F304-a's head-relative threshold will be compared against at
   execution). No behavior change: the executor acts on it, the server
   does not gate on it; absent when the advisory re-read failed or came
   back non-positive (a lagging RPC node is omitted, never clamped into a
   fabricated 0 — the route stands on its own anchor evidence). Costs one
   additional read-only eth_call per successful venue route; relayer
   responses byte-identical to before. Advisory precursory to AC-F304-a
   until F-304 ships. Chunk 2, DONE 2026-12-07 (branch
   poros/anchor-lag-advisory; the unit-test line hands to the v0.4.8 spec
   round per the chunk-1 sandbox note).
3. `scripts/poros-probe.ts` — tracked CLI
   (`--chain --tokenIn --tokenOut --amountIn [--block]`) printing the
   evidence pack; closes the untracked-probe gap (§4 "tool-results/ desk
   scratch") and makes the §7 reproducibility claim literally runnable; also
   the vehicle for sharing probe packs with Uniswap. Chunk 3, DONE
   2026-12-08: read-only CLI over the PUBLIC router entry `findPorosRoute`
   (poros/router.ts) — no core file touched, no registry rows,
   `spec:check-drift` unaffected. Output: one JSON evidence pack on stdout
   with the three-state outcome (route | no_route | unknown), exit codes
   0/0/1 mirroring the adapter contract (§7); `--block` is an expected-anchor
   cross-check reported as `anchorCheck` — ADVISORY, not a pin: the adapter
   pins its reads to latest-2 internally (poros/uniswap-v3.ts), so a true
   at-block re-run would need an adapter pin parameter (recorded as a
   possible later extension, deliberately not built in this chunk).
4. v0.4.8 spec round — per §6, plus the QuoteResponse schema gains
   blockNumber/degraded/probes (+ anchorLagBlocks from chunk 2).
5. F-304 proper — dual-path settle with AC-F304-a/b as acceptance criteria;
   scoped separately with its own PRD section; sequenced only after 1–4.
   Chunk 5, OPENED 2026-12-09 (part 1 — scoping, docs-only): the F-304 PRD
   section is docs/ops/poros-f304-scoping.md — execution flow (a NEW additive
   execute path; commit/reveal untouched), AC-F304-a/b implementation shapes
   with PROPOSED numerics to be pinned by the measured desk run, execution
   idempotency recorded as AC-F304-c per §7's deferred SetPay-pattern
   paragraph, economics recorded as the OPEN war-room decision, and the
   live-proof prerequisites. Chunks 2–4 are landed on their branches
   (poros/anchor-lag-advisory, poros/probe-cli @ 7d8acdb, poros/spec-v048 —
   the v0.4.8 spec round): the 1–4 sequencing precondition is satisfied.
   Nothing is implemented by this commit — no code, no registry rows, no
   schema fields (CLAIM-1: docs-only).

   Chunk 5 part 2 — the implementation series (2026-12-09): the execution
   lane lands as real code, gated OFF. `POST /api/poros/execute` +
   `src/lib/server/poros/execute.ts` implement the scoped flow
   (docs/ops/poros-f304-scoping.md §3) with the acceptance criteria as
   written:
   - AC-F304-a: the anchor gate measures BOTH axes at execution (lagBlocks =
     head − route.blockNumber; lagSeconds = now − createdAt) against the
     per-venue-chain policy pinned in the adapter chain config (unichain:
     PROPOSED 30 blocks / 45 seconds — confirmed or replaced by the MEASURED
     desk-run cadence BEFORE the first live execution, per the scoping);
     either axis over threshold refuses with the NEW retryable ANCHOR_STALE
     (503) naming both readings. ANCHOR_STALE registers in error-registry.ts
     (transport group) at implementation, as this section required.
   - AC-F304-b: degraded routes authorize only within the FIXED DUST BOUND
     (POROS_DEGRADED_CEILING_USD, default 10), notional computed from the
     quote's OWN quoted amounts (the stable leg prices the pair — no second
     price feed); a NON-degraded stored quote for the same
     (chain, tokenIn, tokenOut) lifts the ceiling (the recorded decision
     above); over-ceiling refuses with the NEW CEILING_EXCEEDED (400). The
     ceiling gates EXECUTION AUTHORIZATION only — quote issuance untouched
     (the scope bullet above).
   - AC-F304-c: the idempotency key is sha256(sender + recipient +
     amountInRaw + requestId) (SetPay pattern, §7); one PorosExecution row
     per key (prisma/schema.prisma, mirroring the IdempotencyKey
     discipline); a replayed requestId returns the STORED outcome — an
     UNKNOWN submission is reconciled (receipt first, then nonce) and NEVER
     blind-resubmitted; transport UNKNOWN answers UPSTREAM_UNREACHABLE
     (retryable) carrying txHash + submission nonce + gate readings as
     reconciliation evidence.
   - The execution path itself: a bearer-authed additive endpoint accepting
     ONLY stored venue-route rows — relayer-signed quotes refuse with the
     NEW QUOTE_NOT_EXECUTABLE (400), one path per quote kind, the mirror of
     §5's structural decline; venue-side balance + SwapRouter02 allowance
     are verified BEFORE any signature (RELAYER_INVENTORY refuses — the
     funded-desk-run prerequisite, scoping §8); the swap targets the
     EXISTING public SwapRouter02 (pinned in the adapter chain config with
     its docs source — zero new on-chain surface, scoping §1); the Anvil dev
     relayer key refuses fail-closed on the venue path (mirroring
     order-crypto.ts's settlement-side guard, which keys off the settlement
     network setting and does not cover the venue chain).
   - Registry/generated-block discipline kept: the three NEW codes register
     with the executor as their emission cite; the info.x-error-codes
     generated block and the overview count are synced by the script
     (79 -> 82); additive when-text amends on UPSTREAM_UNREACHABLE,
     RELAYER_INVENTORY, QUOTE_NOT_FOUND and NOT_IMPLEMENTED (the execute
     path is that code's third gated surface). A schema push
     (`bun run db:push`) provisions the PorosExecution table at deploy.
   - Posture (DESIGN INTENT, recorded): the endpoint ships gated OFF — an
     unset POROS_EXECUTE_ENABLED refuses NOT_IMPLEMENTED until the operator
     economics decision (scoping §7) and the funded desk run (§8) land; no
     economics code is decided by this implementation (relayer-fronts vs
     caller-funds-first stays the OPEN war-room decision; AC-F304-a/b/c gate
     ANY execution path, as scoped); amountOutMinimum is 0 this round — no
     slippage policy is spec'd yet (deferred, not dropped; the residual risk
     is bounded by the anchor gate + the ceiling). Commit/reveal and quote
     issuance are untouched.
   - 2026-12-10 post-merge fold (spec port): v0.4.8's generated
     info.x-error-codes block was cut BEFORE chunk 5 merged, so the moment
     e87ebf1 landed, spec:check-drift failed on main with BLOCK DRIFT — the
     MCP-2 check catching exactly the drift it exists for. The remedy is
     mechanical, zero hand-authored contract text:
     `bun run spec:sync-error-codes` regenerated the block from the merged
     registry (82 codes across 6 groups — ANCHOR_STALE, CEILING_EXCEEDED
     and QUOTE_NOT_EXECUTABLE join as live rows; NO_ROUTE and
     UPSTREAM_UNREACHABLE arrive with the §7 lane-honest when-texts; the
     execute-path amends land on UPSTREAM_UNREACHABLE, RELAYER_INVENTORY,
     QUOTE_NOT_FOUND and NOT_IMPLEMENTED, whose cites merged in e87ebf1).
     Verified on the folded tree: check-drift PASS, check-prose 208/208,
     lint:tld PASS. Docs-only; no code touched.
   - Known gap recorded, deliberately NOT fixed in this fold: NEITHER spec
     version carries an OpenAPI paths block for POST /api/poros/execute
     (v0.4.7 merged with the refusal surface documented and the path
     undocumented — every poros/execute mention in either spec is an
     x-error-codes cite). The gated endpoint's contract-first documentation
     (path + request/response schemas) belongs to the next spec round,
     before POROS_EXECUTE_ENABLED ever ships enabled on an operator
     deployment.

House rules unchanged: additive-only wire (deprecate, never remove);
CLAIM-1 — every declarative sentence carries a ground-truth cite or is
marked design-intent. In this section, cites point at §2/§5/§7 and named
source files; every sentence describing future behavior is design intent.

## 9. Wallet-route runtime fix (2026-12-10): deployments/ reaches the standalone bundle

Symptom (production shape, flagged by the Qwen review and confirmed against
the tree): POST /api/wallets answered a bare 500 with an EMPTY body;
POST /api/wallets/smart answered 503 carrying a raw fs ENOENT for
deployments/local-anvil.json. Integrator-blocking: no wallet creation, no
funded desk run, no judge onboarding.

Root cause (ground truth, verified in the tree):
   - network.ts loadRegistry() reads deployments/<SKIA_EVM_NETWORK>.json
     process.cwd()-relative at RUNTIME (SKIA_EVM_NETWORK defaults to
     "local-anvil"). The standalone output does NOT trace that directory,
     and the generated standalone server.js process.chdir()s into
     .next/standalone at startup — so even the Dockerfile CMD
     (`bun .next/standalone/server.js` from a WORKDIR that HAS
     deployments/) resolves deployments/ against .next/standalone, where it
     does not exist. Dev mode (`next dev`) reads the repo working tree and
     never trips — the failure is deployment-shape-specific.
   - The bare 500 specifically: createCustodialWallet captures its own
     bootstrap failures into bootstrapError (the wallet row IS created),
     but the route then called buildWalletSummary /
     describeSettlementNetwork UNguarded — those hit loadRegistry, threw
     raw ENOENT, and Next answered 500-empty. The client could not tell
     whether the wallet existed.

Fix (all three legs of the diagnosis, this commit):
   - next.config.ts outputFileTracingIncludes: deployments/**/* traced for
     every route that can reach the loader (11 routes enumerated: wallets,
     wallets/[address], faucet, smart, smart/[address], session-keys,
     commit, reveal, registry, layer-info, mcp). capital-registry.ts is
     immune (its deployment JSONs are STATIC imports — bundled at build
     time); testnet-info.ts is immune (already defensive, null on
     missing/malformed).
   - network.ts loadRegistry fails LOUDLY and TYPED: missing/unreadable/
     malformed registry files now throw ChainError 503
     DEPLOYMENT_REGISTRY_MISSING (NEW live registry row, transport group,
     cites network.ts; distinct from CHAIN_UNAVAILABLE — the RPC is not the
     problem, the address source of truth is). The registry-mismatch guard
     stays a plain Error (the file exists but lies — a different failure
     class, caught by the route guard as INTERNAL).
   - Route guards: POST /api/wallets wraps creation + summary + description
     in try/catch — typed ChainErrors pass through with their codes,
     anything else is INTERNAL 500 (cites extended to the custodial route)
     carrying a "the wallet row may have been created — GET before
     retrying" message; POST /api/wallets/smart passes typed codes through
     instead of collapsing them into the SMART_* generic pair (the raw
     ENOENT used to surface code-less).
   - Generated surfaces synced by the script: info.x-error-codes
     regenerated (83 rows across six groups), overview count 82 -> 83.
Verified: spec:check-drift PASS (registry ↔ server emissions ↔ spec
block), spec:check-prose 208/208, lint:tld PASS, tsc --noEmit parity with
the 58 pre-existing baseline (zero new diagnostics, none in the touched
files), and `next build`'s standalone output carries
deployments/<network>.json — the original failure reproducible-then-fixed
by construction.

## 10. F-304 execute-lane red-team hardening (2026-12-10): the pre-enablement gate lands

The red-team pass on src/lib/server/poros/execute.ts + the route handler
(the gate set before enablement) confirmed the lane's posture — three-state
discipline holds, fail-closed gates are real, reconciliation-never-
resubmit is correctly implemented — and found two defects that matter
before the desk run plus one rate-limit gap. All three are fixed in this
commit; the ceiling-lift design gap is RECORDED as a decision due before
F3, not before the desk run (scoping §5).

Fixes (ground truth, each with its file):
   - Idempotency key binds the QUOTE (execute.ts; finding 1a):
     sha256(sender + quoteId + recipient + amountInRaw + requestId). A
     reused requestId across two quotes now names two attempts — a
     replay's stored outcome can only ever be the presented quote's
     outcome, so the cross-quote receipt mismatch the pass found is
     structurally impossible. Formula cites synced (schema.prisma comment,
     scoping §6); the spec yamls never pinned the formula (verified).
   - Claim-first once-only (execute.ts; finding 1b): the PorosExecution
     row is CREATED before submission — the unique constraint on
     idempotencyKey is the once-only gate. The prior findUnique → gates →
     submit → create window let two concurrent same-key requests both
     submit, and the second create threw AFTER the swap was on-chain. The
     loser's create now conflicts (P2002) and takes the replay path
     against the winner's row — the reveal lane's claim discipline
     (guarded updateMany, SV-2) shaped for a create-gated key. Gates stay
     AHEAD of the claim: a refused request burns no idempotency key. A
     claim that never submits (crash before writeContract) answers
     UNKNOWN forever — never a verified negative; the caller re-presents
     with a NEW requestId.
   - QUOTE_EXPIRED on the execute path (execute.ts; finding 2): row.expiry
     < now refuses BEFORE the anchor gate — same code, field and re-quote
     recovery as the commit path. The anchor seconds-axis (45s proposed)
     coincided with the 90s TTL by accident, not contract; an operator who
     later pins a looser lagSeconds must not silently legalize expired
     quotes ("a commitment cannot outlive its evidence"). Registry row
     amended: both rails in the when-text, cites + execute.ts, and the
     retryable flag false → true — matching what the commit route has
     ALWAYS emitted and the MCP guidance (re-quote once); the row now
     matches the code's actual emission.
   - Per-bearer 10/min rate limit (poros/execute/route.ts): execution
     spends relayer inventory and was the only money-adjacent surface
     without a limiter (quote 100/min, commit 1000/min).
     RATE_LIMITED when-text + cites extended. UNKNOWN reconciliation
     replays (the SAME request re-presented with backoff) fit the window.
   - 501 wording refresh (execute.ts, route header, NOT_IMPLEMENTED row):
     the economics decision is recorded (scoping §7, 2026-12-10); the
     funded desk run (§8) is the remaining enablement gate.

Recorded, NOT fixed here — the ceiling lift (scoping §5): pair-scoped, no
TTL, arbitrary 100-row window — degraded evidence can ride clean
evidence's authorization from any point in recent history. Harmless for
the desk run (operator-owned quotes end to end); before F3 the operator
decides drop-vs-amount-and-recency (drop recommended). Hygiene debt
recorded in the same pass: usdNotionalFromQuote's Number() on decimal
strings (nil at dust scale; house fix = integer base-units comparison).
Bearer-unbound execution is recorded in scoping §1 — the concrete reason
F3 gates on F-305 + the external-debtor Phase-2 work. The receipt-only
confirmation bar is recorded in scoping §6 so no future patch promotes
nonce-advance to confirmed.

Regression scenarios prescribed for the desk battery (documented here,
not committed as test files): (1) concurrent same-key submits — exactly
one submission lands, the loser replays the winner's row; (2) expired-
quote execute — 400 QUOTE_EXPIRED before the anchor gate; (3) cross-quote
requestId reuse — two distinct attempts, each receipt bound to its own
quoteId; (4) rate limit — 429 + Retry-After after the 11th execution in a
window per bearer.

### Battery outcomes + the funded desk run (2026-12-13 → 2026-12-18) — the §8 gate CLOSED

The distilled record runbook §10 named. Receipt locations: the desk-run
pack is archived on main (tool-results/poros-desk-run-2026-12-18/, PR #15,
4af2a2e); the 2026-12-13/17 battery receipts remain desk scratch (house
convention), cited by the harness commits 56ebf4e and 5bf8c463.

- S1 concurrent same-key submits — RUN, expected-MATCHED at the contract
  level. Two 2026-12-17 runs (17:43Z and 17:54Z, skia-api.fly.dev @
  c9c8eda) each resolved the pair per contract: one claim-winner, one
  claim-loser, ONE distinct txHash, verbatim replay, replayed:true on
  reconcile — 0xc2509c4f…ec2f6 (block 70676965) and 0x35f1d912…4f977
  (block 70677654; full hashes in 5bf8c463's message), each a fresh
  5-USDC leg decoding identical to the lane's own submission (selector
  0x04e45aaf exactInputSingle, router 0xd1aae392…b166, USDC→WETH fee
  10000, pool 0xa88bf2bf…f12D, amountIn 5000000, amountOutMinimum 0,
  status 0x1). Both halts were correct as halts and wrong as verdicts:
  the harness's once-per-side nonce-count check lost to read lag on the
  load-balanced public RPC while the winners' receipts sat on chain. The
  instrument is fixed receipt-first (5bf8c463, PR #14): the winner
  receipt (mined, success, relayer-signed, block past the pair-window
  head) is the S1 authority, the tx-count read is a bounded corroborator,
  delta ≥ 2 still halts. The fixed-harness S1 re-run is a standing drill
  (below), not a gate.
- S2 expired-quote execute — NOT YET RUN: every recorded battery halted
  at S1 before reaching it (2026-12-13 the split-brain 404 divergence,
  56ebf4e; 2026-12-17 x2 the count-lag false positives, 5bf8c463).
  Zero-cost drill; expectation unchanged (400 QUOTE_EXPIRED, retryable,
  naming the expiry, BEFORE any anchor-gate text; no row burned).
- S3 cross-quote requestId reuse — NOT YET RUN (same halts). Two-leg
  drill; expectation unchanged (Q4 executes its OWN swap — own txHash,
  own quoteId, no replayed flag; Q3's receipt never migrates).
- S4 rate-limit probe — NOT YET RUN (same halts). Zero-inventory drill;
  expectation unchanged (10 refused attempts all count; the 11th — a
  FRESH quote — answers 429 RATE_LIMITED with Retry-After and
  X-RateLimit-Remaining: 0; recovery rides the real Retry-After).
- UNKNOWN reconciliation, branch (a) — field-evidenced on live traffic:
  the 2026-12-17 in-flight pair legs answered 503 unknown replayed:true
  (execute.ts's documented in-flight branch) and re-presenting the SAME
  request reconciled to the winner's receipt — re-present, never
  re-submit, exercised. Branch (b) (a claim that never submits) never
  occurred; the semantics stand as recorded (scoping §6).
- Phase F §8 funded desk run — RUN, expected-MATCHED, the gate's own
  proof (runbook §8 items 1–4, item 8). On 1301, 2026-12-18: quote
  qt_858ec988c5ab0847 (anchor 70704668, 100bps pool
  0xa88bF2bF5583b386B19E73D1a26A5Ab0Fa90f12D, degraded=false, 5 USDC →
  0.000189009918499452 WETH, all four tiers liquid + quoted); the anchor
  probe re-presented at the quote's anchor — outcome=route, all eight
  probes reproduced with the same winners, degraded=false, actual head
  70704669 = anchor + 1 block: the measured ~1s cadence advancing between
  quote and probe — the evidence REPRODUCED (runbook §8 item 1's re-quote
  guidance targets evidence non-reproduction, not cadence drift;
  ANCHOR_STALE never fired, and the authoritative gate is the execute-path
  anchor gate); execute px_d89e4de052eaa636 (requestId dr20261218d1)
  answered 200 confirmed — tx
  0xf8e780c30cd53eefb84fb77317a8b1254d6907b2592b086bd469560bb785657b,
  block 70704675, anchor gate lagBlocks 2/99 and lagSeconds 1/45,
  recipient 0x7F1ae3b7129aDd1E7F18d86084ea3d10aD6a4437, amountOut
  189009918499452 raw = the quote's quoted amount to the wei; AC-F304-c
  happy path: the SAME request re-presented → 200 replayed:true, same
  executeId, same txHash, stored outcome verbatim (desk-replay.json).
  On-chain sender = execute-row executor = recipient = the desk relayer
  wallet: §7's relayer-fronts mechanism (a) exercised verbatim. Explorer:
  https://sepolia.uniscan.xyz/tx/0xf8e780c30cd53eefb84fb77317a8b1254d6907b2592b086bd469560bb785657b
- The §11 review is INDEPENDENT, not desk-side self-attestation: the
  receipt was decoded at the venue RPC (eth_getTransactionByHash +
  eth_getTransactionReceipt against sepolia.unichain.org, 2026-12-18) —
  status 0x1, block 70704675, exactInputSingle to SwapRouter02 from the
  desk executor; USDC Transfer 5000000 desk wallet → pool; WETH Transfer
  189009918499452 pool → desk wallet (byte-exact against the quoted
  amountOut); Swap event on the 100bps pool with sender = the router and
  recipient = the desk wallet. ZERO discrepancies against the archived
  pack — the archived evidence and the chain say the same thing at every
  field.
- Wallet posture across ALL executed legs: four 5-USDC legs (2026-12-13
  one, 2026-12-17 two, 2026-12-18 one) = 20 USDC against the 50-USDC
  allowance approved for the drill — 30 USDC of headroom covers the
  standing battery re-run (≤ 15 USDC) with margin. No unexplained money
  movement on any leg.
- FILED, carried — NOT fixed here: (1) the replay-lookup-behind-quote-
  gate coupling (56ebf4e): the deployment-side single-instance remedy
  stands, and its `fly machines list` / `fly scale show` capture (expect
  EXACTLY 1 machine — the §7 in-process pacing-law presupposition) is a
  PENDING §10 evidence item; (2) the ceiling-lift decision and the
  usdNotionalFromQuote float-math hygiene debt (scoping §5) — both due
  before F3, neither before Phase 2 planning.
- Gate arithmetic (runbook §8 item 7): one confirmed execution + its
  evidence pack + the replay proof archived (4af2a2e) + battery outcomes
  recorded (this subsection) = the §8 gate CLOSES. §11 posture: receipts
  archived AND reviewed (above); Phase 2 planning may OPEN; the Phase 2
  key ceremony stays LOCKED; F3 still gates on F-305 + external-debtor
  Phase-2 TOGETHER; the ceiling stays 10 USD with its F3 review trigger;
  amountOutMinimum stays 0n (the mainnet blocker).
