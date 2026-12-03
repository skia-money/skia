# Spark Integration Thesis — Phase 2 Reference (qwen's read, condensed + z.ai annotations)

> Stored 2026-11-13 (Task 35). Source: qwen's Spark strategic read + brainstorming vectors.
> REVISED 2026-11-16: qwen red-team corrections applied + z.ai repo verification; coverage matrix
> live-arbitrated (api.llama.fi/protocol/spark-savings). Full ledger in §9.
> Status: POSTURE DOC — no Spark code is on the mainnet gate path (see gameplan §1 phase discipline).

## 1. What Spark is

The institutional-grade yield and collateral layer of the Sky (formerly MakerDAO) ecosystem:
- **SparkLend** — Aave v3-family lending market optimized for Sky assets (USDS, GHO, ETH).
- **Spark Savings** — a MULTI-VAULT system: **sUSDS (Sky Savings Rate — the primary target)**,
  spUSDC, spUSDT, spPYUSD, spUSDG, spETH. Yield from RWAs + protocol revenue.
- **Tokenization** — TradFi-to-DeFi collateral bridge.

**deepseek correction #1 (adopted 2026-11-13):** Spark Savings is NOT sDAI. sDAI is the legacy
MakerDAO DSR wrapper (0x83F20F44975D03b1b09e64809B757c47f942BEeA is that OLD contract) — deprecated,
migrating, declining liquidity. **The correct Phase-II target is sUSDS**, not sDAI. Building against
the legacy contract means building against a deprecated asset.

**qwen precision (2026-11-16, external-source):** "SparkLend fully deprecated September 2026" is an
overgeneralization — the GNOSIS deployment was wound down (2026-09-14); SparkLend Ethereum mainnet is
live but small. Spark's center of gravity has moved to SLL + Savings V2 + the shared liquidity
network. Probe verdicts must never generalize a single-chain deprecation to the venue (see §5 step 0).

Why it matters to Skia: USDS/GHO are already Tier-2 assets in the stablecoin matrix; Spark is their
primary yield destination; designed for treasuries rather than degen farmers (persona match).

## 2. The four integration vectors (qwen; corrected 2026-11-16)

| # | Vector | Layer | Skia surface | Annotation (z.ai + corrections) |
|---|---|---|---|---|
| 1 | **Yield-subsidized paymaster** — treasury parks fee income in sUSDS; harvest → refill paymaster deposits | Protocol/treasury | none on the gate path | deepseek's precision holds: **"yield offsets gas over time"**, not "yield pays for gas in real time." qwen correction: paymaster deposits are **NATIVE per chain** (ETH, MNT on Mantle, OKB on X Layer) — "swap to ETH → refill" is an ETH-native-chain story; multi-chain needs per-chain native harvesting. Scale: SSR ~3.8% on early fee-income treasury is a Base ops story (sub-cent swaps) and an Ethereum rounding error ($1–20/sponsored swap) until treasury is large. The harvest loop is itself an agent mandate — **Axis 4 applies reflexively to Skia's own ops.** Post-mainnet ops improvement, not pre-mainnet work. |
| 2 | **Agent-native idle capital** — `skia_deposit_yield` / `skia_withdraw_yield` route agent floats into Spark | MCP/SDK | Phase-2 schema | The Agent Treasury primitive. `skia_yield_balance` (READ-ONLY) is reserved in v0.3.0; the deposit/withdraw pair is deferred until probe-and-settle validation + risk design. **z.ai gate (2026-11-16): on SPONSORED wallets this pair is blocked by the default sponsor policy — see §2.5 — the policy-extension decision is on the Phase-2 critical path.** |
| 3 | **sUSDS settlement rail** — settle directly in sUSDS | Token/quote-math | quote-math.ts + relayer inventory | Cheapest differentiator ("never unwrap your yield to settle"). qwen correction: **no external oracle is needed for SETTLEMENT correctness** — `convertToAssets` is contract-rate and exact base-unit settlement in an appreciating non-rebasing token is deterministic; the SSR rate source is a QUOTE/PRICING concern only. **sUSDS PASSES the RFC mechanics filter** (appreciating, non-rebasing, transferFeeBps 0, permit — validated against `RegistryMechanics` fields); the doc previously omitted mechanics validation entirely. Real blockers: quote-math, relayer inventory, economics-audit (§8), sponsor-policy pin (§2.5). Phase 2, never the mainnet gate. |
| 4 | **Flash-loan settlement** — Spark flash loan fills the shortfall inside one atomic settlement | Core | research-only | deepseek correction: flash loans are **same-chain only** — cross-chain settlement CANNOT use a single-chain flash loan. Two further blockers (qwen, verified in-repo by z.ai): (a) requires a **new executor topology** (flash-loan callback contract calling swap), not the EOA relayer path; (b) `SkiaDefaultPolicy` sponsors ONLY target == SwapERC20 — a callback contract is **not sponsorable** without a policy-contract swap (owner adminCall = governance event). Morpho's zero-fee flash loans are the superior-venue probe. Research-only until Phase 2 is boring. |

