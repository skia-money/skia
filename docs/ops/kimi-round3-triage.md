# Kimi Round-3 Triage — the strategic read, claim verification, and queue assignments (2026-11-19)

| | |
| --- | --- |
| **Status** | **TRIAGED 2026-11-19.** Docs-intel items EXECUTED same-day into spec v0.4.2 (wire unchanged; sync + drift checks green). Contract-level items filed as CV-1-bundle forward contracts (no standalone redeploy). SDK and MCP items filed with designs. Two of Kimi's factual claims CORRECTED against server truth (below) — the rest adopted, mostly wholesale. |
| **Trigger** | Operator forwards Kimi round-3: "there are a couple of potential quick fixes and updates on your end as far as our docs, sdk, openapi and maybe other stuff, and then there are a couple callouts for me to do as well. pls review and let's add to our to do list where applicable, our strategy." Operator is taking the API live on Cloudflare in parallel (docs/ops/cloudflare-golive-runbook.md). |
| **Inputs** | Kimi round-3 full text (this session); Task 45 verdict probe (tool-results/round2-verdict-probe-2026-11-19.mjs/.json); Task 44 Tetrad record (docs/release-notes-v0.4.0.md); Task 34 verification runbook (docs/ops/forge-verify-runbook.md); contracts/src/SwapERC20.sol (pinned source); src/lib/server/order-crypto.ts; deployments/funding-status.json. |
| **Context note** | Kimi round-3 is based on DIRECT on-chain integration (settled two orders without the API/relayer, fresh wallets) — it complements, and where relevant corrects, their own round-2 API benchmark. The round-2 systemic claim was already rejected on evidence (Task 45); round-3's self-diagnosis ("the real answer was an authorization/hash problem, not an authorizer gap") is CONSISTENT with that verdict. |

---

## 1. Claim-by-claim verification

| # | Kimi round-3 claim | Verdict | Ground truth |
| --- | --- | --- | --- |
| 1 | Primitive sound: exact deltas, 7 bps to Treasury on top of signerAmount, sender/taker-keyed nonce burn, `NONCE_ALREADY_USED` replay, `SELF_SWAP` guard | **ADOPTED — convergent** | Matches Task 44/45 records and the contract source (fee = bps inside the signed order, charged to SIGNER on top of signerAmount; bitmap taker-keyed). Third independent reproduction of the same facts. |
| 2 | `UNAUTHORIZED` is overloaded (bad signature / wrong msg.sender / missing authorization link); distinct reverts cost nothing | **ADOPTED — supersedes SV-11** | Task 45 filed a 2-way rename (SIGNER_MISMATCH). Kimi's 3-way split is strictly better; filed as CV-1 forward contract: `SIGNATURE_INVALID` / `SENDER_MISMATCH` / `SIGNER_NOT_AUTHORIZED`. Documented in spec v0.4.2 (SwapERC20 note + schema mirror) with a self-diagnosis order. |
| 3 | Authorization model is better than its docs — open wallet-keyed delegation is the most under-marketed feature | **ADOPTED — executed** | Spec v0.4.2 documents it as a first-class feature (info.description + generated SwapERC20 note): `authorizeSigner` (session keys, custodians), `authorizeSender` (relayers, agents), public double-mappings, `swapAnySender` needing no link, non-relayer makers CAN settle. Reference doc §7. |
| 4 | No preflight — AirSwap had `check()`; a structured-failure view is the single biggest agent-UX win | **ADOPTED — forward contract** | Filed for the CV-1 re-key wave (contract change; never standalone — address churn). Spec carries it as a forward contract so agents code against it once. Interim mitigation: eth_call simulate + decode (revert taxonomy now published); SDK `dryRun` helper filed (§3). |
| 5 | "Illegible to AI agents": no verified source on any explorer, no Sourcify, no public ABI, no public repo | **ADOPTED with one precision** | Round-2's credited "all 7 contracts verified" meant BYTE-IDENTITY (deployed getCode keccak == artifact, all seven chains) — NOT explorer source verification. Task 34 record: verification is hosting-gated/key-gated (`ETHERSCAN_API_KEY` missing; ink/robinhood Blockscout instances DISABLE verification; xlayer needs OKX private API). Executed the content half: docs/settlement-interface-reference.md + docs/abi/SwapERC20.json. The explorer half is operator-gated (§4 below) — Sourcify recommended as the verifier-neutral route for the three blocked chains. |
| 6 | Commit/reveal MEV story is API-side; say it plainly | **ADOPTED — was half-done** | R4-10 already disclosed "NOT an MEV-shielding mechanism", but the Core Settlement tag still said "MEV-safe" and the Tetrad note said "MEV-safe commit" — contradicting our own honesty block. Fixed in v0.4.2 (tag + generated note): equivocation-binding; MEV posture is API-side; direct settlers get atomic settlement without it. |
| 7 | "The protocol works without you" — contracts are a public good; the moat is inventory/quotes/sponsorship/custody; the API layer is the product | **ADOPTED — positioning** | Consistent with the custody ladder and the API-first architecture. No artifact change; recorded as strategy framing (§5). |
| 8 | "the API is also the least-tested layer — idempotency, once-only wire, custody ladder, paymaster ticket flow — all unverified" | **CORRECTED IN PART** | SV-2 (once-only) and SV-3 (idempotency) are FOUR-LANE receipt-verified through the LIVE API (release-notes v0.4.0 headline 2: 400 ALREADY_REVEALED never 409; stored-response replay — all four lanes). The accurate statement: the settlement core is four-lane verified; the SPONSORSHIP/CUSTODY edges are the untested part — 4337 userOp E2E not smoked on m/b/e, external (BYO-keys) custody typed-not-verified behind the v1.7.0 SIWE gate, SV-1/4/5/6/7-10 open. Kimi tested WITHOUT the API, so they couldn't see the SV landings — the correction is data, not criticism. |
| 9 | Key hygiene: the mnemonic has been through Z.ai, Gemini, Kimi, and chat logs — fine for Sepolia, fatal elsewhere | **ADOPTED — already flagged, now scheduled** | Task 44/45 ops events (sandbox wipes; keys re-derived from git-committed .env history; mainnetAddressPolicy amended: never commit key material, fresh ceremony at mainnet). New: ROTATE the operational mnemonic AT the CV-1 redeploy wave (one ceremony, two problems — re-key + fresh keys). Operator decision. |

