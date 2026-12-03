# Ops Record — Invoice Thesis Intake (Kimi dossier v1.0 × Gemini review) — adoption + phased game plan

**Status:** ADOPTED with corrections — plan record only, no implementation this pass · **Spec:** v0.4.6 standing; invoice delta queued as **v0.4.7** (work order step 1) · **Contracts:** UNTOUCHED (verified: no new on-chain surface in Phase 1)
**Provenance:** Kimi "Invoice Thesis — Directional Dossier" v1.0 (2026-11-25) + Gemini review relayed by the operator 2026-11-29; implementation authority z.ai. Load-bearing contract facts source-verified THIS PASS before adoption (see §1).
**Companion artifacts:** docs/ops/capability-graph-dossier-2026-11-23.md (declare-now machinery) · docs/ops/rehearsal-evidence-intake-2026-11-22.md (fee semantics + battery template) · contracts/src/SwapERC20.sol (settlement receipt event) · worklog Task 55.

---

## 1. Verdict

**Adopt the thesis. It is the correct next capability.** The core moves all survive review: obligation-not-ecosystem; the invoice is NOT an Order (a claim that RESOLVES into Orders); two clocks (Order.expiry = 10-min settlement liveness, InvoiceClaim.dueAt = claim maturity, timestamp never block number); Phase 1 = UNSECURED only; late fees derived off-chain, never enforced on-chain; negotiation = unsigned drafts in Phase 1; the ecosystem (factoring, anchoring, credit scores) stays deferred behind explicit gates.

The decisive economics are right: x402 owns the retail moment (request → pay → done); nobody owns the credit moment (obligation → acknowledged → settled later). The invoice layer is the first capability that is additive to EVERYTHING already validated — seven contracts, same CREATE2 addresses on eight live chains, settle selector `0x5558ecb6`, replay burn receipted — while being the first thing that makes the desk a place agents return to, not just a place they transact.

### Source verification done before adoption (never adopt on faith)

- **`Swap` event IS the settlement receipt — verified stronger than the dossier claimed** (contracts/src/SwapERC20.sol lines 147–159): `nonce (indexed)`, `signerWallet (indexed)`, `signerToken`, `signerAmount`, **`protocolFeeAmount`**, `senderWallet (indexed)`, `senderToken`, `senderAmount`, `sender`, `blockNumber`. Kimi said "the Swap event already emits the nonce"; in fact it emits the nonce, BOTH parties, BOTH legs, the FEE AMOUNT, and the block number. The event alone reconstructs the settlement proof AND the debtor's cost trail. `chainId` is not in it (implicit in the receipt's chain) — so the LEDGER records chainId alongside nonce/txHash from day one (Gemini watchout 1, adopted).
- **Sponsored-path status — precision correction to Kimi's 1b.** The claim "all 4337 validation so far is self-paid" is directionally right but imprecise: ONE sponsored userOp smoke exists via direct RPC (Task 52 honestScope); what is missing is the **receipted end-to-end sponsored settle through a PUBLIC bundler (ERC-7562 validation rules)** — that run remains queued and is the named sponsored-session invalidation risk. The conclusion stands, sharpened: **the Phase 2 SECURED gate = sponsored settle receipted through a public bundler**, plus paymaster funding sized per standing rules R-M1/R-M2 (PVG non-refund, max-prefund sizing).
- **Fee semantics — receipt-confirmed (Nov 22):** 7 bps charged to the SIGNER on top of signerAmount in the signer token; the counterparty receives the full amount. In the invoice payment shape the debtor's agent signs the Order (signer = debtor), so **creditor-net = face; debtor-cost = face + 7 bps**. `feeBearer` is a pricing TERM (who prices the fee into the deal), never a protocol path.

### z.ai corrections and refinements (beyond both reviews)