## 2.5 The sponsor-policy gate — Phase-2-CRITICAL (z.ai repo verification, 2026-11-16)

`SkiaDefaultPolicy.sol` (the default ISponsorPolicy bound to SkiaPaymaster) sponsors exactly THREE
call shapes — contract header, verified:

1. **SETTLEMENT CALL** — `target == SwapERC20` (any calldata: swap, swapAnySender, cancel, …)
2. **SETTLEMENT APPROVAL** — `target == any ERC20` AND `selector == approve` AND `spender == SwapERC20`
3. **SELF-MANAGEMENT** — `target == userOp.sender` AND `value == 0`

Consequence: an ERC-4626 `deposit()` / `withdraw()` from a **sponsored** SkiaAccount is rejected
TWICE — the execution targets the vault (shape 1 fails) and its prerequisite `approve(vault)`
approves the wrong spender (shape 2 fails).

So the Phase-2 headline pair (`skia_deposit_yield` / `skia_withdraw_yield`) on **sponsored** wallets
is blocked by the default policy on day one. Unblocked today:
- **sovereign lane** — EOA pays its own gas; no policy check applies;
- **custodial-inventory execution** — the desk moves its own float; not agent capital.

Sponsored agent-capital ACCRUE/LIQUIDATE requires a **POLICY EXTENSION**: owner adminCall, a
governance event, a new artifact pin — never a silent edit. qwen filed the policy blocker under
vector 4 (flash loans) as a Phase-3 footnote; z.ai corrects: **it gates the Phase-2 deposit/withdraw
pair too.** File the extension decision as a Phase-2 gate item next to the probe matrix.

## 3. The Agent Treasury loop — a leveraged carry trade (rewritten 2026-11-16)

```text
Idle capital → Spark Savings (sUSDS) → SparkLend collateral → borrowed USDC
→ Skia commit/reveal settlement → repay → idle capital
```

CARRY ECONOMICS (replaces the "yield never exited" framing — qwen red-team, adopted):
- **Net carry = SSR − borrow rate − Skia fee amortization** — and it can go NEGATIVE when
  utilization spikes. "Free yield" was never the honest description.
- The loop makes **settlement liveness conditional on collateral health** — a new failure mode:
  settlement can fail because collateral dropped, not because of inventory or chain.
- The risk doc (required before ANY code) must model carry + liquidation-induced settlement failure
  and surface **`netCarry` + `healthFactor` + `liquidationDistance`** — healthFactor alone is not
  enough. The MCP layer exposes all three (the `skia_yield_balance` draft carries `healthFactor`;
  add the other two).

ENFORCEMENT TIER (z.ai correction — the tier is declared, not unspecified):
- The tier question (advisory SDK vs server-enforced vs on-chain mandate) has an existing answer:
  the **on-chain mandate tier EXISTS** — session-key v1.5 (v4-generation P0-3, BUILT 2026-11-15,
  pending repin): per-key maker allowlist (owner-set, enforced in `SkiaAccount.validateUserOp`)
  + fail-closed per-token 24h outflow caps. The "session-key v2" language in older docs is the docs
  lagging the contract — the built artifact is v1.5.
- **SEQUENCE: repin v1.5 per chain BEFORE any borrow primitive ships** — an unbounded mandate plus
  leverage compounds; a fail-closed bounded mandate is the only acceptable carrier for the loop.
