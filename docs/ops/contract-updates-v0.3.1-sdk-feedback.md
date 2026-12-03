# Contract & MCP Updates — SDK External-Review Round (v0.3.1 candidates)

> Source: the claude.ai structural review + deepseek contract notes on the
> hardened SDK (Task 37, 2026-11-13). Every item below was verified against the
> LIVE server code before being filed — nothing here is speculative.
>
> Principle (unchanged from the gameplan): **all server changes are additive** —
> no tool renames/removals, no breaking schema edits, no MCP contract churn.
> Phase-1 discipline applies: nothing on the mainnet gate path moves until its
> gate says so.

## Verdict summary

| # | Change | Side | Priority | Breaking? | Gate |
|---|---|---|---|---|---|
| C1 | Honor `Idempotency-Key` on `POST /api/commit` | server | **P1** | no — additive | mainnet path (G-gates) |
| C2 | Payment-intent signature binding on `/api/payment/verify` + quote consumption | server | **P1 for mainnet**, safe now | no — additive | G2 paymaster/adversarial |
| C3 | x402 standardization **decision** (not adopted in Phase 1) | server+SDK | decision doc | n/a | mainnet gate |
| C3a | Payment requests carry `expiresAt` (unix seconds) | server | P2 (round 2) | no — additive | mainnet gate |
| C3b | Payment requests carry `requestBinding` (method\|path\|bodyHash) | server | P2 (round 2) | no — additive | mainnet gate |
| C4 | Auth upgrade: bare-address bearer → signed challenge | server | mainnet BLOCKER | additive if versioned | mainnet gate |
| C5 | App-chain keys for robinhood / mantle / ink / xlayer | server | **P1** (WS-C dependency) | no — additive | WS-C stablecoin matrix |
| C6 | `GET /api/orders/{orderId}` | server | deferred | no | getOrders covers flows |
| C7 | Trim/gate `verificationHint` (nostr/ipfs/tor) from the PUBLIC layer-info | server | P2 (round 2, posture) | no — removal is the point | operator posture call |
| C8 | Reveal responses: `settlementMode` field + `txHash: null` when simulated | server | P2 (round 2) | additive (txHash "" → null is behavior-honest) | mainnet gate optional |
| C9 | Pin `commitmentExpiry` to unix-seconds in the API docs | server | P2 (round 2) | docs + optional strictness | none |
| C10 | `supportedChains` should expose the settlement (testnet) chain id | server | P2 (round 2) | no — additive | none |
| MCP-1 | Tolerate (ignore) `notifications/initialized` | server | already OK | — | none |
| MCP-2 | Tools doc 409 for ALREADY_* corrected to 400 (matches live server) | docs | done (round 2) | docs-only | — |

SDK-side counterparts for every item shipped today in
`packages/skia-sdk` (see drift addendum). Nothing SDK-side waits on the server.

---

## C1 — Commit idempotency (server)

**Problem (claude.ai, confirmed in code):** `POST /api/commit` creates a fresh
commitment row per call and never reads the `Idempotency-Key` header. The SDK
used to auto-retry commit through `withRetry`, so a timeout after the server
accepted the commit would send it again → two commitments for the same terms.
SDK ships single-fire commit as the stopgap; the server fix removes the window.

**Proposal (additive):** when the header is present and the SAME
`commitmentHash + commitNonce` was already committed under the same bearer,
return the ORIGINAL `{commitId, status, revealDeadline}` (HTTP 200, plus
`idempotentReplay: true` for observability) instead of creating a second row.
Different hash/nonce under the same key → 409 `IDEMPOTENCY_KEY_REUSED`.

**Effort:** one guard clause in the commit handler. **Risk:** none for existing
clients (they never sent the header; the SDK already does).

## C2 — Payment-intent signature binding (server)

