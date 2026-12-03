# Round-4 Contract Pass — Qwen4-max-preview review triage + change list (spec v0.3.0 → v0.3.1)

| | |
| --- | --- |
| **Status** | **EXECUTED 2026-11-15** on operator go — spec v0.3.1 shipped (`docs/mvp-spec-v0.3.1.yaml`; v0.3.0 untouched), doc corrections + RFC §9A + MCP schema v0.1.2 + release notes done, `spec:check-drift` CI green. Deviations from plan text: (1) WALLET_NOT_SMART **is** emitted — by the MCP tool layer (mcp/route.ts:480), so the table keeps it as an annotated mcp-only row while REST carries NOT_A_SMART_WALLET (CLAIM-1 beat the plan text); (2) the drift check caught SIX live codes beyond the plan's list (COMMITMENT_HASH_MISMATCH, SETTLEMENT_REQUIRES_CUSTODIAL_WALLET, SUBSCRIPTION_NOT_FOUND, BUNDLE_INCOMPLETE, UNSUPPORTED_TOKEN-500 inventory variant, QUOTE_BELOW_SPREAD_FLOOR) and the webhook DELETE is **204**, not 200 — both now server-truth rows; (3) x-error-codes upgraded from a one-time reconciliation to a GENERATED block + CI drift check per qwen addition 2; (4) CV-1 contract re-key filed as its own board item (qwen addition 1) — parallel to the Dec 2 server queue. |
| **Input** | Qwen4-max-preview review pass on `docs/mvp-spec-v0.3.0.yaml` (12 numbered findings P0#1–P2#12 + 8 P3 one-liners). |
| **Method** | Every claim verified against ground truth before verdict: the spec text, the server (`src/app/api/**`, `src/lib/server/**`), the contracts (`contracts/src/SwapERC20.sol`, `contracts/src/account/SkiaAccount.sol`), and the four referenced docs. Evidence cited by file:line below. |
| **Meta-verdict** | Qwen is right about the pattern: the honesty machinery labels *simulation* well but labels *unverified claims* as facts. Adopted as a standing rule (**CLAIM-1**): every declarative security/settlement sentence in the spec carries a ground-truth citation or is marked design-intent. Two of Qwen's factual premises were themselves wrong (see §2) — triaged, not swallowed. |

---

## 1. Verdict summary

| QW | Finding (short) | Verdict | Lands in |
| --- | --- | --- | --- |
| 1 | Auth rationale false on the working custody path | **ADOPT-M** (premise corrected — see §2.1) | R4-1/R4-2, SV-1, auth-posture doc |
| 2 | Session keys "via Skia's relayer only" unenforceable; dailyLimit ≠ volume cap | **ADOPT** | R4-3, R4-4 |
| 3 | Exactly-once depends on an optional client header; reveal state-machine holes | **ADOPT-S** (sharpened — the key is not read at all) | SV-2..SV-4, R4-5, R4-6 |
| 4 | Three nonce stories; must not state an answer before the two-wallet test | **ADOPT + TEST-GATED** | SV-5, R4-7, R4-8, deployment doc |
| 5 | The anonymous-quote happy path is an impossible triangle | **ADOPT** (code-confirmed) | R4-9, SV-6 |
| 6 | "Order details hidden until reveal" is false; two preimage designs fused | **ADOPT** | R4-10 |
| 7 | Status table violates itself (WALLET_NOT_FOUND 404 vs 400 paths) | **ADOPT-M** (fix paths, not the table — server emits 404) | R4-11, R4-12 |
| 8 | Phase-2 PRIMARY chain (base-sepolia) cannot settle on-chain | **ADOPT** | R4-13, SV-7, operator call |
| 9 | Three expiries no ordering; preimage omits chainId/protocolFee; routeClass untriggerable; no quote simulation flag | **ADOPT** | R4-14..R4-17, SV-8 |
| 10 | Attestation underspecified (canonicalization, attested subset, eternal validUntil, const version, signer blast radius) | **ADOPT** | RA-1..RA-4, R4-18 |
| 11 | Freshness per-asset but volatility per-field | **ADOPT** | RA-5, R4-19 |
| 12 | Capacity missing; latency.worst non-nullable; invariants unstated; `note` promised but absent; no ETag; closed-enums contradiction | **ADOPT** | RA-6..RA-8, R4-20 |
| P3.1 | Three fee concepts, no authority rule / net-of-fee statement | **ADOPT** (net-of-fee verified in contract) | R4-21 |
| P3.2 | Webhooks: no enum/payload/signature; SSRF surface | **ADOPT** (forward contract now; delivery engine queued) | R4-22, SV-9 |
| P3.3 | UserOpResult / smart deploy lack honesty label | **ADOPT** (server truth: always on-chain — label anyway) | R4-23 |
| P3.4 | TradeRecord lacks commitId (recovery ambiguity) | **ADOPT** | R4-24, SV-10 |
| P3.5 | No 429 on commit/reveal | **ADOPT-M** (commit HAS 429 in code — spec must add it; reveal throttle queued) | R4-11, SV-4 |
| P3.6 | amountIn/commitNonce lack patterns | **ADOPT** | R4-25 |
| P3.7 | MCP numeric aliases must be testnet ids | **ADOPT** | R4-26 |
| P3.8 | mock usdValue is a $1-peg fiction — label it | **ADOPT** | R4-27 |

---

## 2. Where Qwen's premises needed correction (triage, not swallow)

### 2.1 QW-1 premise: "userops is `security: []`" — true of the SPEC, false of the SERVER

Server truth (`src/lib/server/smart-wallets.ts:24-31`): `requireSmartWallet` runs on **userops, session-keys POST/DELETE, and deploy** — 401 without bearer, **403 unless bearer == path address**, 404 `WALLET_NOT_FOUND`, 400 `NOT_A_SMART_WALLET`. The spec's `security: []` on `/api/wallets/smart/{address}/userops` and `.../deploy` is a **docs-vs-server drift in the opposite direction** (the spec underclaims enforcement; MCP-2 says docs follow the server).

What actually remains open (and Qwen's core point survives intact):
- The bearer **is** the address string (`auth.ts:4-14`, regex check only) — identity-by-assertion. `bearer == address` enforcement is therefore **cosmetic**: anyone can claim any address. The impersonation Qwen describes happens at the bearer layer, not via an anonymous route.
- **Truly unguarded today:** `GET /api/wallets/{address}` (full balances of any custodial wallet, public), `GET /api/wallets/smart/{address}`, `GET /api/wallets/{address}/orders` (public trade history), and `POST /api/wallets/{address}/faucet` — an anonymous **write** that triggers real on-chain relayer transfers on the backed chain (griefing vector for relayer gas/inventory). The spec's `x-auth-posture.current.note` says "smart-wallet reads/userops" are unguarded — stale for userops, accurate for reads.
- The taker-side authorization on every custody path is the **server-custodial key**; the EIP-712 Order signature protects only the maker. The attack (attacker as maker signs an order offering 1 wei for the wallet's balance; forged bearer drives commit/reveal or userops; SwapERC20 transfers execute) is real. `docs/auth-posture-testnet.md` §3's sentence "A leaked bearer alone cannot move someone's tokens without a valid signature" is **false as stated** — the attacker supplies their own maker signature.

### 2.2 QW-3/QW-7 premise: the table's `INSUFFICIENT_PAYMASTER_DEPOSIT` does not exist in code

The server emits **`SPONSOR_DEPOSIT_LOW` (503)** (`src/lib/server/chain/aa-revert.ts:52-53`) and **`SPONSOR_POLICY_REJECTED` (403)** (aa-revert.ts:44-51) for AA31/AA34. `INSUFFICIENT_PAYMASTER_DEPOSIT` was a CR-14 invention — the exact MCP-2 violation class the table exists to prevent, committed by the table itself. Fix direction: rename the table row to `SPONSOR_DEPOSIT_LOW` (docs follow server), keep the 503/retryable semantics.

### 2.3 QW-7 direction: fix the paths, not the table

Server truth: `WALLET_NOT_FOUND` is emitted as **404** by `requireSmartWallet` (smart-wallets.ts:33-35) and by `GET /api/wallets/{address}`. The four paths that list it under **400** (faucet, smart deploy, session-keys POST, userops) are wrong, not the table. Additionally the server emits codes absent from the table: `SESSION_KEY_NOT_FOUND` (404, session-keys/[id]/route.ts:25), `NOT_A_SMART_WALLET` (400 — the table's `WALLET_NOT_SMART` name doesn't exist), `SMART_WALLET_NOT_CUSTODIAL` (400), `FAUCET_COOLDOWN` (429), `SPONSOR_QUOTA_EXCEEDED` (429), `NONCE_ALREADY_USED` (**409** — at a table that proudly says "NEVER 409"), `SETTLEMENT_FAILED` (502, settlement.ts:270-272), `CHAIN_UNAVAILABLE` (503, smart-account.ts:534). And `POST /api/commit` can return **403 FORBIDDEN** (sender≠bearer, commit/route.ts:72-74) and **429 RATE_LIMITED** (commit/route.ts:51-57, 1000/60s) — neither in the spec's commit responses.

---

## 3. Ground-truth findings Qwen did not have (sharpening)

1. **Idempotency-Key is not read anywhere server-side.** No header parse, no table, no TTL (`schema.prisma` has no idempotency model; grep "Idempotency" hits only doc strings). The checklist item "settles exactly once per commitId even under client retries (Idempotency-Key)" and the reveal description "Send Idempotency-Key on every attempt" describe a mechanism that **does not exist**. The parameter's own description admits "retried reveals without a key may double-settle" (spec line 1239-1241).
2. **The reveal race is real and asymmetric.** Status check is a bare read outside the tx (reveal/route.ts:93-99); the flip inside the tx is unconditional — no `where: { status: "committed" }` guard (reveal/route.ts:340-343). On the backed chain the nonce bitmap backstops (wasted gas); on **DB-ledger chains both reveals apply balance deltas** — double settlement is possible. The expiry flip also races (410 path mutates status outside any tx, reveal/route.ts:100-102).
3. **Caller-keyed nonces have a concrete economic consequence.** `nonceBitmap[taker][…]` (SwapERC20.sol:138-139); `swapAnySender` burns under `msg.sender` (line 271) — so **one signed permissionless quote is fillable once per distinct taker** (unbounded fills of one quote across takers, each pulling `signerAmount` from the relayer). Maker `cancel()` burns only the caller's own bitmap (line 367-371) — **maker cancel does not work for either entrypoint** in this contract, unlike upstream AirSwap v4 (signer-keyed). `docs/testnet-deployment.md:20-22` carries both stories in one breath ("burns under the caller's bitmap" AND "sender-keyed nonce bitmap").
4. **Session policy vs spec text.** Server-issued session selectors are **swap + swapAnySender only** (`smart-account.ts:617-626`; approve deliberately excluded — the owner op grants the settlement allowance once, per session-key-architecture.md:44-46). The spec's "trade-only allowlist (approve + swap + swapAnySender)" is wrong on `approve`. `SkiaAccount._sessionCallAllowed` checks target + selector + approve-spender only (SkiaAccount.sol:401-434) — nothing can inspect `order.signerWallet`; `dailyLimitWei` caps native value only (SkiaAccount.sol:236-238 comment says so explicitly; session-key-architecture.md:53-55 admits "no token-notional caps").
5. **The impossible triangle is code-confirmed.** Anonymous quote → `senderWallet: 0x0` (quote-service.ts:93-98); commit requires `senderWallet == bearer` (403, commit/route.ts:72-74); reveal checks the revealed `order.senderWallet` against the **signed** sender (reveal/route.ts:167-168) and recomputes the hash over fields **including senderWallet**. Checklist item 1 ("build a CommitRequest from the response alone") holds **only for bearer-bound quotes today**; the anonymous (permissionless) path cannot complete commit as specced.
6. **PHASE_GATED has zero server implementation** — fine as a forward contract, but the spec's commit 501 has no trigger rule (no `routeClass` on CommitRequest, no inference rule). Also `isNonceUsed` (settlement.ts:295-303) is exported dead code — the pre-check that would avoid wasted gas is never called.
7. **GET /api/quote sets no `Cache-Control`** (only rate-limit headers) — a GET returning a live signed bearer instrument is cacheable inventory. Qwen's `no-store` fix is adopted as-is.
8. **`GET /api/webhook/subscriptions` never validates `events`** (arbitrary strings stored), stores `secretHint` without echoing it, and nothing ever delivers — no dispatcher, no HMAC, no outbound code exists. SSRF guard is https-only (localhost/internal IPs pass). Underspecified is an understatement: it is **unimplemented** — the spec must say so, not pretend a contract exists.

---

## 4. Spec change list (R4-x)

### P0 — authority and funds

- **R4-1 — Auth truth pass (QW-1).** `x-auth-posture.current.note` rewritten to server truth: guarded set (commit, reveal, tier, payment, webhooks, **smart userops/session-keys/deploy — bearer==path 401/403**) vs unguarded set (wallet summaries, orders, smart reads, faucet); each sentence cites server file. `securitySchemes.ethSigAuth.description` + `x-auth-posture.deferred.rationale` corrected: the EIP-712 Order signature is the **maker's** authorization; **taker-side authorization is the API credential itself** (forgeable bearer today; SIWE v1.7.0). `docs/auth-posture-testnet.md` §3 bullet 2 rewritten the same way. Hardening-queue version target: **v1.7.0** (rides the SIWE cut).
- **R4-2 — Spec security declarations follow the server (QW-1).** `POST .../userops` and `POST .../deploy`: `security: []` → `ethSigAuth`, descriptions updated (bearer==path enforced server-side; the residual risk is bearer forgery, disclosed once in x-auth-posture — not per-path). Faucet/orders/wallet reads stay `security: []` with "unguarded by decision (testnet); griefing note on faucet's on-chain relayer transfers".
- **R4-3 — Session-key policy honesty (QW-2).** `SessionKeyIssued.policy.note` and the session-keys POST description rewritten: allowlist is **shape-only** (target + selector + approve-spender guard, SkiaAccount.sol:401-434); **"via Skia's relayer only" is NOT contract-enforceable** — the property holds only when ops are composed from server-obtained quotes; a raw-userops session key can fill ANY maker-signed order, including one the key holder made themselves. Selectors corrected to **swap + swapAnySender** (approve excluded — owner op grants the allowance once; v2-generation accounts fail closed on session approvals). Session-key v2 option noted: on-chain order-signer validation (parse swap calldata, require signer ∈ relayer ∪ authorizedSigner[relayer]).
- **R4-4 — dailyLimit semantics (QW-2).** `dailyLimitEth` description: "NATIVE-VALUE cap per rolling 24h (SkiaAccount.validateUserOp). NOT an ERC-20 trade-volume cap — token-notional caps are session-key v2 (docs/session-key-architecture.md §'v1 limitations'). An agent reading this as a spend cap is wrong by design."

### P0 — settlement correctness

- **R4-5 — Once-only is a server invariant (QW-3).** Checklist item 2 and `/api/reveal` description rewritten: "Settles exactly once per commitId — a SERVER invariant (transactional claim-before-execute; SV-2). Idempotency-Key is a **response-replay aid**, not the correctness mechanism." IdempotencyKey parameter: scope = one logical reveal (commitId), TTL = commitment lifetime, same-key-different-body → 400 `IDEMPOTENCY_REUSED` (SV-3), still optional wire-wise but the invariant no longer depends on it.
- **R4-6 — Reveal state machine completed (QW-3 + §2.2).** `/api/reveal` responses gain: **409 `NONCE_ALREADY_USED`** (taker self-settled the signed order first — the advertised exit capability; commitId burned, agent re-quotes), **502 `SETTLEMENT_FAILED`** (on-chain revert, receipt not 0x1), **503 `SPONSOR_DEPOSIT_LOW`** (sponsored lane, replaces the invented `INSUFFICIENT_PAYMASTER_DEPOSIT`), **503 `CHAIN_UNAVAILABLE`** (RPC path). x-error-codes table rows added/renamed accordingly (`INSUFFICIENT_PAYMASTER_DEPOSIT` row deleted — never emitted; §2.2).
- **R4-7 — Nonce sentence, test-gated (QW-4).** The spec must not state the nonce answer before the two-wallet test is green (test lives with the hardening queue; SV-5 owns the runbook line). Placeholder structure shipped now: per-entrypoint sentences marked `x-verification: pending two-wallet test`; after green, the generated-block SwapERC20 note (via `scripts/sync-x-testnet.ts` — generated blocks are never hand-edited) states: `swap()` burns under the bound sender's bitmap; `swapAnySender()` burns under the CALLER's bitmap; consequences — one permissionless quote is fillable once PER DISTINCT TAKER (relayer multi-fill hazard), maker `cancel()` does not reach either bitmap (upstream-v4 divergence, signer-keyed). `docs/testnet-deployment.md` line 20-22 de-duplicated the same way.
- **R4-8 — Quote cache honesty (QW-4).** `GET /api/quote` 200 gains `Cache-Control: no-store` header declaration (SV-6 wires it); description sentence: "the response embeds a live signed bearer instrument — never cached."
- **R4-9 — Zero-sender triangle resolved (QW-5).** Two quote forms documented on QuoteResponse.unsignedIntent.senderWallet + commit + reveal: (a) **sender-bound** (bearer present at quote): senderWallet = bearer; commit matches (ORDER_SENDER_MISMATCH family stays at reveal); reveal executes `swap()`; self-settleable exit capability applies to THIS form. (b) **zero-sender / permissionless** (anonymous quote): senderWallet = 0x0 AS SIGNED; the sender-match check is EXEMPT at commit (the maker signature covers 0x0 and cannot be re-signed); commit binds commitId → authenticated bearer; reveal executes `swapAnySender()` (entryPoint rule stated on RevealResponse.entryPoint). Checklist item 1 re-worded to the true claim ("from the response alone" = zero-sender form; bearer-bound quotes bind the bearer). Server rule lands with **SV-6b** (commit stores as-signed + binding; reveal resolves entryPoint from stored sender) — spec carries the target contract with the gap flagged, per forward-contract rule 5.
- **R4-10 — Drop the MEV claim, fuse the preimage story (QW-6).** Commit summary "order details hidden until reveal" → "commit binds an intent to a taker under an expiry window"; info.description "MEV-safe commit/reveal" → "commit/reveal settlement with equivocation-binding" (NO confidentiality: the commit body carries all nine preimage fields in plaintext; the withheld pieces are the makerSignature, the AirSwap order nonce, and protocolFee; sender-bound P2P orders have no sandwich surface anyway — fixed signed price, no pool). ONE preimage description kept: CommitRequest body fully determines the preimage; at reveal the SERVER's stored commitNonce + commitmentExpiry are authoritative and the revealed order fields must reproduce the stored hash. 9-field rule untouched (do-not-regress).

### P0/P1 — table and path reconciliation

- **R4-11 — Commit/reveal path responses to server truth (QW-7, P3.5).** Commit: add **403 FORBIDDEN** (sender≠bearer — commit/route.ts:72-74) and **429 RATE_LIMITED** (1000/60s — commit/route.ts:51-57). Reveal 429: not emitted today (SV-4 adds a throttle; response pre-declared under the same forward-contract rule).
- **R4-12 — x-error-codes reconciliation (QW-7 + §2.3).** Table rows: add `SESSION_KEY_NOT_FOUND` 404, `NOT_A_SMART_WALLET` 400 (replaces `WALLET_NOT_SMART` — never emitted), `SMART_WALLET_NOT_CUSTODIAL` 400, `NONCE_ALREADY_USED` 409, `SETTLEMENT_FAILED` 502, `CHAIN_UNAVAILABLE` 503, `FAUCET_COOLDOWN` 429, `SPONSOR_QUOTA_EXCEEDED` 429, `IDEMPOTENCY_REUSED` 400 (SV-3), rename `INSUFFICIENT_PAYMASTER_DEPOSIT` → `SPONSOR_DEPOSIT_LOW` 503. Paths fixed to 404 where the server 404s (faucet, smart deploy, session-keys POST, userops); session-key revoke path text cites `SESSION_KEY_NOT_FOUND`.

### P1 — pilot chain, expiries, gating honesty

- **R4-13 — Pilot/settlement contradiction made explicit (QW-8).** x-testnet + `SupportedChain` note: "base-sepolia is the Phase-2 PRIMARY pilot but the ACTIVE settlement network is arbitrum-sepolia — every other live key settles DB-simulated (isChainBacked, network.ts:243-251). The Phase-2 capital-state first test on Base is SIMULATED until the operator flips `SKIA_EVM_NETWORK=base-sepolia` (one env line + one sync re-run) or per-chain reveal ships (SV-7). Operator call: flip at Phase-2 start." Spec stops short of asserting Base can settle.
- **R4-14 — Expiry ordering invariant (QW-9).** Stated on CommitResponse/RevealRequest: `revealDeadline ≤ commitmentExpiry == order.expiry` (commitmentExpiry is the hashed quote expiry; revealDeadline is the server's settlement window inside it). SV-8 verifies the server actually enforces this ordering and that expired-at-reveal maps to a real code (not a raw 500); the invariant sentence is pinned to that verification.
- **R4-15 — Preimage frozen, explicitly (QW-9).** Decision recorded on CommitRequest.commitmentHash: `chainId` and `protocolFee` are deliberately NOT preimage fields (frozen for v0.3.x — hash parity proven live 32/32, do-not-regress). Consequence documented: the commitment is chain-agnostic under deterministic same-address deployments; `CommitRequest.chainId` is ADVISORY (routing/echo only, never a signature domain — R2-2). Mainnet gate revisit noted (adding chainId = v2 preimage break, decided BEFORE mainnet, never after).
- **R4-16 — routeClass inference rule (QW-9).** Commit 501 description: Phase-1 trigger set is EMPTY; inference rule = every `/api/commit` body is SWAP-class until registry routes activate; when the registry lands, class inference comes from the route table (asset pair + capitalState), and an optional additive `routeClass` field may be declared then. No required-field change (additive-only).
- **R4-17 — Quote settlement honesty flag (QW-9).** QuoteResponse gains additive `settlementMode: { enum: [on-chain, simulated] }` — "whether committing THIS quote settles on-chain (isChainBacked) or DB-simulated; the agent decides at quote time, not at reveal" (SV-8 echoes it server-side).

### P2 — registry forward contract (schema edits before freeze)

- **R4-18 — RegistryAttestation tightened (QW-10).** `payloadHash` description: "keccak256 over the **RFC 8785 (JCS)** canonical JSON serialization (UTF-8) of the attested payload = `assets[]` + `routes[]` MINUS the read-computed fields (`executableNow`, `stale`, attestation envelope itself). Test vectors ship with the registry implementation (script-born, `scripts/registry-attestation-vectors.ts`)." `validUntil`: **required, non-null, TTL ≤ 24h** (governance cadence). `registryVersion`: `const "0.1.0"` → `type: string, pattern: "^\d+\.\d+\.\d+$"` + additive-major policy sentence. Signer note: "same builder key = no new trust root but NEW blast radius (topology AND asset facts); key decision + rotation runbook = RA-4, still an operator call."
- **R4-19 — Per-field freshness (QW-11).** RegistryAsset groups gain optional `asOf` (backing, control, reach — yield already carries it); FreshnessClass description gains the SLO table (volatile ≤ 1h, governance ≤ 30d, code-pinned = upgrade-attestation-bound); `RegistryResponse.stale` becomes object-shaped ADDITIVE sibling `staleDetail: { group, ageSeconds, breach }[]` while top-level `stale` stays boolean (wire stability); SLO breach ⇒ group degrades to null + breach entry (honest emptiness over stale data).
- **R4-20 — Route capacity + invariants (QW-12).** RegistryRoute gains `minAmountBase` / `maxAmountBase` (base-unit strings; **null = unbounded, allowed only for contract-direct**; skia-desk routes MUST bound — the unbounded free option dies here; ties to the economics-audit inventory). `latencySeconds.worst` → nullable (null = unbounded queue — the honest shape for exit queues). Invariants stated: `reversible: true ⇒ reverseRouteId ≠ null`; `sameExposure` is COMPUTED from re-attested exposures at read (never stored — same rule as executableNow); RegistryResponse gains `note: string | null` (dormant-query promise honored); ETag = `payloadHash` header declared; pagination deferred with a payload-bound note; every enum description's "closed set; additive members" contradiction replaced with `x-extensible: true` + strict-codegen guidance (treat unknown members as the enum's `other`/fallback where one exists).

### P3 — one-liners

- **R4-21 — Fee authority (QW-P3.1).** QuoteResponse gains additive `costBreakdown: { spreadBps, dynamicFeeBps, protocolFeeBps, amountOutNetBase }` + authority sentence verified against SwapERC20.sol:35-38: `amountOut` is NET of the Skia spread; `protocolFee` is charged to the **SIGNER on-chain, on top of signerAmount** (fee-on-signer) and does NOT reduce taker proceeds; `fee` (negotiated bps) is the input, `dynamicFeeApplied` the applied value — three names, one authority chain, stated.
- **R4-22 — Webhook forward contract (QW-P3.2).** Honest framing first: **no delivery engine exists today** (no dispatcher, no signature — §3.8). The contract frozen NOW: `events` enum `["order.executed", "wallet.created", "session_key.revoked"]` (extensible), delivery envelope `{ id, type, createdAt, data }`, **HMAC-SHA256 `X-Skia-Signature`** with the secret RETURNED at creation (`secretHint` deprecated — it never was a secret), SSRF rule (https-only + private/IP-range blocklist). Delivery engine = SV-9 (hardening queue); spec marks the surface "contract frozen, delivery pending".
- **R4-23 — Userops honesty labels (QW-P3.3).** `UserOpResult` + deploy response gain additive `onChain: true` (constant — server truth: these lanes are ALWAYS real EntryPoint ops; labeled for pattern consistency, not duality).
- **R4-24 — TradeRecord.commitId (QW-P3.4).** Additive optional `commitId` — makes the ALREADY_REVEALED recovery path ("re-read order history") unambiguous under retries (SV-10 wires the echo).
- **R4-25 — Input patterns (QW-P3.6).** `AmountIn`: `^\d+(\.\d+)?$` (decimal string). `CommitRequest.commitNonce`: `^0x[0-9a-fA-F]{64}$` (bytes32). AddressPath unchanged.
- **R4-26 — MCP alias discipline (QW-P3.7).** ChainIdParam/MCP schema note: numeric EIP-155 aliases resolve to **TESTNET** `settlementChainIdNumeric` values only; mainnet labels are forbidden pre-mainnet (MCP schema v0.1.2 carries the same sentence).
- **R4-27 — usdValue fiction labeled (QW-P3.8).** `BalanceEntry.usdValue`: "computed at the $1.00 testnet peg — a FICTION for mock tokens, not a price oracle; never displayed as market value."

---

## 5. Server items filed to the hardening queue (SV-x) — Dec 2 operator day

| ID | Item | Priority | Source |
| --- | --- | --- | --- |
| SV-1 | Faucet write-guard decision (anonymous griefer drives real relayer transfers on the backed chain) — keep-open-by-design or bearer-gate; decide, then spec follows | P1 | QW-1 |
| SV-2 | **LANDED 2026-11-18 (ahead of the Dec-2 queue): transactional claim-before-execute in /api/reveal** — guarded `updateMany` claims committed→settling before ANY settlement executes; losers get ALREADY_REVEALED; failed settlements RELEASE the claim; crashed claims reclaim after a 180s TTL; the expiry-flip race is folded into the claim | ~~P0~~ **DONE** | QW-3 |
| SV-3 | **LANDED 2026-11-18: Idempotency table** (`IdempotencyKey` Prisma model — key, commitId scope, bearer-scoped, bodyHash, TTL = commitment lifetime; same-key-different-body/caller → `IDEMPOTENCY_REUSED` 400; row written at completion only, store failure never affects correctness) | ~~P0~~ **DONE** | QW-3 |
| SV-4 | Rate-limit /api/reveal (commit already throttles at 1000/60s) | P1 | QW-P3.5 |
| SV-5 | **Two-wallet nonce test** (the arbiter): sender-bound fill + permissionless fill + same-quote-second-taker + maker-cancel probe; then R4-7's sentences un-mark | **P0** | QW-4 |
| SV-6 | `Cache-Control: no-store` on GET /api/quote | P0 (trivial) | QW-4 |
| SV-6b | **LANDED 2026-11-18: zero-sender commit/reveal binding** (R4-9's server rule): commit accepts the as-signed 0x0 form and stores `Commitment.bearerAddress` (commitId → bearer); reveal authenticates the BINDING (zero-sender) or sender == bearer (sender-bound); entryPoint resolves from the STORED commit sender; error-registry ORDER_SENDER_MISMATCH text corrected to server truth | ~~P0~~ **DONE** | QW-5 |
| SV-7 | Per-chain reveal capability evaluation (or the operator env flip to base-sepolia at Phase-2 start — the cheap path) | P1 | QW-8 |
| SV-8 | Expiry-ordering enforcement verification + revert-map completeness pass (every SwapERC20/AA revert string → documented code; call the dead `isNonceUsed` pre-check or delete it) | P1 | QW-9 |
| SV-9 | Webhook delivery engine (enum + envelope + HMAC + SSRF blocklist) per R4-22 | P2 | QW-P3.2 |
| SV-10 | orders route echoes `commitId`; quote echoes `settlementMode`; userops/deploy echo `onChain: true` | P1 | R4-17/23/24 |

## 6. RFC amendments (RA-x) — `docs/phase2/capital-state-registry-rfc-v0.1.md` gets an §9 amendment section

- **RA-1** — Canonicalization named (JCS/RFC 8785, UTF-8, keccak256) + attested subset (assets+routes minus read-computed fields) + test vectors (QW-10).
- **RA-2** — `validUntil` required, ≤ 24h; eternal attestations die (QW-10).
- **RA-3** — `registryVersion` semver + additive-major policy (QW-10).
- **RA-4** — Signing key decision sharpened: reuse-builder-key vs split-signer vs rotate-runbook — one must LAND before Phase 2; the "no new trust root" claim stays but the blast-radius sentence is added (builder key vouches topology AND asset facts) (QW-10; upgrades open call §5.4 of the round-3 list from "confirm reuse" to "decide among three named options").
- **RA-5** — Per-group `asOf` + source, per-class SLO, degrade-to-unavailable (QW-11).
- **RA-6** — Route capacity bounds; `worst` nullable; reversible⇒reverseRouteId invariant (QW-12).
- **RA-7** — `sameExposure` computed-not-stored; `note` field; ETag=payloadHash; x-extensible enums (QW-12).

## 7. Stability ledger (do-not-regress additions)

| Item | Verdict |
| --- | --- |
| 9-field CommitRequest + preimage field set (incl. chainId/protocolFee EXCLUSION) | Frozen for v0.3.x — R4-15 documents the exclusion as deliberate |
| `unsignedIntent` wire name, `x402Version` naming, AirSwapOrder field names | Untouched |
| ALREADY_REVEALED = 400 never 409 | **Stands** — `NONCE_ALREADY_USED` (the on-chain revert code) is a DIFFERENT condition at 409; table gains a disambiguation sentence so the "never 409" rule isn't misread |
| Registry reads never gate; facts-not-advice; null-as-fact | Untouched — R4-18..R4-20 tighten, none weaken |
| Bearer posture | Stays for testnet; R4-1 corrects the CLAIMS about it, not the posture |

## 8. Execution order (on operator go)

1. **Spec pass** R4-1..R4-27 (one pass, no intermediate version; target file `docs/mvp-spec-v0.3.0.yaml` bumped to `info.version: 0.3.1`; v0.3.0 stays untouched as the historical record — same precedent as v0.1.0).
2. **Doc corrections** in the same pass: `docs/auth-posture-testnet.md` §3, `docs/testnet-deployment.md` nonce lines, release-notes addendum.
3. **Server items** SV-2/SV-3/SV-5/SV-6/SV-6b land with the hardening queue (Dec 2); SV-1/SV-4/SV-7/SV-8/SV-10 after; SV-9 last.
4. **RFC §9 amendment** RA-1..RA-7 (doc-only, no schema churn — the spec mirrors R4-18..R4-20).
5. **Verify:** YAML parse + ref/resolution sweep; server-truth re-check of every table row (MCP-2 discipline — including the rows THIS pass adds); `x-verification: pending two-wallet test` markers cleared only by SV-5 green; release-notes v0.3.1 changelog.

## 9. Operator calls opened/updated by this pass

1. **Faucet posture** (SV-1) — anonymous by design vs gated.
2. **Pilot flip timing** (R4-13/SV-7) — flip `SKIA_EVM_NETWORK=base-sepolia` at Phase-2 start (recommended) vs per-chain reveal work.
3. **Registry signing key** (RA-4) — decide among reuse / split / runbook before Phase 2 (was open as round-3 §5.4; now a three-option decision).
4. **Nonce sentence authority** (SV-5) — the two-wallet test gates the generated-block text; no spec sentence ships before green.

## 10. LANDING UPDATE — SV-2 / SV-3 / SV-6b (2026-11-18, operator go)

The three P0 commit/reveal items landed ahead of the Dec-2 queue, as one migration + one coordinated route pass:

- **Schema:** `Commitment.bearerAddress` (SV-6b binding) + `Commitment.settlingAt` (SV-2 claim timestamp/TTL reclaim) + new `IdempotencyKey` model (SV-3). `db:push` green.
- **Commit route:** zero-sender form (senderWallet 0x0 as-signed) accepted; bearer bound on EVERY commit (sender-bound commits bind their own address). The sender-match exemption is exactly the R4-9 rule — the maker signature covers 0x0 and cannot be re-signed.
- **Reveal route:** transactional claim (guarded `updateMany`, OR-branches: committed+unexpired / stale-settling reclaim) BEFORE any settlement; release-on-failure in both settlement error paths; guarded settling→revealed finalize inside the settlement transaction; SV-3 lookup (canonicalized bodyHash + bearer-scoped; stored replay returned without re-validation; store-at-completion only); zero-sender reveal authenticates the binding and resolves `signedSenderWallet` from the STORED commitment (settlement layers already pick swapAnySender for 0x0 — untouched). `takerAddress` = binding bearer for zero-sender (wallet lookup, audit deltas, tier volume); the Order row stays AS-SIGNED (hash fidelity — zero-sender orders are not in sender-keyed order history; recovery is the RevealResponse receipt + commitId).
- **error-registry:** ORDER_SENDER_MISMATCH text corrected (the old "is exempt at commit" present tense claimed a queued rule as current — the drift Kimi flagged); IDEMPOTENCY_REUSED de-planned → live + cites; ALREADY_REVEALED `when` documents the SV-2 claim semantics; NEW 500 variant row for SESSION_POLICY_FAILED (Task-45 no-relayer guard surfaced by the static scan — registered, not invented).
- **Spec v0.3.1:** generated x-error-codes block regenerated (61 codes; `spec:check-drift` GREEN) + seven prose annotations flipped queued/planned → LANDED with the landed mechanics (checklist item 2, /api/reveal description, Idempotency-Key param, unsignedIntent senderWallet, commit senderWallet — the "today the server 403s" sentence is retired, RevealRequest senderWallet, RevealResponse entryPoint).
- **MCP layer:** no changes needed — the in-app MCP route proxies REST (fixes flow through) and the tool layer keeps its guided-path refusal (PERMISSIONLESS_ORDER_NOT_COMMITTABLE) while the raw REST surface accepts the as-signed form: consistent layering, not duality.
- **Still open from the SV queue:** SV-1 (faucet posture), SV-4 (reveal throttle), SV-5 (two-wallet nonce test — still gates the generated-block nonce sentences), SV-6 (quote no-store header wiring), SV-7..SV-10.
