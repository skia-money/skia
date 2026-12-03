# Release Notes — spec v0.3.1 (Round-4 contract pass, 2026-11-15)

Executed on operator go per `docs/ops/openapi-round4-change-list.md`
(R4-1..R4-27) plus qwen's five round-4 execution additions. New file
`docs/mvp-spec-v0.3.1.yaml`; `docs/mvp-spec-v0.3.0.yaml` stays untouched as the
historical record (versioned-file precedent). Standing rule **CLAIM-1** now
enforced mechanically, not just by discipline.

## The headline

1. **x-error-codes is now a GENERATED block** (qwen addition 2). Source of
   truth: `src/lib/server/error-registry.ts` (every row cites the server files
   that emit it). Generators: `bun run spec:sync-error-codes` (splice) and
   `bun run spec:check-drift` (CI drift check — re-scans every
   `ChainError`/`errorResponse` emission under `src/app` + `src/lib` and fails
   on unregistered codes, stale citations, unemitted rows, or block drift).
   The check earned its keep on day one: it caught **six** live codes the
   hand-written table missed (COMMITMENT_HASH_MISMATCH,
   SETTLEMENT_REQUIRES_CUSTODIAL_WALLET, SUBSCRIPTION_NOT_FOUND,
   BUNDLE_INCOMPLETE, UNSUPPORTED_TOKEN-500, QUOTE_BELOW_SPREAD_FLOOR) and
   keeps them registered forever after.
2. **The error table reconciled** (R4-6/R4-12): `INSUFFICIENT_PAYMASTER_DEPOSIT`
   (never emitted — a v0.3.0 table invention) is tombstoned;
   `SPONSOR_DEPOSIT_LOW` 503 retryable is the real row. Added: 409
   NONCE_ALREADY_USED, 502 SETTLEMENT_FAILED, 503 CHAIN_UNAVAILABLE, 404
   SESSION_KEY_NOT_FOUND, 400 NOT_A_SMART_WALLET (REST) with WALLET_NOT_SMART
   annotated as the MCP-layer alias, 400 SMART_WALLET_NOT_CUSTODIAL, 429
   FAUCET_COOLDOWN / SPONSOR_QUOTA_EXCEEDED, 400 IDEMPOTENCY_REUSED (SV-3,
   planned), 501 PHASE_GATED (reserved), 400 DORMANT_CHAIN (reserved). Path
   rows fixed to server truth: faucet/smart-deploy/session-keys/userops 404
   where the server 404s; webhook DELETE answers **204**, not 200 (server
   truth caught during the pass).
3. **Auth truth pass** (R4-1/R4-2): `x-auth-posture` rewritten with server
   citations — the guarded set now correctly INCLUDES smart userops /
   session-keys / deploy (requireSmartWallet, bearer==path), the unguarded set
   is named (wallet reads, orders, faucet — an anonymous WRITE with real
   relayer transfers), and the deferred rationale CORRECTED: the EIP-712 Order
   signature is the MAKER's authorization; taker-side authorization is the API
   credential (a forged bearer + attacker-supplied maker signature CAN move
   custodial tokens — `docs/auth-posture-testnet.md` §3 corrected the same
   day). `POST userops` / `POST deploy` security declarations follow the
   server (`ethSigAuth`).
4. **Nonce story: one sentence, test-gated** (R4-7): taker-keyed bitmap +
   caller-keyed `swapAnySender` burn; one permissionless quote = fillable once
   PER DISTINCT TAKER; maker cancel ineffective (upstream-v4 divergence).
   Generated SwapERC20 note + UnsignedIntent.nonce + `docs/testnet-deployment.md`
   (the two-stories-in-one-breath line is de-duplicated) all carry
   `x-verification: pending two-wallet test (SV-5)`.
5. **Contract re-key ON THE BOARD as its own item (qwen addition 1 — CV-1)**:
   re-key nonces to signerWallet (upstream v4) BEFORE any integrator hardcodes
   the SwapERC20 address. The re-key moves the CREATE2 address → the EIP-712
   verifyingContract → re-binds SkiaDefaultPolicy.target + session-key
   allowlists. Runs in PARALLEL with the Dec 2 server queue (it is load-bearing
   and owned by neither R4 nor SV). Receipt-first sequencing: run the two-wallet
   test for the receipt (expected: multi-fill), then re-key, redeploy,
   re-verify crosschain. Mainnet gate.

## Also in this pass