- z.ai flag (kept): strongest narrative ("the agent treasury never sleeps"), highest risk surface —
  it introduces a **liquidation path** into a settlement protocol. Guardrails (health-factor
  thresholds, auto-repay automation, exposure caps per agent) are designed in the risk document
  BEFORE any code, and each guardrail cites its enforcement tier explicitly.

## 4. Skia-native advantages — corrections ledger

- Deterministic addresses → an agent's WALLET exists at the SAME address on every chain. (holds)
- **Same-chain yield routing** (settle USDC → deposit into the SAME chain's vault) runs on the
  Phase-1 rail + the Phase-2 deposit pair. **Phase 1 hardening IS that prerequisite.** (holds)

**deepseek correction #2 (adopted 2026-11-13; position-level lesson KEPT, matrix SUPERSEDED):**
"deterministic addresses mean the sDAI position exists at the same address on all 7 chains" was
FALSE. Address determinism means the wallet exists everywhere; **a deposit is a per-chain
position**. The "unified yield portfolio at one address across 7 chains" SDK feature would have been
broken — never build it as stated. [The Nov-13 coverage matrix in this paragraph is superseded by
correction #4 below.]

**CORRECTION #4 (z.ai, live-arbitrated 2026-11-16):** the coverage matrix was STALE. DefiLlama
(`api.llama.fi/protocol/spark-savings`) lists Spark Savings on **8 chains: Arbitrum, Avalanche,
Base, Ethereum, Optimism, Robinhood Chain, Unichain, X Layer**. The Nov-13 matrix ("savings on
eth/arb/xlayer/robinhood; SLL-only on Base; nothing on ink/mantle") was wrong on Base (savings ARE
live there) and silent on Avalanche/Optimism/Unichain; the Ink/Mantle absence is CONFIRMED — honest
`UNSUPPORTED_CHAIN` holds there. This correction was applied against this doc's own matrix AND
against z.ai's own prior caution ("don't seed Base routes") — secondhand matrices go stale; live
corroboration + on-chain probe is the arbiter.

**CORRECTION #5 (qwen, adopted — instrument level):** deepseek #2 fixed the position level; the
INSTRUMENT is also per-chain: per-chain, per-underlying ERC-4626 vaults — Ethereum = sUSDS (USDS
underlying); Base = Base savings vault (qwen external-source: spUSDC over USDC, holding sUSDS
internally — probe-to-confirm); X Layer = spUSDC/spUSDT; Robinhood = spUSDG. "sUSDS wrapper on
Base" means integrating the BASE instrument, not sUSDS. Registry rows are PER (chain, instrument).
**z.ai schema note:** NO re-keying is needed — the current model already expresses this: rows are
keyed `(chainId, symbol)`, `backing.underlyingSymbol` carries the underlying leg, and the
four-tier deployment enum carries per-chain availability. The fix is seed-data discipline, not a
v0.2 schema change.

**CORRECTION #6 (qwen, adopted — the old cross-chain sentence was FALSE AS STATED):** "settle USDC
on Base → land on Ethereum → deposit sUSDS runs on the Phase-1 rail" is retired. Cross-chain yield
routing = per-chain settlement legs + **explicit bridge legs**, each carrying its own four-axis
label (CCTP = Circle-attested; canonical = rollup challenge window; LayerZero = DVN-set — the venue
bridge-risk taxonomy applied to our own rail). It requires an **UNBUILT, UNSPECCED bridge-adapter
layer**. DESIGN-INTENT — spec it or do not claim it. Not a route class, not phase-gated.

**CORRECTION #7 (qwen, adopted — competitive claim downgrade):** "no wallet/stack routes agents
into yield-bearing settlement today" is contradicted in spirit (Hyperlend lazy-funds detection,
Monad Agent Hub, Exchange OS unified accounts). The defensible narrow claim: **no rail settles
directly in an appreciating yield asset via commit/reveal** — that is vector 3, a quote-math
feature, NOT a moat. The moat remains the registry/assurance layer. Mark moat language
design-intent.

## 5. Technical integration path (phase labels corrected to the frozen map, 2026-11-16)

Frozen gating (mvp-spec `info.x-phase-gating` / RFC §6.6): SWAP=1 · ACCRUE/LIQUIDATE=2 ·
STAKE/UNSTAKE=3 · WRAP per-lane · COLLATERALIZE/DECOLLATERALIZE=4.

0. **PROBE DISCIPLINE (upgraded 2026-11-16, qwen adopted):** every probe checks **existence +
   liveness/sanction + instrument identity + mechanics + provenance + external attestations** —
   PRIMARY SOURCES ONLY. Falsifier: Gnosis SparkLend was DEPLOYED *AND* DEPRECATED (wound down
   2026-09-14, external-source) — existence alone is not sanction. This supersedes the old
   "getReservesData + not paused" checklist as the full bar.
1. **Probe BEFORE any integration test (deepseek correction #3, kept):** read the pool/vault
   addresses from the chain's registry → confirm instrument identity → mechanics read
   (`convertToAssets`, redeem queue shape) → confirm not paused → only then write the read-only
   test against the VERIFIED contract.
2. **Read-only probe deliverable:** instrument identity + exchange rate + liquidity depth +
   exit-queue shape per chain; record as `ROUTE_ONLY` matrix entries; `UNSUPPORTED_CHAIN` honestly
   elsewhere (ink, mantle — confirmed absent 2026-11-16).
3. **Phase 2 — deposit/withdraw wrapper (ACCRUE/LIQUIDATE, contract-direct):**
   `skia_deposit_yield` / `skia_withdraw_yield` in SDK + MCP, Ethereum-first, expand per chain as
   instruments verify. GATED ON: probe-and-settle validation window + mechanics validation (sUSDS
   passes — §2 vector 3) + **SPONSOR-POLICY EXTENSION DECISION (§2.5 — governance event; the
   sponsored lane is blocked without it; sovereign/custodial lanes are not)** + quote-math +
   relayer inventory + economics-audit (§8).
4. **Phase 4 — SparkLend borrow/repay (COLLATERALIZE/DECOLLATERALIZE, external-venue executor).**
   [The Nov-13 "Phase 3" label drifted against the frozen map — corrected 2026-11-16.]
   Venue probe: evaluate **Morpho alongside/instead of SparkLend** (sUSDS collateral markets;
   external-source). Risk doc first — §3 carry economics.
5. **Bridge-adapter layer — cross-chain yield routing:** UNSPECCED, DESIGN-INTENT. The old
   "Phase 4 — cross-chain (the moat move)" label is retired: Phase 4 is taken by
   COLLATERALIZE/DECOLLATERALIZE and cross-chain is not a route class. Each bridge leg carries its
   own four-axis label. The spec exists or the claim stays marked.

## 6. Immediate actions (adopted in gameplan; updated 2026-11-16)

1. `skia_yield_balance` reserved in MCP v0.3.0 (read-only; `UNSUPPORTED_CHAIN` honesty) — reporting
   **sUSDS** balances/APY, not sDAI. Add `netCarry` + `liquidationDistance` to the draft (§3).
2. Probe-first read (§5 step 0 checklist) before any test is written — Base instrument identity
   first (the launch-pair leg the matrix got wrong).
3. Spark deployment matrix per Skia chain → `ROUTE_ONLY` entries keyed per (chain, instrument)
   (§4 corrections #4/#5; ink/mantle = `UNSUPPORTED_CHAIN` confirmed).
4. Northstar Dossier: Spark added as the primary Phase-2 yield target (operator-owned doc).
5. Sponsor-policy extension decision filed as a Phase-2 gate item (§2.5) — owner adminCall,
   governance event, new artifact pin, never a silent edit.
6. Registry seed rows per (chain, instrument) with `backing.underlyingSymbol` filled — no schema
   re-key (§4 correction #5 z.ai note).

## 7. Mainnet-pair interaction (REWRITTEN 2026-11-16 — the launch pair is fully covered)

The Nov-13 "Spark partial on the launch pair" anxiety was a factual artifact of the stale matrix.

- **Base + Ethereum FIRST (decision):** Ethereum = sUSDS direct (SSR liquidity, instant exit
  shape); Base = the Base savings-vault instrument (probe-to-confirm; qwen external-source: spUSDC
  over USDC, holding sUSDS internally). Both legs of the launch pair are Spark-covered.
- **X Layer later wave:** spUSDC/spUSDT via the OKX distribution lane (Exchange OS read; OKX launch
  2026-09-10, external-source).
- **Robinhood:** spUSDG — the institutional lane (Credora A rating, external-source;
  jurisdictional/KYC probe).
- **Ink/Mantle:** `UNSUPPORTED_CHAIN` (confirmed absent 2026-11-16).
- **Exit-queue honesty per row:** sUSDS-direct = instant; SLL-backed vaults may queue on redeem —
  the real-world analog of the RFC's MOCKSTKUSD 3-day-exit fixture. Probe the unwind queue per
  instrument; the registry must NOT assume uniform liquidity.
- External ratings (S&P on sUSDS, Galaxy treasury allocation, Credora A on spUSDG) are
  EXTERNAL-SOURCE claims — probe-verify before any registry row carries them, and only via the
  proposed `externalAttestations[]` provenance group (RFC v0.2; a rating in free-text note would
  violate R3 facts-not-adjectives). If verified, sUSDS becomes the registry's first asset where
  Axis 2 (legal) and Axis 3 (provenance) move from `asserted` to `verified` — the assurance
  layer's first SKU (§8).

**OPERATOR CONSIDERATION (2026-11-18): Mantle-first launch weighing.** The operator is considering
Mantle as the first production footprint (smaller venue to iterate on before Base/Ethereum/Arbitrum).
NO change to this thesis's posture: Spark is ABSENT on Mantle (C-1 `UNSUPPORTED_CHAIN` holds), so §5
step 3's "Ethereum-first" yield sequence and this section's launch-pair coverage are EXPANSION-wave
sequencing, not launch-chain sequencing — the vectors activate at the Base/Ethereum wave regardless
of launch order. What a Mantle-first decision changes: (a) launch scope = registry + swap only;
(b) the sponsor-policy gate (§2.5) is moot at a Mantle launch (no Spark vault to approve) and stays
a Base-expansion gate; (c) Mantle's own instrument inventory must pass the probe discipline
(§5 step 0) before any registry row lands there; (d) if adopted, it supersedes the recorded R13
pilot decision (RFC v0.1: "Base Sepolia primary + Ethereum Sepolia validation", 2026-11-14) and
must be flipped explicitly in RFC R13 + Open Question 1 + acceptance-test step 1 +
funding-status `strategy` — decision-log discipline, never drift. Capital context (probe r2,
2026-11-18): mantle-sepolia is now the deepest-funded lane in the fleet (deployer 14.52, sponsor
10.07 native MNT; paymaster full + staked) — the funding already leans Mantle-first.

**EXTERNAL-ROUND ADDENDUM (2026-11-18): CoW paid-API lessons** — Perplexity relay, first-hand-verified
against docs.cow.fi (probe artifacts: tool-results/cow-docs-llms.txt, cow-x402.html,
cow-x402-recovery.html, cow-api.html). Annotation only; no code, no resequencing.

- **Payment chain ≠ service chain (verified):** CoW's paid quote API treats the payment network as a
  first-class enumerated concept ("Unsupported payment chain" error string; USDC-on-Base sample). For
  Mantle-first this is the architectural wedge against the strongest counterargument ("agent payment
  tooling gravity is on Base"): settlement may execute on Mantle while Edge-lane API payment is
  accepted on another network. LIMITS, stated plainly: it is an option, not a capability — the Edge
  x402 lane is payment-simulated, C3 DELIBERATE-NO stands, and paying for access ≠ funding the trade
  (the agent still needs assets on the settlement chain). Activation cost when the Edge lane goes
  live: a payment-verification abstraction keyed by (chainId, asset, scheme) — Phase 2 scope.
- **Channel/tab model → DELIBERATE-NO beside C3 (verified stateful):** CoW's "no account" means
  deposit-into-prepaid-channel + per-quote off-chain signature, with persistent channel state,
  deposits/top-ups, and withdrawal flows. That is the escrow-accounting class of state SV-2/SV-3
  exist to keep honest. Our per-request flow + SV-3 idempotency table stays the surface until
  metered volume justifies channel state — exactly the external round's own recommendation.
- **Recovery autonomy (verified: CoW's "Recover an uncertain payment" resolves via Discord, "ask the
  team to confirm" — no public read-only payment-status endpoint):** external witness for OUR
  reconciliation primitives — typed ALREADY_REVEALED (400) + order-history re-read + the SV-10
  commitId echo (queued, keeps its SV-7..10 slot, now carries this citation) +
  reconciliation-friendly SV-3 idempotency rows. Standing rule this proves: uncertain operations
  must resolve machine-readably, never through a support conversation.
- **x402 compat must be enumerated, not assumed (verified: CoW registers BatchSettlementEvmScheme):**
  a standard-x402 client supports no particular scheme by default. The C3 mainnet-gate decision
  ("skia-swap scheme inside the standard envelope") must pin version / scheme / payment network /
  asset / client implementation — checklist to append when the C3 doc is next touched.
- **Custody sentence (adopted):** the verified settlement path is Skia-held custody; the verified
  no-custody-claim path is the permissionless zero-sender lane (SV-6b: anonymous quote → commit
  binds commitId→bearer → reveal settles via swapAnySender from the binding bearer's REGISTERED
  server-custodial key); bring-your-own external wallet stays typed-not-verified (R2-13) behind
  v1.7.0. Stated plainly: the initial user is an agent operating under Skia-held or
  no-sender-binding custody — anonymous discovery/quote/commit for everyone, registered custody at
  the settlement step (until the external path passes its E2E gate).
- **Venue-adapter interface (7 ops: supported?, quote, approvals/calls, bounds, simulate, submit,
  reconcile): adopted as a Phase 3 design note beside R10's `external-venue` executor — DELIBERATE-NO
  at launch, because sponsorship policy + session-key allowlists hard-code SwapERC20
  (SkiaDefaultPolicy.sol:39, SkiaAccount.sol:237): a venue call is an authorization-design
  extension, not plumbing. Three new v0.2 schema gaps filed from this round — routeTermsType,
  erc4626RateAwareness, exitShape (source: scripts/registry-first-test.ts SCHEMA_GAPS →
  tool-results/registry-first-test/registry-schema-gaps.json, ledger now nine; historical logs
  keep "six" for the 2026-11-14 run).**

## 8. Phase-2 economics — where the revenue comes from (z.ai, 2026-11-16; DESIGN-INTENT, economics-audit gated)

The open question (qwen, 2026-11-15): USDS→sUSDS ACCRUE / sUSDS→USDS LIQUIDATE are contract-direct
transformations — **gas-only economics**. The Phase-1 revenue engine is the settlement spread
("settlement spread is the only Phase-1 revenue path" — mvp-spec); contract-direct means NO
inventory, so the spread model does not apply to transformations. Where is Phase-2 revenue?

Answer structure — three lanes, one principle: **MONETIZE ASSURANCE, NOT COMPUTATION.**

1. **THE RATED ROW (assurance lane — recommended primary).** The registry's first externally
   VERIFIED rows: sUSDS (S&P rating claim — external-source, probe-verify), spUSDG (Credora A —
   external-source). Axis 2 (legal class) + Axis 3 (provenance) move from `asserted` to `verified`
   for the first time in our own registry. Registry READS stay free (facts-not-advice; reads never
   gate); what sells is the verified row's USE: underwriting-grade capital-state data for agents
   and institutions moving serious value — the "institutions want consistency" product. Requires
   the `externalAttestations[]` provenance group in RFC v0.2 (issuer, class, reference, asOf,
   expiresAt) — logged as a v0.2 schema gap.
2. **CONVENIENCE FEE ON TRANSFORMATIONS (decision needed at the economics-audit gate).** If the
   desk executes ACCRUE/LIQUIDATE as a one-call service (sponsored, atomic with settlement,
   bounded-mandate enforced), a flat/bps convenience fee is defensible — the buyer pays for
   automation + sponsorship + enforcement, not for rate. HONESTY: DIY gas is trivial on L2, so the
   fee must price the **sponsorship cost too** (paymaster deposits are native per chain — §2.5 —
   and sponsorship is a real per-transformation cost, not zero) plus the assurance lane above.
   Never subsidize computation.
3. **DESK TRANSFORMATION INVENTORY (skia-desk executor — R10's MAINNET GATE; highest margin,
   highest risk).** Only if the desk carries transformation risk (e.g., an instant-exit desk buys
   slow-exit positions and sells immediacy — revenue = the exit-liquidity premium, the real-world
   MOCKSTKUSD 300-vs-900-bps fixture). Gated on the economics-audit "transformation inventory"
   section (R10), which must model exit-queue risk + netCarry if the inventory is collateralized.

FIRST CUSTOMER (dogfood): the operator's own treasury loop (§3) runs internally first; its
netCarry accounting IS the economics-audit evidence for lane 3.

SEQUENCE: (a) free reads + verified registry rows first (evidence flow); (b) convenience-fee
decision at the economics-audit gate; (c) skia-desk inventory only behind R10. Restated: Phase 1
monetizes SPREAD; Phase 2 monetizes ASSURANCE; computation is never the product.

## 9. Correction log — 2026-11-16 revision

| # | Correction | Source | Disposition |
|---|---|---|---|
| C-1 | §4 coverage matrix stale on Base (savings LIVE per DefiLlama: 8 chains incl. Avalanche/Optimism/Unichain the matrix omitted); Ink/Mantle absence confirmed | qwen red-team 2026-11-16 + z.ai live arbitration (api.llama.fi/protocol/spark-savings, 2026-11-16) | Matrix replaced (§4 C-4, §7) |
| C-2 | Instrument is per-chain, per-underlying (sUSDS / spUSDC / spUSDT / spUSDG) — "one instrument everywhere" error at the instrument level | qwen 2026-11-16 | §4 C-5 adopted; rows per (chain, instrument); NO schema re-key — `backing.underlyingSymbol` + deployment tier already carry it (z.ai) |
| C-3 | §5 phase labels drifted: SparkLend borrow = Phase 4 (COLLATERALIZE/DECOLLATERALIZE), not Phase 3; "Phase 4 — cross-chain" label retired (not a route class) | qwen 2026-11-16; verified vs mvp-spec x-phase-gating + RFC §6.6 (z.ai) | §5 relabeled |
| C-4 | "Cross-chain routing runs on the Phase-1 rail" FALSE AS STATED — split: same-chain (true) vs bridge-adapter (unspecced design-intent) | qwen 2026-11-16 | §4 C-6, §5 step 5 |
| C-5 | SPONSOR-POLICY GATE: SkiaDefaultPolicy pins target AND approve-spender to SwapERC20 → sponsored deposit/withdraw blocked day one; policy extension = governance event on the Phase-2 critical path | z.ai repo verification 2026-11-16 (corrects qwen's vector-4-only placement) | New §2.5; §5 step 3 gate; §6 item 5 |
| C-6 | Carry economics: net carry = SSR − borrow − fees, can go negative; settlement liveness conditional on collateral health; surface netCarry + healthFactor + liquidationDistance | qwen 2026-11-16 | §3 rewritten |
| C-7 | Enforcement tier declared: session-key v1.5 (built 2026-11-15, pending repin) IS the on-chain mandate tier; "session-key v2" naming is doc-lag; repin v1.5 before any borrow primitive | z.ai (corrects qwen's stale naming) | §3 enforcement tier |
| C-8 | Vector corrections: v1 native-token deposits (MNT/OKB) + scale + Axis-4 reflexive mandate; v3 no-oracle-for-settlement + mechanics PASS; v4 executor topology + policy blocker + Morpho venue probe | qwen 2026-11-16; policy + mechanics verified in-repo (z.ai) | §2 table updated |
| C-9 | Probe discipline upgraded: existence + sanction + instrument + mechanics + provenance + external attestations, primary sources; Gnosis "deployed AND deprecated" falsifier | qwen 2026-11-16 | §5 step 0 |
| C-10 | Competitive claim downgraded to "no rail settles directly in an appreciating yield asset via commit/reveal" (quote-math feature, not moat) | qwen 2026-11-16 | §4 C-7 |
| C-11 | External ratings (S&P / Galaxy / Credora) = external-source, probe-verify; registry carriage requires `externalAttestations[]` provenance group (R3 compliance) | qwen 2026-11-16 + z.ai | §7 marked; §8 lane 1; v0.2 gap |
| C-12 | SparkLend "fully deprecated Sept 2026" overgeneralized — Gnosis-only wind-down (2026-09-14) | qwen 2026-11-16 (external-source) | §1 precision note; §5 step 0 falsifier |

Kept correct (no edits): probe-first ordering, POSTURE status, off-gate exclusion, sUSDS-not-sDAI
(deepseek #1), per-chain positions (deepseek #2, position level), same-chain-only flash loans
(deepseek #3), vector-2 Agent Treasury primitive reservation, read-only reserve discipline.