## 2. Executed this pass (spec v0.4.2 — wire unchanged)

- LAYER GUARANTEES stated plainly (info.description + Core Settlement tag + generated settle-verification note: "MEV-safe" retired as a qualifier — it contradicted R4-10).
- AUTHORIZATION MODEL as a first-class feature (info.description + generated SwapERC20 note).
- UNAUTHORIZED OVERLOAD disclosure + 3-way revert-split forward contract (supersedes candidate SV-11; filed for CV-1) + self-diagnosis order.
- check() preflight view filed as a CV-1 forward contract (AirSwap v4 parity).
- Round-3 independent reproduction credited (fresh-wallet settlements; nonce-burn observation CONFIRMS the documented TAKER-keyed bitmap — CV-1/SV-5 posture unchanged).
- docs/settlement-interface-reference.md + docs/abi/SwapERC20.json published (nested types, full typehash set — ORDER_TYPEHASH re-verified over the FULL encodeType = deployed 0x2584b14e…ba75 — fee model, entry points, revert taxonomy, authorization model, nonce model, integration checklist).
- Tooling repointed to v0.4.2; `spec:sync-testnet` (arbitrum-sepolia, the recorded active network) + `spec:check-drift` green; YAML re-parse valid (23 paths, 44 schemas, 4 lanes, servers = https://api.skia.money).

## 3. Filed — next passes (mine)

- **SDK pass — `dryRun`/simulate helper** (design): wrap `swap()`/`swapAnySender()` in `eth_call` (callStatic) against the settlement address, decode the string revert reason, and return it MAPPED through the error taxonomy — plus the hashOrder/hashOrderCore digest self-check inline. This makes the signing-trap failure legible client-side and bridges the gap until the on-chain `check()` ships. Rides the next SDK hardening pass (sdk-hardening-drift.md queue).
- **MCP v0.1.3 regen** (already queued): ADD — tool descriptions carry the authorization model + UNAUTHORIZED-overload/self-diagnosis guidance; consider a `skia_check_order` tool backed by the SDK dryRun (gives agents preflight BEFORE the contract has check()); typed registry outputSchema; TLD lint; error-code sync fixes. The talos item is closed (REST spec fixed in v0.4.1; MCP layer was already clean).

## 4. Operator callouts (yours)

1. **Explorer verification + Sourcify + host the ABI** (Kimi's sequencing item 1 — BEFORE the Mantle-stage public push; makes every later stage legible). One `ETHERSCAN_API_KEY` unlocks arb/base/eth sepolia via the ready-to-run runbook; Sourcify covers the three blocked chains verifier-neutrally; host `docs/abi/SwapERC20.json` + the reference doc alongside the API (e.g. api.skia.money/static or the docs Pages site).
2. **Cloudflare go-live** — in flight (cloudflare-golive-runbook.md). Unaffected by this pass; upload `docs/mvp-spec-v0.4.2.yaml` (supersedes v0.4.1 as the upload artifact — same servers block, round-7 content added).
3. **Key rotation decision** — schedule the mnemonic rotation at the CV-1 redeploy wave (§1.9). Testnet-only exposure today; the point is to never let testnet operational habits touch mainnet.
4. **Mantle-first decision timing** — internal decision inputs unchanged (deepest lane, settle-verified, ops documented); the round-3 sequencing says make contracts legible BEFORE the public integrator push, which pairs verification with the registry read-path work already queued.

## 5. Sequencing (merged strategy — ours + Kimi's, adapted to the queue)

1. **Now (parallel):** operator — Cloudflare go-live + explorer verification/Sourcify (one key + one afternoon). Me — this pass shipped; SDK dryRun pass next; MCP v0.1.3 regen.
2. **Next:** registry read-path implementation (launch product under Mantle-first) — unchanged as queue head.
3. **CV-1 re-key wave (frozen mainnet gate; ONE ceremony):** revert split (SIGNATURE_INVALID / SENDER_MISMATCH / SIGNER_NOT_AUTHORIZED) + check() preflight view + nonce re-key to signerWallet + mnemonic rotation. Never standalone redeploys (address churn).
4. **Before any external integrator touches the API:** SV queue (SV-1/4/5/6/7-10) + the 4337 userOp lane smoke on m/b/e — the sponsorship/custody edges are the real launch risk (Kimi is right about that even with the SV-2/3 correction).
5. **Positioning:** own the "works without us" posture explicitly — credible neutrality is a feature; the moat is the API layer (quotes, sponsorship, custody ladder, registry reads); document which layer gives which guarantee (done in v0.4.2).

## Deliberately NOT changed

- Every wire shape (schemas, parameters, statuses, security schemes) — zero edits in v0.4.2.
- The error registry's `UNAUTHORIZED` (transport 401) entry — the CONTRACT-level UNAUTHORIZED revert is a different surface and stays documented in the SwapERC20 note / reference doc, not the server registry (registry = server truth).
- Contracts — no redeploy; the split + check() ride CV-1.
- Round-2/3 historical docs — kept as shipped.
