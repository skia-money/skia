# Ops Record — Capability-Graph Dossier intake and implementation (2026-11-23)

**Status:** Implemented (F0 tier) · **Schema:** registry v0.1.0 → v0.2.0 (additive) · **Spec:** v0.4.6 · **First-test:** 41/41 · **Vectors:** 9/9
**Provenance:** operator-relayed dossier synthesized by Kimi from the Copilot × Qwen4Max × Copilot-rebuttal debate; independently verified inputs at dossier intake (Robinhood RHJ issuer disclosures; Tydro oracle history). Discretionary and directional — implementation authority sits with Skia core (z.ai). This record is the adoption ledger.
**Companion artifacts:** docs/release-notes-v0.4.6.md · docs/mvp-spec-v0.4.6.yaml (round-11 block) · docs/phase2/capital-state-registry-rfc-v0.1.md §9B · worklog Task 53.

---

## 1. The debate, resolved

| Position | Core claim | Verdict |
| --- | --- | --- |
| Copilot (opening) | Normalize the capability surface early (settle/stake/borrow/lend as API primitives); Stripe analogy — hide the rail, not the capability. | Partially adopt. The instinct (declare the full capability graph early) is right; the delivery mechanism (uniform booleans, advice-flavored fields) was wrong. |
| Qwen4Max | Capability booleans are a regression — they strip executor, latency, bounds. Facts-not-advice. Phase-4 surface in Phase 1 is phase debt. | **Adopt as the load-bearing discipline.** All four points survive scrutiny — and the Tydro oracle incident independently vindicates per-adapter provenance verification. |
| Copilot (rebuttal) | Capabilities + `riskModel` + `CapabilityState` enum (production / experimental / owner-only / session-bounded). "Expose them, label them accurately." | **Adopt as the reconciliation mechanism** — it is where the two positions meet (`capabilityState` on routes, labels not booleans). |

**The synthesis (adopted):** the registry declares the full capability graph NOW, as attested data; execution stays phase-gated. **Declaring is not executing.** The v0.1.0 registry already owned the machinery — `executableNow:false` + single `PHASE_GATED` code, mandatory `RouteExecutor` provenance, `listingStatus`/`DeploymentTier` separating deployed/listed/executable. The dossier's R-1/R-2 ride that machinery instead of inventing new wire.

## 2. Adoption ledger

### 2.1 Adopted as-is (dossier recommendations)

- **R-1** — extend the registry from a deployment-and-asset attestation to a **capability-and-assurance graph**: assets × capabilities × executor class × oracle provenance × legal class × maturity state. All additive; no existing field changed meaning. One canonical `quote`/`commit`/`reveal` surface preserved; `routeClass`/`class` stays the additive axis. **No per-class URLs, no protocol names in paths** (both rejected by the dossier and by us — they multiply auth, metering, and audit surface and violate the single-canonical-surface rule).
- **R-2** — Phase-4 capability rows populated NOW as **dormant, attested, phase/tier-gated rows**: X Layer staking (xETH/xBETH), X Layer + Ink lending, Robinhood stock-token collateral reach. Visible, queryable, covered by the payloadHash attestation, `executableNow:false`. Activating a venue later is a flag flip on an attested row, not an integration project.
- **R-3** — `oracleProvenance` is a **live field**, re-attested on a fixed per-row cadence and degrading past it. Implemented with the dossier's Tydro evidence as the demonstration row (chainlink primary, redstone redundancy, verified Chaos→Chainlink migration history cited; 30-day cadence).
- **Robinhood correction** — Stock Tokens are **tokenized-debt-security** (RHJ, Jersey — fully collateralised limited-recourse tracker certificates; issuer LEI 984500ADFHQZ9D6B9A29; holders bear issuer credit risk; not JFSC-authorised). Encoded as the first `legalClass: verified` rows with stored issuer-disclosure citations. Marketing precision rule adopted: say "tokenized securities," never "tokenized stocks/equities."
- **`venueRelationship`** — native vs whitelabel vs fork vs aggregator. Tydro = whitelabel of Aave v3; Aave on X Layer = native. Same engine, different trust chain — the field exists precisely so that distinction is machine-readable.
- **F0–F4 activation ladder** — implemented as the `activationTier` route axis; flags gate **activation**, not existence. The §8 gates (risk doc before code, session-key v2 before non-owner execution, CV-1/SV-5 extension, per-venue economics audit, SIWE-gated control plane) do NOT move.
- **Rejected list** — all five rejections adopted: no per-class URLs; no protocol paths; **no `COLLATERALIZED` CapitalState member** (R2 stands — a position property, not an asset state); no unlabeled advisory booleans in executable payloads; no hiding executor provenance.

