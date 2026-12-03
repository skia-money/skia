# Ops Record — The Invoice Defer List (v0.4.7 lock: nothing leaks forward)

**Status:** WORK-ORDER STEP 7 DELIVERABLE · **Spec:** v0.4.7 (Round-12 + Amendments 1–2) · **Contracts:** UNTOUCHED (zero new on-chain surface in Phase 1)
**Provenance:** docs/ops/invoice-thesis-intake-2026-11-29.md §4 ("Explicit defer list — nothing leaks forward") + the spec's generated `info.x-invoice-deferred` block (11 rows, pinned by `spec:check-prose`). Implementation authority z.ai. This doc is the OPERATIONS view: every deferred item names its gate, its holding mechanism (what keeps it shut TODAY), and the re-open procedure.

**The rule this doc enforces:** a deferred capability is NAMED (declared, specced, gated) — never half-built, never leaked into a release by accident. "Nothing leaks forward" is mechanized three ways, listed per row below. If a row's holding mechanism ever goes green without the row's gate being satisfied, THAT is a drift incident (the standing `spec:check-prose` + `spec:check-drift` CI gates catch the spec-side half; the keep/fix/remove ledger catches the ops-side half).

---

## 1. The table (deferred item → gate → holding mechanism)

| # | Deferred | Gate to revisit (the ONLY thing that opens it) | Holding mechanism (what keeps it shut today) |
| --- | --- | --- | --- |
| 1 | **SECURED invoice class** (escrow into SkiaAccount, policy-gated release at `dueAt`) | Phase 2 — sponsored 4337 settle receipted END-TO-END through a PUBLIC bundler (ERC-7562) + paymaster funding per R-M1/R-M2. Direct-RPC does NOT satisfy the gate. | `swap-sponsored` templateId answers 501 PHASE_GATED in the intent service (pre-DB check, spec-pinned); Phase-1 ships UNSECURED only; the SECURED fold path does not exist in the ledger's 7-state machine. |
| 2 | **On-chain claim-registry anchor contract** (hash commitments only — payloads never on-chain; the privacy rule stands) | Phase 2 | No contract exists in `contracts/src/` for it; the defer list names it; the privacy rule is pinned prose ("payloads never go on-chain"). |
| 3 | **Negotiation transcript protocol** (drafts → signed transcript provenance) | Phase 2 — Phase 1 ships unsigned memo drafts and a single signed ACK as the terminal accept state | The claim's `memo` is pinned prose: "NOT a negotiation transcript (Phase 2)"; DISPUTE `reason` is free text ≤ 512, ledger-recorded, never a transcript row. |
| 4 | **Receivable transfer through the rail** (the claim itself settles via `swap()`) | Phase 2 | No transfer surface: receivables are two-party reads (403 for anyone else); the ledger has no assignment event kind (the 9-kind taxonomy is LOCKED; adding one is a spec-major act). |
| 5 | **Factoring / discounting surface; receivables as registry collateral rows; Meridian creditworthiness rating** | Phase 3 wave (Arbitrum/Base/Robinhood/Ethereum) | Nothing in the Phase-1 service exposes a discount/transfer/collateral path; the registry's declare-now machinery (dormant rows) exists but no invoice rows are minted. |
| 6 | **Decentralized default attestation** | Phase 3 — Phase 1 DEFAULT is an issuer-ASSERTED reputation signal (disclosed, not proof) | The fold's DEFAULT is a pure time-gated flag (role=ISSUER, after dueAt+grace, `declaredAfterGraceSeconds` == computed gap); R-5 disclosure pinned in spec + prose gate ("NOT cryptographic proof"). |
| 7 | **Arbitrator role** | NONE in Phase 1 — bilateral CreditNote only; build a court only after commerce | RESOLVE is DERIVED-ONLY (never client-posted; no resolve endpoint exists); CREDIT_NOTE is bilateral (issuer-signed); the 9-kind taxonomy has no arbitrator act. |
| 8 | **On-chain late-fee enforcement** | NEVER in the current contract set — RED FLAG by standing rule | `lateFeeBpsPerDay` is a derived off-chain fold input (read-time, non-compounding, fees never consume payments); NO contract in the deployed set reads it; the prose gate pins "NEVER enforced on-chain". |
| 9 | **Policy-triggered autonomous auto-pay** (pull beyond a single acknowledged intent) | Phase 2, behind the sponsored-path receipt gate | Payments are debtor-initiated one at a time (intent → sign → commit → reveal); no policy object can pull; session keys cannot re-sign an Order without the debtor's act. |
| 10 | **Session-bounded auto-pay policies** | Phase 2, after the gate | Same as #9 — plus session keys are the 4337 lane's scope (maker/tokenCaps/native caps), unused by the invoice surface in Phase 1. |
| 11 | **Signed dispute/decision structs** (binding disputedAmount + the decision word into the signature) | Phase 2 upgrade alongside the transcript protocol — Phase 1 records the countersignature + ledger-recorded parameters (the DISCLOSED ledger-trust boundary) | The ledger-trust boundary is pinned prose on the ack/dispute paths and in the MCP tool descriptions; Phase 2 binds decisions into signed structs without touching the fold (a service change). |