1. **R-1 Settlement mapping is 1→N, not 1↔1.** Partial payments mean an invoice maps to a LIST of attempts. Ledger model: `invoiceId → [attempts]`, each attempt `{idempotencyKey, attemptSeq, nonce, chainId, txHash, status, receiptRefs}`. Gemini watchout 2 adopted: idempotency key = client-supplied key or `(invoiceId, attemptSeq)`; a retried intent with the SAME key returns the SAME attempt — a network retry must never burn a second nonce or double-count an in-flight payment. Attempt state machine: `INTENT_CREATED → ORDER_SIGNED → SUBMITTED → RECEIPTED | FAILED | EXPIRED`.
2. **R-2 Nonce discipline: fresh nonce per attempt, never reused** — even when the previous attempt expired unburned (the bitmap only burns on success). Auditability over cleverness: every attempt is a distinct nonce, so the ledger's nonce column is a complete payment history with no exceptions to explain.
3. **R-3 Fold precedence locked BEFORE code** (Gemini watchout 3, adopted into spec-delta scope): payments reduce principal only; CREDIT_NOTE reduces principal only; the late fee is a derived read-time accrual on `outstanding − disputed` at `lateFeeBpsPerDay`; in Phase 1 fees never consume payments (they are a computed number, not a balance); DISPUTE carries a disputed amount (partial disputes allowed). One pure function over the event fold + property tests (no unreachable states; overdue/partial always derivable).
4. **R-4 Encode-not-enforce reconciliation (load-bearing for the pinned prose).** Task 53 pinned in the schema AND via `spec:check-prose`: "the registry ENCODES restrictions; it does NOT ENFORCE them." The issuance gate does NOT contradict this — the gate is **application-layer policy in the invoice service that CONSUMES encoded data and refuses**; the registry stays declarative. Fallback contract (Gemini watchout 4, adopted): restrictions present → check counterparty jurisdiction codes, refuse on overlap (`INVOICE_JURISDICTION_RESTRICTED`); metadata absent → allow + response flag `restrictionCheck: "no-attestation"`; provenance past its cadence → treat as absent + flag stale. Phase 1 rehearsal value only (X Layer stables carry no restrictions) — deliberately contained first enforcement, exactly as Kimi proposed.
5. **R-5 DEFAULT is an asserted signal** (Gemini watchout 5, adopted): API/docs must state Phase 1 DEFAULT = issuer-declared reputation signal after grace, NOT cryptographic proof of non-payment (the debtor may have paid on a rail outside the issuer's view). Decentralized default attestation stays Phase 3.
6. **R-6 Multi-currency settlement = desk-quoted conversion.** Invoice denominated USDG paid in USD₮0 works because the DESK (single market maker) quotes the conversion Order — no correspondent bank, but real desk conversion inventory on mainnet. Flag as a Wave-0 ops item: conversion-book inventory sizing for the demo market. Not a protocol change.
7. **R-7 D-INV-1 (open spec decision, my recommendation filed):** the InvoiceClaim EIP-712 domain binds to the SETTLE chain — `verifyingContract` = SwapERC20 on `settleChainId`, name `"Skia InvoiceClaim"`, version `"1"` — so a claim's signature is anchored to the rail where it resolves. Alternative (program-constant domain) rejected: it detaches claims from settlement context. Decided in the v0.4.7 delta.

## 2. Confirmed votes (dossier §6)

| # | Question | Ruling | Condition |
| --- | --- | --- | --- |
| 1 | Ack = countersign same InvoiceClaim digest | **CONFIRMED** | issuer + debtor are struct fields (role-bound signatures); ACK event records the signing role; domain per R-7/D-INV-1. No second EIP-712 type. |
| 2 | CreditNote = signed EIP-712 CreditNotice stored as event | **CONFIRMED** | one-pattern rule holds: every state-changing act is a signature + an event. |
| 3 | settlementIntent = template ID + params | **CONFIRMED** | templates: `swap-direct` (same currency), `swap-convert` (currency ≠ payment currency, `maxHops: 1`, desk-quoted per R-6), `swap-sponsored` (reserved, Phase 2). |
| 4 | Default oracle = issuer-declared after grace | **CONFIRMED** | asserted-signal framing per R-5; no protocol teeth in Phase 1. |
| 5 | Late fee = pure fold on undisputed remainder | **CONFIRMED** | precedence locked per R-3 before any code. |

## 3. Gemini watchouts — disposition (all five adopted)

1. chainId recorded from day one → ledger schema (R-1). **Adopted.**
2. Idempotent nonce allocation under retries/partials → attempt state machine + key contract (R-1, R-2). **Adopted.**
3. Fold precedence locked in spec before code → work order step 1 (R-3). **Adopted.**
4. Registry gate fallback/error contract → R-4. **Adopted.**
5. DEFAULT ambiguity → R-5. **Adopted.**

## 4. Phase plan × release cadence (operator cadence governs)

Operator cadence supersedes the dossier's: **X Layer first → Ink or Monad (+1–2 weeks) → Mantle → remaining chains → Ethereum**, hardening retro after EVERY release (the operator's own rule, now formalized: a keep/fix/remove ledger per release, Task 52-style contract-truth pass included).

