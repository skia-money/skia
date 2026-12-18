# Poros F-304 desk-run runbook — the §8 live proof, operationalized

Date: 2026-12-11. Owner: z.ai build. Status: EXECUTED 2026-12-18 — the §8
gate is CLOSED (closure record: §8 item 8 below; distilled record:
change-list §10 + scoping §8).
Lane: unichain (venue chain 1301, Unichain Sepolia TESTNET) — 130 (Unichain
mainnet) is Phase 2–3 and is NOT touched by this document. Chain-name
discipline: every address and read below is a 1301 fact.

This runbook turns the LAST open enablement gate — the funded desk run
(scoping §8) — into a mechanical drill. Every phase, request, expected
answer and abort criterion cites ground truth that already merged (main
691dfce: the economics decision 13226aa, 2026-12-10, plus the red-team
hardening, 2026-12-11). Nothing here is creative work: the lane exists,
gated OFF; this document drives the operator through proving it with dust.

## 1. What this runbook is — and is not

- IS: the drill for scoping §8's funded desk run — preconditions, funding,
  cadence measurement, enablement flip, the four-scenario battery
  (change-list §10), the run itself, abort criteria, evidence landing.
- IS NOT: threshold pinning (Phase C's measurement output is the NEXT
  artifact — a small config patch; the PROPOSED 30/45 in uniswap-v3.ts
  stands only if the measurement confirms it); no battery script committed
  yet (the scenarios are procedural here; a scripts/poros-desk-battery.ts
  is a candidate next artifact); no enablement flag in any tracked surface
  (the flag lives in deployment env only); no test files; no registry rows
  or spec surface (spec:check-drift untouched by construction).
- IS NOT the settlement lane: no deployments/<network>.json registry, no
  commit/reveal, no invoice surface — the venue lane and the settlement
  registry are disjoint surfaces (scoping §1, §7).
- Zero new on-chain surface: the swap targets the EXISTING public
  SwapRouter02 pinned in the adapter config (scoping §1).

## 2. Ground truth — the merged lane this runbook drives

