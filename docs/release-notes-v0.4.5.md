# Release Notes — v0.4.5 (the contract-truth cut)

**Date:** 2026-11-19 · **Train:** Pentad-round (patch — no new phase name) ·
**Wire:** ADDITIVE ONLY — `dailyTokenLimit` (session-key request), `dailyTokenLimit`
+ `policy.makers` + `policy.tokenCaps` (SessionKeyIssued), `settlementMode`
(QuoteResponse), two new enum members (monad live, hyperevm dormant). Zero
renames, zero removals, zero shape edits. Plus server emissions for the
documented fields, and a NEW mechanized prose-truth gate.

Round-10 pass — triggered by the external reviewer (qwen4max) auditing v0.4.4
against live code. Their headline was correct and is fixed in full; their
sub-claims were individually verified before writing, and two were corrected
(honest ledger in §6). The finding: **the generated error table and the
hand-written prose disagreed about session keys — the central product claim.**

---

## 1. Session keys: the contradiction, closed at every layer

v0.4.4's error table said `SESSION_TOKEN_CAPS_REQUIRED` = "SkiaAccount v4
fails closed on swap-shaped calls without them — caps are mandatory at
issuance" (live, cited). The same document's path prose said the allowlist is
SHAPE-ONLY, "via Skia's relayer only" is NOT contract-enforceable, and
on-chain order-signer validation was "session-key v2 (queued)". The contract
does the thing the prose called queued: `_enforceOrderConstraints` parses the
AirSwap head and enforces maker + per-token budget inside `validateUserOp`
(v4 pin, BUILT 2026-11-15 — docs/session-key-architecture.md §2.1 had the
truth all along; the spec prose predated it).

Fixed in all four layers:

- **Prose regenerated (3 blocks)** — path description, `dailyLimitEth`
  description, `SessionKeyIssued.policy.note` — now describe the v4
  capability WITH the honest generation caveat: deployed fleet factories are
  **v3-generation** (shape-only, no maker/token-cap enforcement on-chain)
  until the **REQUIRED** v4 repin wave lands chain-by-chain (fleet blocker,
  receipted 2026-11-22); on v4 the relayer-only property IS
  contract-expressible via `setSessionMakers([canonical relayer])`.
- **Wire fields documented** — the server already ACCEPTED `dailyTokenLimit`
  (default 250.0, applied to every settlement token) and already RETURNED
  `dailyTokenLimit` + `policy.makers` + `policy.tokenCaps`; the schema never
  said so. Request and response now document reality.
- **Server note corrected** — the response `note` claimed v4 enforcement
  flatly; it now carries the generation caveat + the two known v1.5
  limitations (revoke-don't-regrant; budget charged at validation, no postOp
  refund).
- **Drift boundary extended** — NEW `bun run spec:check-prose` (36 assertions,
  CI-gateable): session-key prose must name `setSessionMakers` /
  `setSessionTokenCaps` / `_enforceOrderConstraints` and the v3 caveat, the
  stale "queued" claim must be absent, the wire fields must exist, chain
  facts must match the probes. The drift class that was mechanized away for
  error codes can no longer reappear in session-key prose.

**Reviewer-correction (honest ledger):** "a spec-conformant client gets 400
by construction" is FALSE — the route always binds caps (`dailyTokenLimit`
defaults, never omitted); `SESSION_TOKEN_CAPS_REQUIRED` guards the lib entry
for direct callers/misconfig and is unreachable via REST (the error row now
says so). What was true: the wire contract never documented the field, and
the prose denied the capability the error table asserted. Their proposed fix
(`tokenCaps` + `makers` on the request) also doesn't match the server shape —
the server takes ONE human-units scalar applied to every settlement token and
derives makers server-side; the real contract is now documented instead.

## 2. Chain facts — probe-verified before writing (never on faith)

- **Robinhood Chain mainnet EXISTS — id 4663.** `eth_chainId` → `0x1237` via
  `rpc.mainnet.chain.robinhood.com`, probed 2026-11-19. The v0.4.4 fact "no
  mainnet exists" is retired (it sat on the launch path — Robinhood is #3).
  The emitted `chainIdNumeric` stays **46630** for now: flipping it to 4663 is
  a queued, operator-owned payload correction under R4-26 (one deliberate
  wire change, not a prose patch).
- **Monad: mainnet 143, testnet 10143 — both probe-verified** (rpc.monad.xyz
  → `0x8f`; rpc-testnet.monadinfra.com → `0x279f`). Monad joins SkiaChainId
  as **LIVE** (8th chain): canonical set REPRODUCED 2026-11-19 from the
  recovered salts/initcodes by w0, full battery green. Registry row +
  `deployments/monad-testnet.json` land from the desk with real tx hashes
  (v0.4.6) — never fabricated.