### 2.2 Adopted with modifications (Skia-core additions)

These are the four places where the dossier was directionally right and we hardened the mechanism before minting rows:

1. **R-CG4 (liveness for dormant rows) — the dossier's main gap.** An attested row that nobody executes against is an attested row nobody re-verifies — Tydro rots in a dormant row exactly as it would in a live one. So dormant rows carry the same freshness clocks as live rows: `oracleProvenance` degrades on its OWN `verifyCadenceSeconds` to absent + a `staleDetail` breach. **Dormant rows rot LOUDLY, not silently.** Degradation is a read-time computation, not a runtime service — cheap to build, permanent.
2. **R-CG3 (citations are artifacts, not adjectives).** `legalClassSource: "verified"` without a stored citation is an invariant violation. Citations carry kind/uri/sha256/retrievedAt; `sha256` stays null until the document artifact is hash-pinned in-repo (same discipline as initCodeHash pins). A citation that can move (prospectus supplements) gets re-verified on cadence like oracle provenance.
3. **Enforcement posture statement (Reg S).** `jurisdictionRestrictions` is encoded as data — and the schema itself carries the posture sentence: **the registry ENCODES restrictions; it does NOT ENFORCE them.** Encoding is attestation; enforcement is a distribution-layer concern. Stated once, mechanized in the prose gate (`spec:check-prose` pins "does NOT ENFORCE"), so no reviewer can read the field as a compliance promise.
4. **F0 is data-only.** Per the dossier's own "be careful not to over-engineer" and Copilot's caution list: this release ships schema fields + rows + invariants + staleness. NO flag-flip machinery, NO SIWE control-plane work, NO adapter code — those arrive with F1 targets (queued in release notes §7). Latency/exit numbers on declared rows are **declared envelopes (policy)** replaced by measured facts at F1; everything unverifiable stays absent (addresses null, `rateBps` null, mechanics null) — the never-fabricate discipline (same rule that governs deployment JSONs).

### 2.3 Independent position (beyond the dossier)

- **The moat is the verification ledger, not the schema.** Copilot's margin note ("the attestation itself may become the product") is right, and we sharpen it: schemas are copyable; the *dated, hash-pinned verification record* — initcode derivations, codehash pins, citation hashes, oracle snapshots, receipted batteries — is the unforkable asset. Consequence implemented: every capability row carries `verificationRefs` pointing at its in-repo records. The worklog + ops-doc pattern is part of the product surface.
- **The F1 lane is where rehearsed ≠ production.** The Robinhood TSLA↔AMZN desk lane is minted at **F1** — receipts exist (Task 50), but the standing runtime stays singular; the route reports `executableNow:false` with `TIER_GATED` even though its class phase is open. Rehearsed is not a production surface, and now the wire says so mechanically.
- **Claim-or-silence.** Where the dossier gives a claim we could cite (RHJ disclosures, Tydro history) we minted it `verified` with citations; where it gives names without verifiable specifics (xBETH mechanism, X Layer staking rates, feed addresses) the rows are `asserted` or silent. No fabricated feeds, no invented decimals, no invented yields — the Monad/Robinhood rule ("never fabricated") extends to attestation rows.

## 3. What landed (implementation ledger)