| Fact | Value | Source |
| --- | --- | --- |
| Execute endpoint | `POST /api/poros/execute`, body `{ quoteId, recipient, requestId }` | src/app/api/poros/execute/route.ts |
| Auth | simulated ethSigAuth bearer: `Authorization: Bearer 0x<address>` | src/lib/server/auth.ts (getBearerAddress) |
| Execute limiter | 10/min per bearer, fixed-window, in-process (a process restart resets buckets — simulation-grade honesty) | route.ts EXECUTE_BURST_LIMIT; src/lib/server/rate-limit.ts |
| Quote issuance | `GET /api/quote` (Sovereign layer — free, no bearer, 100/min) issues the venue route for covered pairs | src/app/api/quote/route.ts; quote-service.ts issuePorosQuote |
| Poros quote TTL | fixed 90s — `requestedExpiry` does NOT shorten a poros quote (it is honored only on the relayer lane) | quote-service.ts (issuePorosQuote ttlMs = 90_000 vs the relayer lane's requestedExpiry branch) |
| Venue config | chain label `unichain` = 1301; RPC https://sepolia.unichain.org; explorer https://sepolia.uniscan.xyz; USDC 0x31d0220469e10c4E71834a79b1f276d740d3768F (6 dec); WETH 0x4200000000000000000000000000000000000006 (18 dec); SwapRouter02 0xd1AAE39293221B77B0C71fBD6dCb7Ea29Bb5B166 | src/lib/server/poros/uniswap-v3.ts (UNICHAIN_SEPOLIA) |
| Anchor policy | PROPOSED lagBlocks ≤ 30 AND lagSeconds ≤ 45 — to be pinned by the MEASURED cadence BEFORE the first live execution | uniswap-v3.ts; scoping §4 |
| Gate order | posture 501 → dev-key 403 → venue-row validation 404/400 → replay-first → QUOTE_EXPIRED 400 → anchor 503 → ceiling 501/400 → pre-flight 503 RELAYER_INVENTORY → claim-first → submit → receipt reconcile | execute.ts (executeVenueRoute) |
| Idempotency | key = sha256(sender + quoteId + recipient + amountInRaw + requestId); claim-first once-only; refused requests burn no key | execute.ts; prisma/schema.prisma |
| Battery scenarios | the four drills of §10 | docs/ops/poros-fallback-change-list.md §10 |
| Probe CLI | `bun scripts/poros-probe.ts --chain unichain --tokenIn USDC --tokenOut WETH --amountIn <raw>` (exit 0 route/no_route, 1 unknown, 2 usage) | scripts/poros-probe.ts |

## 3. Phase A — preconditions (operator checklist; flag OFF throughout)

1. Deployment runs main ≥ 691dfce (the hardened lane — the battery's
   expected outcomes assume claim-first and the quote-bound key).
2. `SKIA_RELAYER_KEY` = the operator relayer key. Posture proof: with the
   flag OFF, execute answers 501 NOT_IMPLEMENTED regardless of key; with
   the flag ON and the Anvil dev key, execute answers 403
   REFUSING_DEV_RELAYER_ON_PUBLIC_VENUE_NET (fail-closed ordering: posture
   first, then dev-key — execute.ts).
3. Flag-off posture check FIRST (record the 501 body as evidence):
   `POST /api/poros/execute` → 501 NOT_IMPLEMENTED.
4. Probe CLI healthy on the deployment host: one dust probe per direction,
   exit 0, `outcome=route` (Phase C repeats this with evidence capture).

## 4. Phase B — funding (the RELAYER_INVENTORY pre-flight must pass)

The pre-flight reads, BEFORE any signature (execute.ts Step 5):
`balanceOf(relayer, tokenIn)` and `allowance(relayer, SwapRouter02)` on the
stored tokenInAddress. Run the SAME reads off-platform first so the 503
never appears by surprise. Dust sizing: 5 USDC = 5_000_000 raw per attempt,
strictly below the approved 10 USD bound (the gate refuses only when
notional > ceiling; staying strictly below keeps every battery answer
inside the authorized band).

| Role | Ask (operator-sized proposal, not a code constant) | Becomes |
| --- | --- | --- |
| USDC inventory (tokenIn for USDC→WETH) | ≥ 25 USDC (five 5-USDC legs + headroom) | battery + desk run legs |
| WETH inventory (tokenIn for WETH→USDC) | only if the reverse direction is drilled | optional reverse legs |
| Gas (native ETH on 1301) | ≥ 0.05 ETH proposed | exactInputSingle + reconciliation reads |
| USDC allowance → SwapRouter02 | ≥ the USDC inventory ask | pre-flight passes |
| WETH allowance → SwapRouter02 | only for the reverse direction | pre-flight passes (reverse) |

Expected refusals if underfunded (both 503 RELAYER_INVENTORY, retryable:
true, recoverable by provisioning): the balance-below message names the
token and chain; the allowance-below message names SwapRouter02. Either
appearing AFTER Phase B verified clean = provisioning drift → stop, re-
provision, re-verify.

## 5. Phase C — cadence measurement (read-only; precedes the FIRST live execution)

Order is a gate, not a suggestion: the PROPOSED 30/45 thresholds ride a
~1s relayed-cadence ESTIMATE (scoping §4 — "an ESTIMATE, not a
measurement"), and the measured values are pinned before any execution.

1. C1 — venue health: dust probes both directions; record outcome, anchor
   block, degraded flag, probes[]. degraded: true is acceptable evidence
   (the ceiling applies — 5 USDC is under it either way) but RECORD it.
2. C2 — anchor-freshness distribution: ≥ 10 quotes via
   `GET /api/quote?chainId=unichain&tokenIn=USDC&tokenOut=WETH&amountIn=5`;
   each response carries `route.blockNumber` (the anchor) and the
   `route.anchorLagBlocks` advisory (chunk 2). Record the distribution.
3. C3 — head sampling: sample the venue head (eth_blockNumber) for ≥ 10
   minutes, ≥ 40 samples, 15s apart → the relayed cadence estimate.
4. C4 — derivation (recorded in the pin patch, not here): lagBlocks ≥ max
   observed anchorLagBlocks + the blocks produced during the 90s TTL × a
   stated margin; lagSeconds ≤ 90 as the hard bound (the TTL bounds
   wall-clock drift from above — scoping §4) and ≥ the observed issue→
   execute latency of the desk drill. PROPOSED 30/45 stands only if C2/C3
   confirm the estimate; otherwise the measured values replace them.
5. Output: samples land in tool-results/poros-desk-run-<date>/ (desk
   scratch, house convention); the PIN is the next artifact — a small
   config patch editing UNICHAIN_SEPOLIA's anchorMaxLagBlocks /
   anchorMaxLagSeconds (uniswap-v3.ts), citing the samples. This runbook
   pins nothing.

## 6. Phase D — enablement flip (operator-controlled deployment ONLY)

- WHERE: deployment env only. Nothing in the repo sets the flag; no
  tracked config carries it; the flip is not a commit.
- VALUES: `POROS_EXECUTE_ENABLED=1` AND `POROS_DEGRADED_CEILING_USD=10`
  written EXPLICITLY — the ceiling is stated, not default-by-silence (the
  §7 fossilization concern, better paperwork).
- Posture transitions to record as evidence:
  1. flag OFF + operator key → 501 NOT_IMPLEMENTED (Phase A proof).
  2. flag ON + dev key → 403 REFUSING_DEV_RELAYER_ON_PUBLIC_VENUE_NET.
  3. flag ON + operator key → gates proceed (the battery's first live
     answer).
- The flag flips nothing on-chain; it opens the gate the battery drives
  through.

## 7. Phase E — the desk battery (change-list §10's four scenarios)

Pacing law FIRST: the limiter is per-bearer 10/min, fixed-window,
in-process; it is checked BEFORE any gate, so EVERY execute POST counts —
refused attempts included. Sequence the scenarios with window resets and
honor Retry-After. Attempt shape throughout:

```sh
curl -s -X POST "$BASE/api/poros/execute" \
  -H "Authorization: Bearer 0x$DESK_WALLET" \
  -H "Content-Type: application/json" \
  -d '{"quoteId":"'"$QID"'","recipient":"'$RECIPIENT'","requestId":"'"$RID"'"}'
```

requestId desk convention: `dr<date><seq>` (≤ 200 chars — route schema).
The refusal oracle for every scenario is the route header's table
(route.ts): one meaning per code.

### Scenario 1 — concurrent same-key submits

- Setup: fresh quote Q1 (5 USDC→WETH via GET /api/quote); ONE requestId R1.
- Drill: fire TWO identical requests concurrently (same Q1, R1, recipient).
- Expected: at most ONE exactInputSingle tx from the relayer — claim-first
  makes the loser's create conflict (P2002) and take the replay path
  (execute.ts). The winner resolves (200 confirmed/failed); the loser
  answers EITHER 200 replayed:true (winner resolved first) OR 503
  unknown replayed:true while the winner is in flight — re-present the
  loser's SAME request after the winner resolves → 200 replayed:true with
  the SAME txHash.
- Failure signature = ABORT: two responses carrying DIFFERENT txHashes for
  one idempotency key — the pre-hardening check-then-insert race alive;
  stop and file against the hardening commit (691dfce).
- On-chain evidence: relayer tx-count delta = 1 across the pair.

### Scenario 2 — expired-quote execute

- Setup: fresh quote Q2; WAIT past the fixed 90s TTL (requestedExpiry does
  not shorten a poros quote — §2 table).
- Expected: 400 QUOTE_EXPIRED, retryable:true, naming the expiry timestamp,
  BEFORE any anchor-gate text (the TTL gate is ordered before the anchor
  gate — the red-team fix). Zero on-chain cost. NO execution row is
  created (gates stay ahead of the claim — a refused request burns no
  idempotency key).

### Scenario 3 — cross-quote requestId reuse

- Setup: quote Q3 executed with requestId R3 → resolve. Fresh quote Q4
  (same pair, same size) presented with the SAME R3.
- Expected: Q4 executes its OWN swap — the quote is bound into the key
  preimage (finding 1a), so the reused requestId names a SECOND attempt
  with its own txHash and quoteId Q4 in the body. NEVER Q3's stored
  receipt — a replayed Q3 outcome here IS the pre-hardening defect and is
  an ABORT signature.
- Inventory: covers two legs (Phase B's ask).

### Scenario 4 — rate-limit probe (zero inventory cost)

- Setup: one expired quote (Q2 still works — it stays expired).
- Drill: 10 execute attempts on the expired quote inside one window →
  each answers 400 QUOTE_EXPIRED and each COUNTS toward the limiter;
  the 11th attempt — even with a FRESH valid quote — answers 429
  RATE_LIMITED with Retry-After and X-RateLimit-Remaining = 0.
- After the window resets: one normal request passes (limiter recovered).
- Note: the 10 refusals create no rows — the drill re-proves
  gates-ahead-of-claim for free.

## 8. Phase F — the funded desk run (the §8 gate itself)

1. Fresh quote → probe cross-check: `bun scripts/poros-probe.ts --chain
   unichain --tokenIn USDC --tokenOut WETH --amountIn 5000000 --block
   <route.blockNumber>` — the anchorCheck is ADVISORY (probe CLI §: not a
   pin); a mismatch is a re-quote, never a force-through.
2. Execute within the TTL and the pinned anchor thresholds → expected
   200 with status "confirmed".
3. Capture: the FULL response body (executeId px_..., txHash, anchorGate
   readings — head, anchor block, both lags and both maxima — route facts,
   probes, amounts, recipient), the https://sepolia.uniscan.xyz tx URL,
   and the issuing quote's evidence pack.
4. AC-F304-c happy-path proof: re-present the SAME request → 200
   replayed:true, SAME txHash, the stored outcome verbatim.
5. UNKNOWN drill, branch (a) — transport UNKNOWN (503 UPSTREAM_UNREACHABLE
   / 503 unknown): re-present the SAME request with backoff; receipt-first
   reconciliation resolves it; NEVER a new requestId for the same attempt.
6. UNKNOWN drill, branch (b) — a claim that never submitted (crash before
   writeContract) answers UNKNOWN forever per the recorded semantics
   (never a verified negative): a genuinely NEW attempt takes a NEW
   requestId; the stranded row stands as the audit record.
7. The §8 gate closes when: one confirmed execution + its evidence pack +
   the replay proof are archived (§10) and the battery outcomes are
   recorded (§10's distilled patch).
8. CLOSED 2026-12-18: the drill ran as written — quote qt_858ec988c5ab0847
   (anchor 70704668, degraded=false) → probe cross-check at the anchor
   (outcome=route, all eight probes reproduced, head = anchor + 1 block on
   the measured ~1s cadence) → execute px_d89e4de052eaa636 → 200
   confirmed, tx
   0xf8e780c30cd53eefb84fb77317a8b1254d6907b2592b086bd469560bb785657b at
   block 70704675 under the anchor gate (lagBlocks 2/99, lagSeconds 1/45)
   → replay proof: the SAME request → 200 replayed:true, same executeId,
   same txHash. Evidence pack archived on main (tool-results/poros-desk-
   run-2026-12-18/, PR #15, 4af2a2e); battery outcomes recorded
   (change-list §10); the receipt independently decoded at the venue RPC
   for the §11 review — zero discrepancies. The UNKNOWN drills (items
   5–6) were not triggered: no transport UNKNOWN and no stranded claim
   occurred; branch (a)'s in-flight variant carries field evidence from
   the 2026-12-17 battery (503 unknown replayed:true, reconciled by
   re-presentation). Standing drills, not gate-blocking: the
   fixed-harness battery re-run and the fly single-instance evidence
   capture (change-list §10).

## 9. Abort criteria (any one stops the run)

- Scenario 1 produces two distinct tx hashes for one idempotency key.
- Scenario 3 replays Q3's stored outcome for Q4.
- Any refusal code outside the route header's map (unknown code = unknown
  posture — stop, read, file).
- ANCHOR_STALE recurring on FRESH quotes: the pinned thresholds disagree
  with the measured cadence → back to Phase C, re-pin, resume.
- RELAYER_INVENTORY after Phase B verified clean → provisioning drift;
  stop, re-provision, re-verify (retryable by contract, but never ride it
  mid-drill).
- Any UNKNOWN row without a reconciliation plan; a nonce that advances
  without a receipt resolving inside the window.
- Dev-key 403 on a supposedly operator deployment → env drift; stop.
- Anything touching chain 130 — this runbook's lane is 1301 only.

## 10. Evidence capture and where it lands

- RAW (desk scratch, house convention): tool-results/poros-desk-run-
  <date>/ — probe CLI stdout packs, quote bodies, execute bodies, head
  samples, the posture-transition bodies of Phase D.
- DISTILLED (a follow-up docs patch, after the run): change-list §10 gets
  the battery-outcome lines (per scenario: run / expected-matched /
  diverged); scoping §8 gets the gate-closure line; the measured cadence
  lands WITH the pin patch that edits uniswap-v3.ts. This runbook creates
  none of that — it names where it goes.

## 11. What the receipts unlock — and what they do not

- UNLOCK: the enablement posture stands (the lane is live for the DESK);
  Phase 2 planning may OPEN. The Phase 2 key ceremony itself stays LOCKED
  until the receipts are archived and reviewed — the standing guardrail:
  prove the lane where money is fake first.
- DO NOT unlock: F3 (the first third-party caller) — gated on F-305 AND
  the external-debtor Phase-2 work TOGETHER (scoping §7; neither alone).
  The ceiling stays 10 USD with its F3 review trigger — the desk run does
  not ratify it by silence. amountOutMinimum stays 0n (the recorded
  deferral is a MAINNET blocker — a slippage policy must land first). The
  ceiling-lift decision (scoping §5, RECORDED DECISION DUE) remains due
  before F3.
- fern PR #1 stays untouched; 130 (mainnet) is Phase 2–3, never this
  document.