- **Zero-sender triangle resolved** (R4-9 + qwen addition 5): two quote forms
  documented (sender-bound → `swap()`; zero-sender/permissionless signed with
  `0x0` → `swapAnySender()`, sender-match exempt at commit, commitId bound to
  the authenticated bearer). senderWallet is already IN the preimage, so the
  forms hash differently — the form is bound; **no preimage change** (the
  reassurance is documented on the schema).
- **MEV claim dropped** (R4-10): "MEV-safe" → "commit/reveal settlement with
  equivocation-binding"; no confidentiality (all nine preimage fields travel in
  plaintext); ONE preimage description (server-stored commitNonce +
  commitmentExpiry are authoritative at reveal).
- **Once-only ordered** (R4-5 + qwen addition 3): transactional
  claim-before-execute is the invariant (SV-2, P0); the idempotency table is
  response-replay convenience on top (SV-3, sequenced AFTER SV-2). The spec
  says which is which; the checklist no longer credits the header with
  correctness.
- **Webhooks honesty** (R4-22 + qwen addition 4): contract frozen (events enum,
  envelope, HMAC `X-Skia-Signature`, secret-at-creation, SSRF rule) AND the
  label delivered — DELIVERY NOT IMPLEMENTED, no events fire today (SV-9),
  same honesty pattern as the rebate stub.
- **Commit/reveal responses to server truth** (R4-11): commit gains 403
  FORBIDDEN + 429 RATE_LIMITED; reveal pre-declares 429 (SV-4), 409, 502, 503.
- **Quote honesty** (R4-8/R4-13/R4-17/R4-21): `Cache-Control: no-store`
  declared on GET /quote; pilot-vs-active-network sentence; additive
  `settlementMode` at quote time; additive `costBreakdown` with the fee
  authority chain (amountOut net of spread; protocolFee fee-on-signer).
- **Registry tightened** (R4-18..R4-20 + RA-1..RA-7 in RFC §9A): JCS/RFC 8785
  payloadHash + test vectors; validUntil required ≤24h; semver registryVersion;
  per-group asOf + SLO table + staleDetail (stale stays boolean); route
  capacity bounds (skia-desk MUST bound); worst nullable; computed-not-stored
  sameExposure; `note` field; ETag=payloadHash; x-extensible enums with
  strict-codegen fallback guidance.
- **P3 one-liners** (R4-23..R4-27): `onChain: true` constants on
  userops/deploy; TradeRecord.commitId; amountIn/commitNonce patterns; MCP
  numeric-alias testnet discipline (schema v0.1.2); usdValue $1-peg fiction
  labeled.
- **Pre-existing YAML typos fixed** in the round-3 file's mangled `required:`
  lines (SignedBuilderMessage, SkiaPaymentRequest.requestBinding,
  RegistryAsset.backing) — found and verified during the CLAIM-1 sweep.
- **MCP schema v0.1.2** (`docs/mcp-schema-v0.1.2.json`): FIX 9 alias
  discipline; FIX 10 the invented `INSUFFICIENT_PAYMASTER_DEPOSIT` corrected to
  `SPONSOR_DEPOSIT_LOW` (the invention had propagated into v0.1.1's FIX 5 —
  same MCP-2 class, caught by the pass); FIX 11 session-key shape-only honesty.

## Wire stability (do-not-regress)

9-field CommitRequest + preimage exclusions (chainId/protocolFee) documented as
DELIBERATE (R4-15); `unsignedIntent` wire name, x402Version naming, AirSwapOrder
field names untouched; ALREADY_REVEALED = 400 never 409 (disambiguated from
NONCE_ALREADY_USED = 409, the on-chain revert); registry reads never gate;
bearer posture unchanged for testnet (the CLAIMS about it were corrected, not
the posture).

## Verification

YAML parse + full audit (every $ref resolves; every schema required item exists
in properties; generated blocks present; version 0.3.1) — clean.
`bun run spec:check-drift` — PASS. Server-truth re-check of every table row
including the rows this pass added — PASS (and it produced the six-code catch
and the 204 fix). `x-verification: pending two-wallet test` markers clear only
when SV-5 goes green.

## Queued (unchanged, sequenced)

Dec 2 server day: SV-2 claim-before-execute (P0, first) → SV-3 idempotency
table (P0, second) → SV-5 two-wallet nonce test (P0, the arbiter) → SV-6
no-store + SV-6b zero-sender binding (P0) → SV-1/SV-4/SV-7/SV-8/SV-10 (P1) →
SV-9 webhook engine (P2). **CV-1 contract re-key runs in parallel starting
today** — it is not behind the Dec 2 queue and is the one item neither R4 nor
SV owns.
