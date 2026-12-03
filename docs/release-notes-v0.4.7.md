# Release Notes — v0.4.7 (the invoice lock-layer cut)

**Date:** 2026-11-29 · **Train:** Round-12 (forward-contract cut — no wire
change on any live surface) · **Wire:** ADDITIVE ONLY on the contract document.
Zero renames, zero removals, zero shape edits on existing fields; every live
`/api` path is byte-identical. What is new is a SECOND SURFACE — the `/v1`
invoice ledger — specced as a **Phase-1 forward contract** (the standing rule:
forward contracts ship before features) and **not yet served**: the seven
paths answer `501 PHASE_GATED` until the invoice service ships with the X
Layer mainnet release.

Triggered by the operator approving the **Invoice thesis intake**
(`docs/ops/invoice-thesis-intake-2026-11-29.md` — Kimi "Invoice Thesis"
dossier v1.0 2026-11-25 × Gemini review relayed 2026-11-29, adopted with
corrections; work order step 1: *"spec delta v0.4.7 — the piece everything
else locks against"*). This cut is the LOCK LAYER: every rule the ledger,
payment-intent service, REST/MCP layer, issuance gate, and F1 battery must
satisfy lands HERE, before any code exists (the Gemini condition — fold rules
locked in spec first).

**Contracts: UNTOUCHED.** Zero new on-chain surface in Phase 1 — seven
verified CREATE2 contracts and the existing `swap()` rail stay byte-identical.
The invoice is NOT an Order; it is a claim that RESOLVES into Orders.

---

## 1. The invoice surface (new `Invoice` tag — 7 paths, `/v1` namespace)

- `POST /v1/invoices` — issue (issuer-signed InvoiceClaim; issuance gate runs
  here; same-claim replay idempotent by claimHash)
- `POST /v1/invoices/{invoiceId}/ack` — acknowledge | reject (debtor
  countersignature over the SAME claim digest; one endpoint, the decision
  word decides)
- `POST /v1/invoices/{invoiceId}/dispute` — partial disputes allowed;
  supersede-never-sum; a flag on the remainder, never a payment blocker
- `POST /v1/invoices/{invoiceId}/credit-notes` — issuer-signed EIP-712
  CreditNotice (the ONLY second type on the surface)
- `POST /v1/invoices/{invoiceId}/payments` — payment intent: 10-minute Order
  template settling through the EXISTING commit/reveal lanes (byte-identical)
- `GET /v1/invoices/{invoiceId}/receivable` — the pure-fold view of one invoice
- `GET /v1/receivables` — cursor-paginated fold views for the calling party

The `/v1` namespace is the one recorded exception to the all-`/api` prefix
(servers note updated): the versioned namespace marks the obligation layer's
long-lived contract, distinct from the `/api` settlement primitives; auth,
rate-limiting, and gateway posture are shared.

## 2. The locks (each one landed in the spec, before code)

1. **D-INV-1 (R-7, decided):** the InvoiceClaim EIP-712 domain binds the
   SETTLE chain — `name "Skia InvoiceClaim"`, `version "1"`,
   `chainId = settleChainId`, `verifyingContract` = the pinned SwapERC20 on
   that chain. A claim's signature is anchored to the rail where it resolves;
   the program-constant-domain alternative is REJECTED. Canonical encodeType
   pinned in the schema (byte-match discipline, same as ORDER_TYPEHASH).
2. **Two clocks:** the payment Order's expiry is 10-minute settlement
   liveness; the claim's `dueAt` is claim maturity — a unix-seconds timestamp,
   NEVER a block number.
3. **Fold precedence (R-3, locked before code):** payments reduce principal
   only; credit notes reduce principal only (a note closes a dispute as a
   FLAG transition — never a second deduction); the late fee is a
   NON-COMPOUNDING read-time accrual on `outstanding − disputed`
   (`floor(undisputedOutstanding × lateFeeBpsPerDay × wholeDaysPastDue /
   10000)`, whole days counted from `dueAt + gracePeriodSeconds`); fees NEVER
   consume payments in Phase 1; disputes supersede (never sum); on-chain
   late-fee enforcement is NEVER in the current contract set (red-flag rule).
4. **Attempt/idempotency contract (R-1/R-2):** mapping is 1→N (invoice →
   [attempts]); the same Idempotency-Key returns the SAME attempt — a network
   retry never burns a second nonce or double-counts an in-flight payment;
   same key + different payload = `409 INVOICE_IDEMPOTENCY_CONFLICT`; a fresh
   nonce per attempt is NEVER reused — even when the prior attempt expired
   unburned (the bitmap only burns on success). `chainId` recorded FROM DAY
   ONE alongside nonce/txHash (Gemini watchout 1 — Phase 2 cross-chain needs
   no schema surgery).
5. **Issuance-gate contract (R-4):** application-layer policy CONSUMING
   registry-encoded restrictions — the registry still ENCODES and does NOT
   ENFORCE (the pinned v0.2.0 prose stands; `INVOICE_JURISDICTION_RESTRICTED`
   422 is an invoice-service refusal). Fallbacks: metadata absent → allow +
   `restrictionCheck: "no-attestation"`; provenance past cadence → treat as
   absent + `"stale"`; transport failure → allow + flag. Degradation is loud;
   no non-restricted issuance is ever misfired against (Gemini watchout 4).
6. **DEFAULT is an ASSERTED signal (R-5):** issuer-declared after grace, NOT
   cryptographic proof of non-payment (the debtor may have paid on a rail
   outside the issuer's view) — disclosed in the schema itself (Gemini
   watchout 5).
7. **Fee semantics (receipted, Task 54):** the debtor signs the Order →
   debtor-cost = face + 7 bps in the payment token, creditor-net = face;
   `feeBearer` is a pricing TERM on the claim, never a protocol path. The
   EXACT leg construction (zero-value sender leg vs desk-intermediated
   conversion) is receipted by the F1 battery BEFORE any production invoice
   settles — the spec pins semantics, not unverified leg bytes.

## 3. Event taxonomy (9 kinds — one-pattern rule: signature + event)

`ISSUE` (the claim signature itself) · `ACK`/`REJECT` (debtor countersignature
over the SAME digest — NO second EIP-712 type, confirmed vote #1) · `DISPUTE`
(countersignature; disputedAmount ledger-recorded — the DISCLOSED Phase-1
ledger-trust boundary) · `CREDIT_NOTE` (issuer-signed CreditNotice — vote #2)
· `RESOLVE` (ledger-recorded DERIVED event: credit-note coverage of the open
dispute, or mooting on full settlement — NEVER client-posted; no arbitrator)
· `PAYMENT` (the debtor's existing Order signature IS the payment's signature;
the Swap event — nonce, both parties, both legs, protocolFeeAmount,
blockNumber — is already the complete settlement receipt including the fee)
· `VOID` (issuer) · `DEFAULT` (issuer, only after `dueAt + grace`).
Status is a PURE FOLD over the event list — never stored, property-tested
(work order step 2).

## 4. Wire-block additions

- **Components (16 new schemas):** `InvoiceClaim`, `CreditNotice`,
  `InvoiceEventType`, `InvoiceEvent`, `PaymentAttemptStatus`,
  `PaymentAttempt`, `InvoiceStatus`, `Receivable`, `IssueInvoiceRequest`,
  `IssueInvoiceResponse`, `AckInvoiceRequest`, `DisputeInvoiceRequest`,
  `CreditNoteRequest`, `PaymentIntentRequest`, `PaymentIntentResponse`,
  `OrderTemplate`.
- **`info.x-phase-gating`:** additive row `invoice-1` (the forward-contract
  behavior line).
- **`info.x-invoice-deferred` (NEW hand-maintained block):** the defer list as
  a first-class spec block — nothing leaks forward: factoring (Phase 3),
  arbitrator role (none — bilateral CreditNote only), on-chain late-fee
  enforcement (NEVER in the current contract set), decentralized default
  attestation (Phase 3), policy-triggered auto-pay (behind the sponsored-path
  receipt gate), negotiation transcript protocol (Phase 2), on-chain
  claim-registry anchor (Phase 2, hash commitments only), SECURED class
  (Phase 2 — the gate is a sponsored 4337 settle receipted END-TO-END through
  a PUBLIC bundler, ERC-7562; direct-RPC does NOT satisfy it), session-bounded
  auto-pay (Phase 2), signed dispute/decision structs (Phase 2).
- **`x-error-codes` (generated):** new `invoice` group, **11 rows, all
  `entryStatus: "reserved"`** — the sanctioned forward-contract posture (named
  in the contract, empty trigger set until served; the drift check skips
  reserved rows and no code can be invented by hand — the MCP-2 rule):
  `INVOICE_AMOUNT_INVALID`, `INVOICE_TERM_INVALID`,
  `INVOICE_CURRENCY_UNSUPPORTED`, `INVOICE_SIGNATURE_INVALID`,
  `INVOICE_PARTY_MISMATCH` (403), `INVOICE_NOT_FOUND` (404),
  `INVOICE_ID_EXISTS`, `INVOICE_STATE_INVALID`, `INVOICE_CLAIM_HASH_MISMATCH`,
  `INVOICE_IDEMPOTENCY_CONFLICT` (409), `INVOICE_JURISDICTION_RESTRICTED`
  (422). Registry: `src/lib/server/error-registry.ts` (group union extended);
  total generated codes 61 → 72 across 6 groups.

## 5. Gates and tooling

- Tooling repointed to v0.4.7: `check-spec-prose.ts`, `sync-x-error-codes.ts`,
  `sync-x-testnet.ts`, `lint-tld.ts`.
- **`spec:check-prose` extended 55 → 151 assertions, ALL GREEN** — the
  invoice locks are mechanized: D-INV-1 strings, two clocks, fold precedence,
  idempotency/nonce contract, chainId-from-day-one, gate fallbacks,
  DEFAULT-asserted, the 9-kind taxonomy, the 7-endpoint surface, the 11
  reserved rows, and the defer block.
- `spec:check-drift` PASS (registry ↔ emissions ↔ spec block).
- `lint:tld` PASS; `registry:first-test` 42/42; attestation vectors 9/9;
  eslint CLEAN.
- `spec:sync-testnet` not run (needs the local-anvil scaffold — same posture
  as Tasks 52/53; the x-testnet block carried intact).
- ETag note: spec document change only — the served registry payload is
  unchanged this pass (no capital-registry.ts edit), so no payloadHash churn.

## 6. Work order status (from the intake §6)

1. **Spec delta v0.4.7 — DONE (this release).** Everything below codes
   against it.
2. Event ledger — Prisma additions (`invoices`, `invoice_events`,
   `payment_attempts`), append-only store, pure fold, property tests. NEXT.
3. Payment-intent service — Order templates, 10-min expiry, idempotent nonce
   allocation, attempt machine, receipt mapping.
4. REST + MCP — the seven endpoints + five MCP tools (`issue_invoice`,
   `acknowledge_invoice`, `pay_invoice`, `dispute_invoice`,
   `get_receivable`).
5. Issuance gate — the R-4 contract.
6. F1 rehearsal battery — issue → ack → pay-in-full via REAL `swap()`;
   partial ×2; dispute → CreditNote → resolve; reject; void; default;
   receipt-verified on X Layer testnet.
7. Defer-list doc — the spec block (`x-invoice-deferred`) already carries the
   contract-side truth; the ops doc follows.

Historical record: `docs/mvp-spec-v0.4.6.yaml` (kept untouched).

---

## 7. Same-day amendment (2026-11-29, operator-relayed Kimi + Gemini notes)

Version stays **0.4.7** — three ADDITIVE locks landed in the spec BEFORE the
step-2 code existed (the Gemini condition held again), no existing sentence
changed meaning:

1. **ACTIVE-CHAIN RULE** (Gemini sharp check 1 — zero ambiguity about where a
   claim executes): the Phase-1 invoice service operates and indexes exactly
   ONE active settlement chain at a time (the release chain — X Layer at
   ship); a claim whose `settleChainId` differs is refused at ISSUE with 400
   `INVOICE_CHAIN_NOT_ACTIVE` (the 12th reserved row; generated
   `x-error-codes` 72 → 73); payment attempts INHERIT the claim's
   settleChainId. NO per-request cross-chain routing in Phase 1 — Phase 2's
   routing table is a service change, not schema surgery.
2. **IDEMPOTENCY SCOPE + TERMINAL-RETRY RULE** (Gemini sharp check 2): the
   key namespace is scoped PER INVOICE (`(invoiceId, idempotencyKey)`); a key
   on a terminal attempt (RECEIPTED/FAILED/EXPIRED) replays the SAME terminal
   record and NEVER re-executes (a key never resurrects); a new attempt mints
   a NEW key — the next attemptSeq and a fresh nonce (R-2). Rows are
   permanent: replay-by-key never expires; the only TTLs are the 10-minute
   Order liveness clock and the attempt's own terminality — a failed/expired
   attempt never blocks a legitimate new one while retries of the SAME
   attempt stay deduplicated.
3. **MULTI-CURRENCY METRIC FROM DAY ONE** (Kimi): every attempt records
   `paymentCurrency` (null for `swap-direct`) — the USDG-face /
   USD₮0-settlement lane is measured from the FIRST receipted attempt,
   feeding the R-6 conversion-book inventory decision and Phase 2 planning.

Prose gate extended 151 → **162** (the amendment sentences are mechanized);
`spec:check-drift` PASS; `lint:tld` PASS.

**Step 2 (the event ledger) shipped against the amended locks** — additive
Prisma (`invoices`, `invoice_events`, `payment_attempts`; status NEVER
stored), the pure fold (`src/lib/server/invoice-fold.ts`), the transactional
append path with fold-as-gate + derived-RESOLVE emission
(`src/lib/server/invoice-ledger.ts`), and the property gate
`invoice:fold-property` (**125,257 assertions PASS, seeded + deterministic**:
no-unreachable-states closure over the REAL fold, totality across all
7 states x 9 kinds, independent mini-model equivalence, purity, and the
locked late-fee formula). Contracts UNTOUCHED; the live `/api` wire stays
byte-identical. Two derived-detail rulings disclosed in the intake addendum
(§8): RESOLVE-from-SETTLED validity (mooting replay-safety) and the
late-fee-on-terminal carve-out (REJECTED/VOIDED accrue nothing; DEFAULTED
accrues).

---

## 8. Work-order progress (2026-11-30 — steps 3 and 4)

**Step 3 (payment-intent service) shipped** — the EIP-712 claim crypto
(`src/lib/server/invoice-claim.ts`, canonical encodeType byte-match discipline,
independently cross-checked), the intent service (`payment-intent.ts`:
debtor-only bearer, the TEMPLATE LAW — signer = debtor, sender = creditor,
fresh nonce = attempt.nonce, expiry = mint + 600, the 1-atomic-unit round-trip
DUST LEG receipted live against the deployed SwapERC20 after the E2E refuted
the zero-value sender leg), the attempt-bound lanes (additive `attemptId` on
`/api/commit` + `/api/reveal`; the quote flow byte-identical), the 10-minute
liveness sweeper, and the five-way mapping bound in the PAYMENT event. Two
full golden paths receipted ON-CHAIN (API + browser) on local-anvil; property
gate `invoice:intent-property` **374/374**. Recorded in the worklog (Task 58).

**Step 4 (REST + MCP) shipped — the forward contract is now SERVED** (the §1
header's "not yet served / 501 PHASE_GATED" posture is historical from the
2026-11-29 cut; this supersedes it):

- **The seven `/v1` paths answer live** (`src/app/v1/**`): issue · ack|reject
  · dispute · credit-notes · payments · receivable · receivables — spec-exact
  bearer/party law (issuer submits its own claim; debtor countersigns; reads
  are two-party), role-bound EIP-712 recovery, cursor-paginated two-sided
  book. One implementation (`src/lib/server/invoice-rest.ts`) serves BOTH the
  REST routes and the MCP tools — no drift between surfaces; the step-3
  `/api` working surface shares the issue + intent cores.
- **CREDIT NOTICE landed** — the ONLY second EIP-712 type (vote #2):
  `CreditNotice(bytes32 claimHash,string creditId,uint256 amount,uint64
  issuedAt,string memo)` in the SAME D-INV-1 domain, canonical encodeType +
  hand-rolled byte-match cross-check (`invoice-claim.ts`), signature recovery
  to the referenced claim's issuer (403), claimHash binding (409).
- **The five MCP tools serve on `/api/mcp` v0.2.0** — `issue_invoice`,
  `acknowledge_invoice`, `pay_invoice`, `dispute_invoice`, `get_receivable`
  (the §6.4 locked names) — thin honest proxies over the LIVE `/v1` surface
  with bearer forwarding (the quote-plane discipline: the MCP surface never
  forks settlement logic). Hosted mini-service parity (v0.4.1, port 3020):
  the same five names in `tools/list` and handlers. Server total 11 → 16
  tools; `initialize` instructions carry the invoice family flow.
- **E2E 18/18** (`tool-results/step4-e2e.ts`): the FULL golden path through
  MCP JSON-RPC (initialize → tools/list 16 → issue_invoice →
  acknowledge_invoice → pay_invoice → get_receivable) AND direct REST (issue →
  ack → partial dispute 25 USDC → CreditNote covers the dispute → DERIVED
  RESOLVE → receivable read → listReceivables + cursor), plus typed negative
  probes (foreign chain 400, wrong countersigner 400, non-debtor bearer 403,
  foreign reader 403, no bearer 401, swap-sponsored **501**).
- **Two live findings fixed** (the E2E doing its job): (1) the intent service
  pre-empted `swap-sponsored` with 400 INVALID_PARAM — the spec and the route
  comment both pin **501 PHASE_GATED**; fixed to answer 501. (2) the step-3
  lane emissions were never registered in the error registry (the drift gate
  had not been re-run since Task 58): `settlement.ts`'s sender-mismatch
  realigned 400 → 403 (the registered `INVOICE_PARTY_MISMATCH` row's status),
  and the registry promoted the eleven emitted invoice rows reserved → live
  with CLAIM-1 cites (the promotion the reserved note called for; the sole
  reserved row is `INVOICE_JURISDICTION_RESTRICTED` — the R-4 gate is step 5),
  plus three lane codes registered (`INVOICE_STATE_INVALID`@400 template-law
  tier, `COMMIT_ATTEMPT_MISMATCH`@400, `LEDGER_INTERNAL`@500,
  `SIGNING_REQUIRES_CUSTODIAL_WALLET`@400). Generated `x-error-codes`
  73 → 77 across 6 groups.
- **Gates ALL GREEN:** E2E 18/18 · `spec:check-prose` 162/162 (the reserved-
  posture assertion updated to the fulfilled truth: rows live since the
  service ships, jurisdiction reserved until step 5) · `spec:check-drift`
  PASS · `lint:tld` PASS · `invoice:fold-property` 125,257/125,257 ·
  `invoice:intent-property` 374/374 · `registry:first-test` 42/42 ·
  attestation vectors 9/9 · eslint CLEAN · browser E2E (agent-browser): the
  REST+MCP console card renders the 7 + 5 surface, `initialize`/`tools/list`/
  `get_receivable` run live against the real server with the full fold view
  rendered, zero console/page errors, desktop + mobile viewports clean,
  footer pushed naturally. Work order next: step 5 (issuance gate), step 6
  (F1 battery), step 7 (defer-list doc).

## 9. Round-13 (2026-11-30 — the Kimi v0.4.7 adjudication lands: six blockers + five gaps)

Kimi's full read of this file ("the architecture is right, but this cut is not
clean enough to lock") was adopted in full, with the operator ruling that on
B-1/B-2 the implementation outran the document and the honest fix upgrades the
PROSE, never downgrades the registry. The amendment block in
`mvp-spec-v0.4.7.yaml` carries items (A)-(I); version stays 0.4.7:

- **(A) SERVED (B-1)** — the stale "501 PHASE_GATED until the invoice service
  ships" sentences are superseded everywhere: the forward contract was honored
  (specced 2026-11-29 before any code, served 2026-11-30 by steps 2-5). The
  501 posture survives ONLY for `swap-sponsored`. The registry rows stay live
  with their cites.
- **(B) THE FULL SURFACE DECLARED (B-2/B-5)** — the contract mount is `/v1`,
  now EIGHT paths: the bind endpoint
  `POST /v1/invoices/{invoiceId}/payments/{attemptId}/order` joined the
  contract as ORDER_SIGNED's wire path (new route; the `/api` twin is the same
  handler — one law, two mounts). The `/api/invoices` app lane is declared in
  prose (book GET, issue, demo issuer, custodial DEMO sign, attempt status).
  The three orphan registry rows got their prose parents: the
  `INVOICE_STATE_INVALID`@409 fold/machine tier, `LEDGER_INTERNAL`,
  `SIGNING_REQUIRES_CUSTODIAL_WALLET`; the generated count is ruled 77.
- **(C) TWO-TIER STATUS CONVENTION (B-3)** — template law = 400, fold/machine
  = 409: the payments POST 400 bucket lost "terminal states take no payment
  intents" (409; the code always answered 409), and the expired-window refusal
  realigned 410 → 409 (no third tier).
- **(D) AMOUNT LAW (B-4)** — `OrderTemplate.signerAmount` targets the attempt's
  amount: the outstanding at intent creation by default, or the pinned
  optional `amount` on `PaymentIntentRequest` (≤ outstanding at intent
  creation, else 400 `INVOICE_AMOUNT_INVALID`): partial intents EXIST. The
  attempt pins `intentAmount` (immutable; replays return the same template,
  R-1 — the ≤-outstanding bound lives on the CREATION branch only). The race
  is disclosed (stale-template guard at bind; concurrent full-outstanding
  attempts → surplus, out-of-band). The receipted dust leg is PINNED
  (sender.amount > 0 on-chain — INVALID_AMOUNT refuted the zero-value sender
  leg): target + 1 with a 1-unit round-trip dust leg.
- **(E) CHAIN-COUNT TRUTH (B-6)** — `ChainIdParam` says TWELVE keys: EIGHT
  live + FOUR dormant (hyperevm staged) — the "ten keys / seven live" fossil
  is retired.
- **(F) claimHash PINNED (G-1)** — `keccak256(0x19 ‖ 0x01 ‖ domainSeparator ‖
  structHash)`, the EIP-712 digest itself (reference:
  `invoice-claim.ts`), pinned on the issue path + both schemas. CV-1's
  re-bind list names the D-INV-1 domain: every pre-rekey claimHash breaks
  (disclosed, acceptable pre-mainnet).
- **(G) VOID GUARD (G-2)** — VOID refused once `paidToDate > 0` (409): a VOID
  after money moved strands debtor funds on the out-of-band path; moneyed
  claims unwind with credit notes (`creditedToDate` does not trip the guard).
- **(H) LATE-FEE CLOCK AT DEFAULT (G-3)** — the clock FREEZES at the DEFAULT
  event's recordedAt (terminals are absorbing; the base stays the live
  undisputed remainder) — two dashboards agree, by fold law.
- **(I) G-4/G-5** — Idempotency-Key declared on the payments POST parameters;
  the lexicographic cursor's non-insertion-monotonic caveat disclosed on
  `/v1/receivables`.

**Code deltas**: `invoice-fold.ts` (VOID guard + `defaultedAt` freeze),
`invoice-ledger.ts` (creation-branch amount bound), `payment-intent.ts`
(amount law + the 409 realignment), the new `/v1` bind route, REST + both MCP
surfaces carry the `amount` pass-through, `PaymentAttempt.intentAmount`
column (additive Prisma). **Gates**: `spec:check-prose` 171 → **208/208** ·
`spec:check-drift` PASS (77 codes) · `invoice:fold-property` **130,113/130,113**
(the P4 truth table now proves the freeze + the guard) ·
`invoice:intent-property` **383/383** (new P8: pinned partials, R-1 replay
identity, the stale-template guard) · `invoice:issuance-gate` 46/46 ·
`registry:first-test` 42/42 · attestation vectors 9/9 · `lint:tld` PASS ·
eslint CLEAN. The F1 battery's DEFAULT section is updated to the freeze law
(its next live run needs the dev-rail restoration — foundry + anvil — which
this environment reset removed; the dev registry was rescaffolded from the
canonical base-sepolia pins and the served surfaces answer 200).
