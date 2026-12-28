# Gate B flip decision — chain-130 (Unichain mainnet)

**Status:** DECIDED — founder waivers recorded 2026-12-29 (operator, in-session).
**Supersedes:** the standing red line in `docs/ops/mainnet-topology.md` ("Gate B stays OFF until
SP-02 durable state, SP-04, MG1-8, SP-08, and real signature auth pass") — that line remains
true for the evidence-gated path it described; THIS note is the dated operator decision to
proceed by waiver instead, with residual risk accepted and named.

**Rule honored:** this is a written, dated, reversible decision — not a silent override.
The flip commit references this note by path; the note is committed BEFORE (or with) the flip.

---

## 1. The five Gate B blockers — founder decision table

| # | Blocker | Decision (2026-12-29) | Residual risk accepted | Revisit trigger |
|---|---|---|---|---|
| 1 | **SP-02 durable state** | **SHIP** — registry `deployments/unichain-mainnet.json` + receipts committed (in progress; 5/5 creation txs recovered by the read-only probe, `tool-results/launch-readiness-probe-2026-12-29.json`) | none once the record commit lands | — |
| 2 | **SP-04 ceiling/exposure limits** | **WAIVED** — no per-tx cap, no transaction limit for now; revisit after traction | unbounded per-tx/per-day exposure on the execute lane while inventory is small (relayer float cap in `mainnet-topology.md` §SP-06 still bounds the hot key) | "after we gain traction" — revisit at first material volume |
| 3 | **MG1-8 evidence** | **WAIVED as launch blocker** — evidence gathered by MONITORING live transactions instead of a scripted desk run | slippage/`amountOutMinimum` enforcement is deployed code (SP-03 landed, PR #19) but has no mainnet fill/refusal record yet | first real fills supply the evidence pack (`sp08-130-desk-run.txt` structure) |
| 4 | **SP-08 independent review** | **WAIVED** — testnet testing suffices for launch | no independent post-deployment review of the funded run; the 25/25 verify receipt + 4/4 runtime keccak re-verification (2026-12-29) stand in | any anomalous tx or revert pattern |
| 5 | **Real signature auth** | **WAIVED at launch** — address-as-bearer stays; SIWE (EIP-4361) build starts in parallel and ships as the immediate follow-up (WS-G Phase 1, server v1.7.0 cut) | the R4-1 exposure: a forged bearer can drive commit/reveal or userops against a wallet; blast radius bounded by small inventory + relayer float cap + policy gates | SIWE deploy (target: days, not weeks) |

**Sequencing decision:** SP-02 first (the record), then this note, then the flip commit.

## 2. What the flip commit contains (one reviewed commit)

- `POROS_EXECUTE_ENABLED` → ON for the 130 execute lane.
- Cap configuration: **none set** (SP-04 waiver) — the F304 ceiling machinery stays in the
  codebase but no mainnet exposure table is configured. Stated explicitly, not default-by-silence.
- `rpcSubmission`: stays null until the SLA submission provider is provisioned (§9 step 4 of
  `unichain-mainnet-config.md`) — submission runs from the operator endpoint in the interim.
  This does NOT gate the flip.
- `NETWORK_BACKED_CHAIN`: gains the 130 row only when the operator points
  `SKIA_BACKED_CHAIN`/`SKIA_EVM_NETWORK` at it (operator decision at flip time).

## 3. Operational state at flip (honest inventory, verified 2026-12-29)

- Paymaster on 130: **deposit 0 ETH, stake 0, unstake delay 0** — the sponsorship float is
  EMPTY. The lane may be enabled while sponsorship cannot pay: first sponsored UserOps will
  fail at EntryPoint validation until `fund-paymaster.ts --network unichain-mainnet` runs
  (stake 0.002 ETH via the deployer `factory.adminCall` lane; deposit 0.05 ETH from the
  sponsor key — sponsor wallet confirmed at 0 ETH, funding tx is operator-side, "watch the
  blockchain" posture accepted, not treated as a blocker).
- Relayer: 1.144286 USDC + 0.0005 ETH (float cap applies).
- Treasury: 0. No user funds at risk beyond self-custodial deposits.

## 4. Wording currency after the flip

With the flip committed and this note on file, the public line changes from
"contracts deployed, unaudited, caps in force, no user funds" to the launch statement:
**"Live on mainnet. Independent audit pending. Self-custodial. Trade at your own risk."**
- "No caps in force" is TRUE only after this note + the flip commit are on main.
- The audit disclosure is unchanged and remains canonical:
  `docs/workstreams/contract-semantics-decisions.md` §4 (previously audited upstream
  components; Skia modifications and the integrated system unaudited).
- Never "audited", never "risk-free", never an endorsement of safety.

## 5. Reversibility

Any waiver here is reversible by one commit (flag OFF, caps restored). The registry record,
this note, and the receipts stay durable regardless — reversibility never touches SP-02.