**Problem (claude.ai, confirmed in code):** edge payments correlate by UNSIGNED
bearer address (`findConsumablePayment(bearer)` in `POST /api/quote`), and
`/api/payment/verify` never checks `payment.payer === bearer`. Anyone who knows
a payer's address can (a) confirm a pending payment on their behalf, and (b)
resubmit an edge quote under that address and consume the payer's
confirmed-but-unconsumed payment.

**Proposal (additive, two halves):**
1. `/api/payment/verify` accepts an optional `X-Payment-Intent` header
   (base64 JSON `{message, signature}`); when present, ecrecover must resolve to
   `payment.payer`. The SDK already emits it when `paymentIntentSigner` is
   configured (EIP-191 over `paymentId|payer|method|path|bodyHash|timestamp` —
   `buildPaymentIntentMessage` in payment.ts).
2. Quote consumption, when the payment carries a verified intent, stores the
   recovered signer and binds the unconsumed payment to `(payer, purpose)` —
   closing the address-spoof consumption.

**Note:** this does NOT make the bearer an authenticated identity — it binds a
PAYMENT to a PAYEE-side custody proof. Full request authentication is C4.

## C3 — x402 standardization: DELIBERATE NO for Phase 1

**Problem (claude.ai, correct):** the edge flow was filed under "x402" but is a
custom protocol: custom `X-Payment-Request` header, out-of-band settlement,
nothing attached to the retry. Consequences: a standard-x402 wallet cannot pay
Skia, no facilitator can verify/settle, Coinbase Bazaar cannot index it.

**Decision (recommended, operator call):** keep the custom protocol through
Phase 1 — the wire format is live, smoke-covered (14/14), and changing it now
is exactly the contract churn hardening forbids. Rename done honestly instead:
SDK module `payment.ts`, README delta table, deprecated `./x402` shim.
`SkiaPaymentRequest` is the type; `X402PaymentRequest` remains a legacy alias.

**What adoption WOULD require at the mainnet gate (for the record):**
- 402 response body with `x402Version`, `accepts[]` (`scheme`, `network`, `price`, `payTo`, `asset`)
- verify/settle of `X-PAYMENT` (v1) / `PAYMENT-SIGNATURE` (v2) headers server-side or via a facilitator
- a settle-then-retry contract where the payment travels WITH the request
- Bazaar indexing considerations (paid-resource discoverability)
Estimate: a server-side payment-rail rewrite plus SDK `PaymentExecutor`
re-shape. Worth it only when an actual x402-native distribution channel exists.

## C4 — Auth upgrade path (mainnet blocker, not a Phase-1 change)