Readiness asymmetry for the Wave-1 pick (operator decision): Ink awaits one small funding wave (sponsor +0.042 / relayer +0.01); Monad is deployed + battery-rehearsed but gas-priced out of the cheap tier; Mantle's promotion is already unblocked from the fee side (~$0.0028/settle) — the deferral was attention-budget, now overtaken by this plan.

### Phase 1 — "two agents create a recognized obligation that settles later" (rides Wave 0 / X Layer)

- **Spec v0.4.7 delta (step 1, includes the locks):** InvoiceClaim EIP-712 type + typehash + per-chain domain (D-INV-1), JSON Schema, event taxonomy (ISSUE, ACK, REJECT, DISPUTE, CREDIT_NOTE, RESOLVE, PAYMENT, VOID, DEFAULT), fold rules (R-3), attempt/idempotency contract (R-1/R-2), issuance-gate contract (R-4). Bump version; `spec:check-prose` extension.
- **Ledger:** append-only store (Prisma additions: invoices, invoice_events, payment_attempts — additive discipline); status = pure fold; property tests.
- **Payment-intent service:** fresh 10-min Order template per attempt, idempotent nonce allocation, `invoiceId ↔ attempt ↔ nonce ↔ txHash ↔ chainId` mapping.
- **REST + MCP:** `POST /v1/invoices`, `/{id}/ack`, `/{id}/dispute`, `/{id}/credit-notes`, `/{id}/payments`, `GET /v1/invoices/{id}/receivable`, `GET /v1/receivables`; MCP tools `issue_invoice`, `acknowledge_invoice`, `pay_invoice`, `dispute_invoice`, `get_receivable`. Additive only — existing commit/reveal lanes byte-identical.
- **Issuance gate:** registry legalClass/jurisdictionRestrictions check per R-4.
- **F1 battery (X Layer testnet, w0 issuer / w1 debtor, official tokens):** issue → ack → pay-in-full via REAL `swap()`; partial ×2 then completion; dispute → CreditNote → resolve; reject path; void path; default transition (short grace in terms). Every transition receipt-verified — the standing battery shape: execute, verify deltas, replay-burn.
- **Ship with the X Layer mainnet release.** Production study metrics: invoices issued, ack rate, time-to-ack, settlement latency, partial-payment frequency, dispute rate, default rate, and (Kimi addition, adopted 2026-11-29 same-day amendment) **multi-currency settlement usage** — the share of receipted attempts whose `templateId` is `swap-convert` / whose `paymentCurrency` differs from the claim currency — the USDG-face / USD₮0-settlement lane measured from the FIRST receipted attempt so Phase 2 planning has the data and the R-6 conversion-book inventory decision is made on numbers.
- **Ops item (R-6):** desk conversion-book inventory sizing if the multi-currency demo ships with this release.