- **HyperEVM: mainnet 999, testnet 998.** Mainnet probed live
  (rpc.hyperliquid.xyz/evm → `0x3e7` — 999, NOT the 2786 folklore); testnet
  998 desk-verified. Joins as **DORMANT** (staged: pre-furnished EP v0.7 +
  all three CREATE2 proxies; deployment pre-verified in simulation; flips
  live when the fire sequence runs).
- MCP numeric alias additions (4663 / 143 / 10143 / 998 / 999) are **queued
  for the v0.1.4 regen** so the runtime, REST, and docs move together —
  no new docs-vs-runtime drift.

## 3. Launch sequence + the Mantle rationale fix

Sequence (updated): **X Layer → Ink → Robinhood → Monad**, then
Arbitrum/Base; Ethereum last. Robinhood is SETTLE-VERIFIED (receipts banked);
Monad is deployed + rehearsed but gas-priced out of the cheap tier; HyperEVM
staged behind them (one operator faucet claim from firing).

**Mantle:** the rationale "when fee posture justifies it" was falsified by
our own fee-truth correction — 50 gwei flat, ~0.0073 MNT per approve+swap,
≈ $0.0028/settle at MNT ≈ $0.39: mid-pack, beside Base. The spec now states
the deferral on NON-fee grounds (attention budget, flow prioritization) and
marks promotion as an open operator decision. The operator corrected the
measurement in v0.4.4 but not the decision that depended on it — this cut
separates the two.

## 4. Verification-ledger sync

- **SV-5 CLOSED** — on the external round-3 two-wallet receipt (two distinct
  takers filled the same permissionless quote, each burn under the CALLER's
  bitmap): the multi-fill evidence the AUTHORIZATION MODEL paragraph already
  carried. The reviewer was right that "PENDING two-wallet receipt" and
  "CONFIRMS the TAKER-keyed bitmap" could not both stand. CV-1 rekey remains
  the mainnet gate — unaffected.
- **pendingLanes** now lists `ink-sepolia` only; Robinhood graduated with
  receipts (`0xe407d494…`, `0xd1fa9885…`, sponsored userOp `0xda71dd44…`).
- **RA-4** marked **OVERDUE BY ITS OWN RULE** ("must land before Phase 2" —
  Phase 2's read path went live with the keyless interim posture); it now
  gates the next registry milestone.
- **RouteClass** phase unified to the machine-readable x-phase-gating map
  (Phase 4); **Registry tag** says LIVE since v0.4.4.
- **Sponsored-lane scope sharpened:** the smoked sponsored userOp went
  through DIRECT-RPC `handleOps` — a PUBLIC-BUNDLER run (ERC-7562 validation
  rules, session-budget storage writes during validation) is still queued and
  is the one lane that could invalidate the sponsored session path.

## 5. Upload artifact

**Upload `docs/mvp-spec-v0.4.5.yaml` to Cloudflare** (supersedes v0.4.4 —
same servers block; additive fields only). MCP artifact unchanged:
`docs/mcp-schema-v0.1.3.json`; the v0.1.4 regen scope now also carries the
chain-alias additions recorded above.

## 6. Honest scope

- **Ink discrepancy (reviewer claim):** "your Nov-21 validation dossier
  executed full batteries on both [Ink + Robinhood]" — NO Ink receipts exist
  in-repo (readiness probe + runbook only; funding wave pending). Ink stays
  READINESS-verified until its runbook legs land with tx hashes. If the desk
  holds Ink receipts, send them and the ledger updates same-hour.
- **accountAddressFormula:** the reviewer said integrators get the wrong
  address — wrong TODAY (the deployed fleet is v3-generation, whose 2-arg
  formula the text correctly documents), right for the v4 pin (3-arg,
  `initialDefaultMaker`). The formula now carries the generation split note;
  `factory.getAddress(owner, salt)` is the SSOT.
- Monad/HyperEVM registry rows + SDK/dashboard surfacing of
  `settlementMode` are queued polish; the wire and server are truthful now.
- Still open, unchanged: CV-1 rekey (mainnet gate), SIWE v1.7.0 +
  encryption-at-rest, public-bundler sponsored E2E (ERC-7562), session-key
  narrowing bug (revoke-don't-regrant), budget-on-success refund.

## What's next (queue)

1. Operator decisions surfaced: Mantle promotion (fee posture no longer a
   blocker), RA-4 split-signer call, robinhood `chainIdNumeric` flip timing.
2. Ink funding wave → runbook legs → evidence cut (v0.4.6: Ink rows + Monad
   registry + HyperEVM fire + monad/hyperevm registry rows).
3. v4 account-factory repin wave (REQUIRED for session-key v4 enforcement on
   deployed chains).
4. MCP v0.1.4 regen: 12-vs-11 tools drift + chain alias additions.
5. Public-bundler sponsored-lane run (ERC-7562) before any integrator ships
   on the smart lane.