**Problem (claude.ai + server's own docstring):** `Authorization: Bearer 0x<address>`
is simulated ethSigAuth — an address is not a proof of custody.

**Proposal (versioned, additive):** SIWE-style challenge — `POST /api/auth/challenge`
returns a nonce + message; the client signs (EOB EIP-191 or ERC-1271 for the
ERC-4337 smart wallets, which is the interesting case for Skia); the access
token embeds `(address, expiry, nonce)`. Bare-address auth stays valid behind a
deployment flag until the mainnet gate flips it. SDK seam: signers are injected
(`paymentIntentSigner` today); no key material ever enters the SDK.

## C5 — App-chain keys for the canonical 4 (server, WS-C dependency)

**Problem (claude.ai):** the README/SDK list 6 app-chain keys
(ethereum/arbitrum/base/taiko/bsc/polygon) — Robinhood, Mantle, Ink, X Layer
are unreachable THROUGH THE API even though their testnet deployments are live
and registry-pinned (robinhood 46630, mantle 5003, ink 763373, xlayer 1952).

**Clarification:** the SDK mirrors the server; this is a server gap. The SDK
now surfaces it in-band: `SKIA_CANONICAL_NETWORKS` matrix (7 entries, numeric
ids live-verified; xlayer = **1952** per registry + layer-info) and
`SkiaClient.getNetworkCoverage()` diffing live layer-info against the matrix.

**Proposal (additive):** extend the server CHAINS map with
`robinhood | mantle | ink | xlayer` app-chain keys backed by the existing
deployment registries (registry-write-at-deploy, WS-B), each bound to its
stablecoin matrix slice (WS-C, tier-3 opt-in rules apply — `TIER3_REQUIRES_OPTIN`).
Until then, `taiko | bsc | polygon` keys have no canonical testnet deployment in
the Phase-1 matrix — an asymmetric gap worth an explicit operator decision
(either add deployments or mark the keys dormant).

**RESOLVED — operator decision executed 2026-11-13 (CONTRACT-5 cutover):**
the four orphaned deployments got their app-chain keys
(`robinhood` 46630, `mantle` 5000→testnet 5003, `ink` 57073→testnet 763373,
`xlayer` 196→testnet 1952) and the three dormant keys were marked, not removed:
- **Server:** `CHAINS` gained `status: "live" | "dormant"` +
  `settlementChainIdNumeric` (closes C10 too); `NETWORK_BACKED_CHAIN` wires
  robinhood-testnet/mantle-sepolia/ink-sepolia/xlayer-testnet to their labels;
  layer-info `supportedChains[]` now carries `status` + settlement id;
  faucet error text derives from the live map (the old hardcoded list was
  missing polygon).
- **SDK v0.2.1:** `SKIA_CHAINS` = 10 entries with `status`;
  `SKIA_LIVE_CHAINS` / `SKIA_DORMANT_CHAINS` / `isDormantChain()`;
  `SKIA_CANONICAL_NETWORKS.appChainKey` filled for all 7;
  `getNetworkCoverage()` exposes `dormantKeys` and keeps `notAddressable` as a
  permanent drift tripwire; **the client refuses dormant keys** in
  `assertQuoteInput` (fail-fast, not a simulated settlement on a chain that
  does not exist).
- **Dormancy posture (taiko/bsc/polygon):** no deployment, no testing, not
  Phase 1 at all. Kept on the wire for backward compatibility (legacy seeded
  balances still render), marked `dormant` in layer-info, MCP labels, and the
  UI. The seven LIVE testnets get their smoke runs later per operator
  scheduling; the MCP schema json syncs its enums in the same cutover.
- **Robinhood id honesty:** the `robinhood` label carries its TESTNET id
  (46630) as the label id because no Robinhood Chain mainnet exists yet — the
  JSDoc on both CHAINS maps says so explicitly.
- Full OpenAPI (mvp-spec yaml) chain-enum + asset-taxonomy restructure is
  deliberately deferred to the round-3 contract pass (owner will share the
  part-2 thesis; do not restructure the spec twice).

## C6 — `GET /api/orders/{orderId}` — deferred (deepseek #6)

Real route is `GET /api/wallets/{address}/orders` → `{trades}`; the SDK never
exposed the fictional endpoint. Crash recovery is implemented CLIENT-SIDE via
the real route (window + token matching, ambiguity-refusing). A bearer-gated
by-id lookup stays a nice-to-have; recovery matching would then be exact
(`commitmentHash`/nonce are in the DB order row but not surfaced in `trades`).
If the trades payload ever grows `commitmentHash` (one field), client-side
recovery becomes exact too — cheap additive win, same priority as C6.

## MCP-1 — `notifications/initialized` tolerance (no change needed)

The SDK client now sends `notifications/initialized` after the handshake
(strict-server compliance) and matches JSON-RPC response ids. Our stateless
server ignores notifications — verified live. **No server change; MCP schema
stays v0.1.1, additive-only principle intact.** `clientInfo` from the SDK
config is now actually sent in the handshake (SDK-side bug, fixed).

---

# ROUND 2 — types.ts + errors.ts review (same external reviewer, second pass)

> The reviewer had not seen these two files in round 1. Every finding below
> was re-verified against LIVE server code before acting. SDK fixes shipped in
> v0.2.0 (packages/skia-sdk), verified 32/32 by
> `tool-results/round2-parity-probe.ts` (zero gas — the commitment-hash parity
> leg runs against the live server).

## Verdicts — round 2

| # | Finding | Verdict | Action |
|---|---|---|---|
| R2-1 | Chain keys lack Robinhood/Mantle/Ink/X Layer; taiko/bsc/polygon have no deployment | **Already tracked** (C5) + sharpened | SDK now marks dormant keys in-band (`settlementChainIdNumeric: null`); CONTRACT-5 unchanged |
| R2-2 | `SKIA_CHAINS` lists MAINNET ids (1/42161/8453) while settlement runs on testnets | **Agreed — fixed** | `SKIA_CHAINS[key].settlementChainIdNumeric` added (11155111/421614/84532; null for dormant); `settlementNumericIdFor()` helper; JSDoc forbids domains/explorers from the label id; live SSOT stays `WalletSummary.settlementNetwork.chainIdNumeric`. C10 filed so the SERVER says so too |
| R2-3 | `RevealResponse.onChain:false` yet status "executed" + `txHash` required string | **Agreed — fixed** | `txHash: string \| null`; SDK normalizes the server's synthetic simulated hash to `null` + adds `settlementMode`; crash recovery returns simulated recoveries instead of throwing; C8 filed for the server-side field |
| R2-4 | `X402PaymentRequest` self-labels `x402Version: 1` but isn't x402; no expiry; nothing ties it to a request | **Already decided** (C3) + round 2 adds the missing pieces | Spec-grounded delta table (real v1→v2 details); C3a `expiresAt` + C3b `requestBinding` filed; SDK type carries both (optional); PaymentGuard refuses expired requests the day the field appears |
| R2-5 | `commitmentExpiry` accepts two formats and goes into the hash | **Contained, then eliminated** | Both ends canonicalize to uint256 seconds (parity re-proven LIVE: ISO === unix === local hash); SDK now sends ONE canonical unix-seconds string; C9 pins the docs |
| R2-6 | 7 token symbols accepted, only MockUSDC/MockDAI deployed | **Agreed — owner confirmed the expansion** | Two-tier registry: `SKIA_TOKENS` (accepted, 7) vs `SKIA_CANONICAL_TOKENS` = USDC+DAI with `CANONICAL_TOKEN_REGISTRY` (MockUSDC/MockDAI); `isCanonicalTestnetToken()` helper; guard guidance pinned to the canonical tier |
| R2-7 | `unsignedIntent` carries the maker's signature — misleading name; fields duplicated at top level | **Agreed** | Type renamed `MakerIntent` (deprecated alias kept); wire field stays for stability (MCP already uses `signedOrder`); mirror-duplication flagged in the type + retirement filed under C-items |
| R2-8 | X Layer 195 vs 1952 conflict | **Resolved — 1952 is correct** | Live-verified twice (registry backfill Task 34 + matrix Task 37); older notes (claude/skia-design-decisions.md "195") are STALE — correct them |
| R2-9 | `isRetryableError`'s 5xx rule is dead code; body-less 502/503 never retried | **Agreed — fixed** | Ternary removed; 5xx (≠501) defaults retryable TRUE at parseApiError when the body carries no explicit flag; verified 502-no-body/503-HTML now retry |
| R2-10 | Typed errors hard-code statuses (400/410) discarding the server's real status; MCP docs said 409 | **Half-agreed — fixed** | Server truth: ALREADY_REVEALED=400, COMMIT_EXPIRED=410 (reveal route); the MCP TOOLS DOC was wrong (409) — corrected in `docs/extensions/skia-mcp-tools-v0.1.0.yaml`; typed constructors now accept the real status (defaults document the contract) |
| R2-11 | Two payment decoders, safer one unused | **Agreed — fixed** | ONE decoder (`payment-decode.ts`); errors.ts's 402 path runs the strict validation (arrays/scalars/unrelated objects can no longer pose as payment requests); decode failures keep the raw header + reason in details |
| R2-12 | ORDER_SENDER_MISMATCH arrives as generic SkiaApiError | **Agreed — fixed** | `OrderSenderMismatchError extends SkiaApiError` + mapped in parseApiError (server sends 400, verified) |
| R2-13 | Custody: "external" typed beside server-custodial — "you keep your keys" only if it works | **Agreed — documented** | README custody section: server-custodial is the only Phase-1 production path; external needs an E2E gate before any self-custody claim |
| R2-14 | Spend guard: cap amount + pin recipient "is a few lines" | **Already shipped** (round 1) | PaymentGuard: amount caps, cumulative cap, count cap, asset/payTo/network/purpose allow-lists — enforced before the executor |
| R2-15 | Discovery `verificationHint` advertises nostr/ipfs/tor publicly | **Agreed — filed C7** | Server-side posture call: trim or gate behind an authenticated ops surface; SDK type documents the flag in the meantime |

## Round-2 contract items (detail)

### C3a/C3b — payment request expiry + request binding
The reviewer's round-1 "nothing tying the payment to a specific request" point,
made concrete: add `expiresAt` (unix seconds) and `requestBinding`
`{method, path, bodyHash}` to the X-Payment-Request payload. Additive; the SDK
type carries both and the guard fails closed the day the server sends them.

### C7 — public discovery surface vs posture
`layer-info.signedBuilderMessage.verificationHint` broadcasts nostrPubkey,
ipfsCid, torOnionHash — advertising censorship resistance on a public endpoint
contradicts the operator's decision not to advertise it. Proposal: remove from
the public payload (or gate behind an authenticated ops surface). SDK type
documents the posture in the meantime.

### C8 — simulated-settlement honesty on the wire
Server keeps wiring a synthetic txHash on DB-simulated settlements. Proposal:
`settlementMode: "on-chain" \| "simulated"` field + `txHash: null` when
simulated. The SDK already guarantees the client-side behavior (normalize +
helpers), so the server change is convenient, not urgent.

### C9 — commitmentExpiry format pin
Both ends canonicalize (expiryToUint256, parity re-proven live 2026-11-13), so
the risk was contained — but the DOCS still say "ISO date-time or unix
seconds". Pin unix seconds in the API docs; the SDK already sends exactly
that.

### C10 — supportedChains settlement ids
`layer-info.supportedChains` carries mainnet ids for app-chain labels. The
MCP surface already emits `settlementChainId` per write-tool output (v0.1.1
fix #1) — mirror the same additive field on the HTTP surface so no consumer
ever has to guess.

### MCP-2 — tools doc correction (docs-only, DONE)
`docs/extensions/skia-mcp-tools-v0.1.0.yaml` documented `http: 409` for
ALREADY_* codes; the live server sends 400 (verified in the reveal route + the
MCP proxy's own httpStatus: 400). Corrected to 400 with a note that 409 is the
semantically nicer mainnet-gate target.

## deepseek notes — status

- **#4 `signature` vs `makerSignature`:** already resolved in the first
  hardening pass — the wire order carries `signature`; `makerSignature` lives
  in `quote.unsignedIntent`; the SDK maps it. No action.
- **#6 orders endpoint:** resolved above (C6).

## Cross-references

- Drift ledger: `docs/ops/sdk-hardening-drift.md` (addendum below the original table)
- SDK hardening: `packages/skia-sdk/` — README "Edge payments", "Crash recovery",
  "Idempotency and single-fire semantics", "Auth posture"
- Gameplan: `docs/ops/gameplan-v0.3.0-phase1-hardening.md` (WS-A/B/C/E mapping:
  C1→WS-A, C2→WS-A/G2, C3→WS-E adjacent, C4→mainnet gate, C5→WS-B/WS-C)