### Phase 2 — "obligations get teeth" (rides Waves 1–2: Ink/Monad, then Mantle)

- **GATE (external, must come first):** sponsored 4337 settle receipted end-to-end through a PUBLIC bundler (ERC-7562) — not direct-RPC. Paymaster funding per R-M1/R-M2.
- SECURED class: escrow into SkiaAccount, policy-gated release at `dueAt` (after the gate).
- On-chain claim-registry contract: hash anchoring ONLY — commitments, never payloads; the privacy rule stands.
- Negotiation transcript protocol (drafts → signed transcript provenance).
- Receivable transfer via the rail (the claim itself settles through `swap()`).
- Invoice surface rides each chain release UNCHANGED — the off-chain ledger is chain-agnostic; only the per-chain domain and `settleChainId` differ.
- Retro after each release: keep/fix/remove ledger (operator rule).

### Phase 3 — "obligations become an asset class" (rides Wave 3: Arb/Base/Robinhood/Ethereum)

- Factoring/discounting surface; receivables as registry collateral rows (declare-now machinery already built — dormant rows activate as flag flips).
- Meridian creditworthiness rating over ledger history (`opinion.*` data, consumer-pays) — the three product lines (rail, registry, Meridian) converge here.
- Jurisdiction-aware routing for regulated denominations (Reg S rows already force this).

### Explicit defer list (nothing leaks forward)

| Deferred | Gate to revisit |
| --- | --- |
| Factoring / receivable transfer | Phase 3 wave |
| Arbitrator role (bilateral CreditNote only) | build a court only after commerce |
| On-chain late-fee enforcement | NEVER in the current contract set — red-flag rule stands |
| Decentralized default attestation | Phase 3 |
| Policy-triggered autonomous auto-pay | sponsored-path receipt |
| Negotiation transcript protocol | Phase 2 |
| Claim-registry anchor contract | Phase 2 |
| Session-bounded auto-pay policies | Phase 2, after the gate |

## 5. Infrastructure read (operator question answered)

- **Cloudflare — correct for what it is holding now:** DNS/TLS/edge for skia.money, the landing page (static → Pages), plus Turnstile/Email-routing when needed. No change recommended.
- **Fly — YES, warranted NOW, in parallel with the API work (not "later, maybe").** Reason: `api.skia.money` is a SERVER topology — Next.js app + Prisma/SQLite (persistent file volume) + mini-services + WebSocket behind the Caddy-gateway pattern. That deploys to Fly machines nearly as-is (`fly deploy` from GitHub Actions; persistent volume for the SQLite file; native WebSocket support), while the Cloudflare-Workers path (opennextjs + D1/Turso + Durable-Objects WS) is a genuine architecture migration that would touch auth, rate-limiting, sponsor-budget logic and the gateway topology — not worth it before signal. Sequencing: keep building locally; provision the Fly app + volume + GitHub Action the same week the API preview goes public; Cloudflare proxied CNAME `api` → Fly; apex stays Pages.
- **GitHub —** source + Actions CI. The repo's gates are already CI-gateable scripts: `lint`, `registry:first-test` (42/42), `registry:attestation-vectors` (9/9), `spec:check-prose` (55/55), `spec:check-drift`, `lint:tld`. Wire them as required checks; they are the drift-defense for exactly the class of regressions the program has been fighting.

## 6. Work order (resequenced — z.ai)