- `src/lib/server/capital-registry.ts` — schema v0.2.0: new types (`LegalClass`, `VerificationSource`, `VenueRelationship`, `CapabilityState`, `ActivationTier`, `RegistryCitation`, `RegistryOracleProvenance`, `RegistryJurisdiction`, `RegistryOpinion`); Exposure + `OTHER`; backing.model + `native-gas`; asset/route optional axes; invariants (`assertAssetInvariants` + extended `assertRouteInvariants`: external-venue ⇒ venue; verified ⇒ citations; OTHER ⇒ referenceAsset; opinion ⇒ asOf; jurisdiction ⇒ non-empty); `isTierExecutable` + `TIER_GATED`; OTHER-aware `sameExposure`; per-cadence oracle degradation; 7 capability assets + 8 capability routes minted.
- `src/app/api/registry/route.ts` — exposure query accepts `OTHER`.
- `src/components/wallet/registry-card.tsx` — legalClass column (verified marker), referenceAsset hint, tier-gated badge.
- `scripts/registry-first-test.ts` — 29 → 41 checks (11 CG-* legs), counts corrected for the 8-chain seed; **41/41 PASS**.
- `scripts/check-spec-prose.ts` — 36 → 55 assertions (capability-graph prose pinned); **55/55 PASS**.
- Spec cut **v0.4.6** (round-11 block); tooling repointed (`lint:tld`, `spec:check-prose`, `spec:sync-error-codes`, `spec:sync-testnet`); `spec:check-drift` PASS; `lint:tld` PASS; eslint CLEAN.
- MCP runtime schema descriptions updated truthfully (schema v0.2.0 axes, eight canonical testnets); full MCP v0.1.4 regen stays queued.
- **Bug fixed (found by the new rows):** symbol filter uppercased the query but compared verbatim row symbols — `aUSDC` (first mixed-case symbol) silently zeroed on filtered reads. Fixed both sides.

## 4. Verification posture of the minted rows

| Claim class | Posture | Evidence |
| --- | --- | --- |
| RHJ instrument class (tokenized-debt-security, Reg S perimeter, issuer identity) | **verified** | Issuer-disclosure citation stored on the rows; independently verified at dossier intake 2026-11-23 |
| Tydro oracle history (Chaos → Chainlink + RedStone, May 2026; Chainlink primary Q2 2026) | **verified** | Dossier-cited timeline stored on the ink aUSDC row; 30-day re-attestation cadence running |
| Venue existence (Aave v3 native on X Layer; Tydro on Ink; xETH/xBETH staking) | **asserted** | Dossier-declared; contract addresses + market parameters pending-pin at F1 |
| Feed addresses, decimals, rates, exit queues | **pending-pin** | null by design — pinned by real chain reads at F1 rehearsal, never fabricated |
| TSLA↔AMZN rehearsal | **receipted** | Task 50 settle receipts; row minted F1, not production |

## 5. Open items

1. **F1 adapters** — X Layer testnet staking/lending adapters behind flags; rehearsal battery mirroring the settle battery (execute, verify, replay-burn). Waits for F1 target pins (codehash discipline applies).
2. **Flag-flip machinery + SIWE-gated control plane** — F2+ transitions; every flag flip a signed, logged event. Not built (F0 is data-only).
3. **Citation sha256 pins** — retrieve + hash + store the RHJ prospectus artifacts in-repo.
4. **Re-attestation calendar** — the 30-day clocks on declared rows now run; re-attestation = a commit that re-verifies citations and bumps `asOf`. First due 2026-12-23.
5. **RA-4 split-signer decision** — still overdue by its own rule; the capability graph does not change it (but raises the stakes: the attestation now vouches for legal-class claims).
6. **Mainnet demo jurisdiction decision** — any MAINNET public demo involving real Stock Tokens sits inside Reg S; route through a non-US-restricted path or keep the headline demo on testnet fixtures. **Decide before the mainnet date is announced, not after** (encoded as dated opinion on the rows).

## 6. Bottom line

The dossier's third option — model everything, declare everything, attest everything, execute only what has earned the right — is now the registry's actual behavior, not its aspiration. The registry is the product 0x and CoWSwap don't have: not because it executes more today, but because it is the first attested, machine-readable, *self-degrading* map of capital states across chains — where an attestation nobody maintains announces its own decay instead of lying about it.