Source of truth for the rows: `docs/mvp-spec-v0.4.7.yaml` `info.x-invoice-deferred` (hand-maintained, prose-gated: ≥ 10 rows, the ERC-7562 gate sentence, the NEVER sentence, the bilateral-CreditNote sentence — all asserted by `spec:check-prose`).

## 2. What step 5/6/7 changed on this board (and what deliberately did NOT)

- **Step 5 (R-4 issuance gate) is the deliberately contained first enforcement** — it is NOT a defer-list breach. The gate is application-layer policy CONSUMING registry-encoded `jurisdictionRestrictions` (the registry stays declarative — ENCODES, does NOT ENFORCE, pinned prose unchanged). It shipped with: the issuer-declared `counterpartyJurisdictions` field (Amendment 2, D), the governance-cadence staleness ruling (Amendment 2, E), 422 `INVOICE_JURISDICTION_RESTRICTED` promoted reserved → live (the error registry now carries ZERO reserved rows), the deterministic gate battery `invoice:issuance-gate` (46/46), and 171/171 prose assertions. Phase-1 gate value is rehearsal-only: X Layer stables carry no restrictions, so the live active chain always walks the loud `no-attestation` branch.
- **Step 6 (F1 battery) receipts the Phase-1 lane end-to-end** — 71/71 with REAL `swap()` settlements on the active rail: pay-in-full, partial ×2 → completion, dispute → CreditNote → derived RESOLVE, reject, void, default (short grace), replay-burn (`NONCE_ALREADY_USED`), and the to-the-wei on-chain deltas. One live service fix landed from the battery: the creditor's sender-leg (dust) allowance is now self-healed in `settleInvoiceSwap` (the fresh-rail `INSUFFICIENT_ALLOWANCE` revert — the exact class of finding the battery exists to catch).
- **NOT changed (the leak discipline held):** no contract byte touched; the 7-endpoint /v1 surface unchanged; VOID/DEFAULT remain ledger-level issuer acts (the battery drives them as signature + event per the one-pattern rule — NO product endpoint was minted for them, because the surface is LOCKED and they are Phase-2-adjacent acts); no SECURED path; no transfer/factoring surface; no auto-pay.

## 3. Re-open procedure (for every row, the same discipline)

1. The gate fires (an external receipt, a phase decision, or an operator call that names the row).
2. The spec moves FIRST (a new amendment block; the row's gate sentence is replaced by the receipt reference — never by silence).
3. The code lands behind the spec (additive; the defer row's holding mechanism is retired in the same change).
4. The prose gate extends (new assertions pin the new truth), `spec:check-drift` re-syncs the error registry if any new refusal code appears, and the standing batteries re-run (fold 125,257 / intent 374 / issuance-gate 46 / F1 71 / registry 42+9).
5. The worklog records the un-deferral as its own task, and this doc's table gets the row's "OPENED <date> by <receipt>" annotation.

**Nothing in Phase 1 is waiting on anything except the named gates.** The one external gate on the critical path remains #1's public-bundler receipt; every other row opens later or never.

*— z.ai, implementation authority · 2026-11-30*