1. **Spec delta v0.4.7** — types, schemas, event taxonomy, fold rules (R-3), attempt/idempotency (R-1/R-2), gate contract (R-4), D-INV-1 ruling. Locks land HERE, before code (Gemini's own condition).
2. **Event ledger** — Prisma additions, append-only store, pure fold, property tests.
3. **Payment-intent service** — Order templates, 10-min expiry, nonce allocation, attempt machine, receipt mapping.
4. **REST + MCP** — the seven endpoints + five tools (Kimi had this third; the API depends on the intent service, so it moves to fourth).
5. **Issuance gate** — R-4 contract.
6. **F1 rehearsal battery script** — §4 Phase-1 battery, receipt-verified, X Layer testnet.
7. **Defer-list doc** — §4 table, so nothing leaks forward.

## 7. Bottom line

Launch the obligation, not the ecosystem. Phase 1 proves "an acknowledged invoice is a receivable" with two agents and real settlement on X Layer — zero contract changes, the `Swap` event (source-verified today) is already the settlement receipt including the fee; the only new trust assumption in Phase 1 is the off-chain ledger itself. Phase 2's teeth wait on exactly one external gate — the sponsored-path receipt — plus four weeks of production data. Phase 3 turns the ledger into the asset class Meridian was always going to rate. Every phase rides rails already validated; the cadence and the retro-after-every-release rule stay the operator's.

*— z.ai, implementation authority*

---

## 8. Same-day addendum (2026-11-29 evening — step 2 build pass)

The operator relayed Kimi + Gemini notes on the v0.4.7 cut; all three locks
were adopted BEFORE the step-2 code landed (spec amended in place, version
stays 0.4.7; prose gate 151 → 162):

1. **ACTIVE-CHAIN RULE (Gemini sharp check 1):** the Phase-1 invoice service
   operates and indexes exactly ONE active settlement chain at a time (the
   release chain — X Layer at ship). A claim whose `settleChainId` differs is
   refused at ISSUE with **400 `INVOICE_CHAIN_NOT_ACTIVE`** (12th reserved
   row; generated codes 72 → 73); payment attempts INHERIT the claim's
   settleChainId. **No per-request cross-chain routing exists in Phase 1** —
   Phase 2 introduces an explicit routing table as a SERVICE change, never a
   schema surgery.
2. **IDEMPOTENCY SCOPE + TERMINAL-RETRY RULE (Gemini sharp check 2):** the
   key namespace is scoped PER INVOICE (uniqueness = `(invoiceId,
   idempotencyKey)`; the same key on a different invoice names a different
   attempt). A key on a terminal attempt (RECEIPTED/FAILED/EXPIRED) replays
   the SAME terminal record and NEVER re-executes — a key never resurrects;
   a new attempt mints a NEW key (or omits the header for the derived
   `(invoiceId, attemptSeq)` key), taking the next attemptSeq and a fresh
   nonce (R-2). Rows are permanent: replay-by-key never expires; the only
   TTLs are the 10-minute Order liveness clock and the attempt's own
   terminality — a failed/expired attempt never blocks a legitimate new one.
3. **Multi-currency metric (Kimi):** every attempt records `paymentCurrency`
   (null for `swap-direct`) — §4's metrics line above is updated; the column
   is live in the ledger from the first row.

Two DERIVED-DETAIL RULINGS surfaced while proving the fold (recorded here
because the spec pins semantics, and these are the read-time details the
property tests now enforce):

- **RESOLVE is valid from ANY state with an open dispute — including
  SETTLED.** The mooting RESOLVE is appended right after the settlement event
  that drove outstanding to 0; a non-terminal guard would make that ledger
  unfoldable on replay. RESOLVE stays a pure FLAG transition (never changes
  status), so terminals remain absorbing.
- **Late-fee accrual carve-out:** REJECTED and VOIDED claims accrue NO late
  fee (a withdrawn/refused claim is not live debt — the `overdue` flag
  already carves terminals; the fee now agrees); SETTLED has a zero base
  anyway; **DEFAULTED still accrues** (the debt is recognized and unpaid).

Step 2 receipts: `src/lib/server/invoice-fold.ts` (pure fold),
`src/lib/server/invoice-ledger.ts` (transactional append, fold-as-gate),
`scripts/invoice-fold-property-test.ts` (gate `invoice:fold-property` —
125,257 assertions: no-unreachable-states closure, totality, model
equivalence, purity, locked late-fee formula), one-off storage smoke
`tool-results/invoice-ledger-smoke.ts` (37/37 against a temp DB).
