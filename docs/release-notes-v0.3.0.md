# Release Notes — spec v0.3.0 (round-3 contract pass)

**Date:** 2026-11-14 · **Deliverable:** `docs/mvp-spec-v0.3.0.yaml` · **Changelog from:** `docs/mvp-spec-v0.1.0.yaml` (kept untouched as the historical record) · **Change list:** `docs/ops/openapi-round3-change-list.md` (§6 = execution record)

## Chains (C5/C10 cutover into the spec)

- `SkiaChainId` enum: 10 app-chain keys — 7 live (ethereum, arbitrum, base, robinhood, mantle, ink, xlayer) + 3 dormant (taiko, bsc, polygon — wire-accepted, no deployment, SDK-refused client-side).
- New `SupportedChain` schema with `status` and the REAL testnet `settlementChainIdNumeric` (null for dormant). `key` documented as an additive forward field (live payload does not carry it yet — derive from `name` until server adoption).
- `SkiaChainIdParam` description carries the dormancy contract; numeric EIP-155 aliases documented as MCP-layer convenience only.

## Tokens (two-tier registry)

- Accepted set: `USDC, DAI, USDT, USDS, GHO, LUSD, PYUSD` on TokenIn/TokenOut.
- New `info.x-token-tiers` block: **canonical** (MockUSDC, MockDAI — the only settlement-real assets; PaymentGuard pin) vs **accepted-undeployed** (no on-chain balance anywhere), plus the "testnet USDC is MockUSDC, not Circle's" warning.

## Honesty fields

- `RevealResponse`: `txHash` is now **nullable** ("null = DB-simulated; front ends MUST NOT link a simulated result to an explorer"), `onChain` required, `settlementMode` additive, `blockNumber`/`explorerUrl`/`entryPoint` specced (C8/R2-3).
- `WalletSummary.custody` honesty enum (`server-custodial` = the ONLY Phase-1 production path; `external` = typed, NOT verified E2E — R2-13) + `walletType` + `settlementNetwork` (the REAL EIP-712-domain chain id — prefer over label ids).
- `QuoteResponse` completed to wire truth: `tier`, `dynamicFeeApplied`, `layer`, optional `settlementNetwork` echo; top-level settlement mirrors marked `deprecated: true` with removal target v1 (the signed intent is authoritative).
- `CommitRequest.commitmentExpiry` pinned to the **unix-seconds string** canonical (C9; `format: date-time` removed; ISO accepted during transition only). Additive `chainId` + `quoteId`.
- Auth reality specced per endpoint (several address-scoped read/exec surfaces are unguarded on testnet today — noted in `x-auth-posture`, tightening is a hardening-queue item).

## Endpoints (23 paths, all `/api`-prefixed)

- **Discovery:** `GET /api/layer-info` (specced for the first time).
- **Core settlement:** `GET /api/quote` (+ optional `expiry` param), `POST /api/quote` (Edge paid lane: 402 + `X-Payment-Request`), `POST /api/commit`, `POST /api/reveal`, `POST /api/commitment-hash`.
- **Wallets:** `POST /api/wallets`, `GET /api/wallets/{address}`, `GET /api/wallets/{address}/orders` (the real route — the fictional `/api/orders/{orderId}` never enters the spec), `POST /api/wallets/{address}/faucet`.
- **Smart wallets (ERC-4337):** create / get / deploy / session-keys (issue+list+revoke) / userops, with the `calls[1..8]` sponsored primitive and the SkiaDefaultPolicy settlement-only rule.
- **Monetization:** tier (+ history), leaderboard, `POST /api/rebate` (documented as the live 501 `NOT_IMPLEMENTED` stub), `POST /api/payment/verify` with `SkiaPaymentRequest` carrying **C3a `expiresAt`** + **C3b `requestBinding`** as validated-when-present additive fields and the `x402Version` naming-honesty note.
- **Webhooks:** create / list / delete subscriptions (GET exists live — specced).
- **Registry (forward contract):** `GET /api/registry` — read-only, public, attested envelope, six-property `RegistryAsset` + `RegistryRoute` schemas lifted from the Capital State Registry RFC v0.1.0 §6. **Registry reads never gate.**

## Error contract

- `Error.details` added (CR-20).
- New `info.x-error-codes` table — exact status+code for 18 codes, including `ALREADY_REVEALED` **400** (never 409 — the MCP-2 lesson), `COMMIT_EXPIRED` 410, `DORMANT_CHAIN` 400 (reserved posture), `PHASE_GATED` **501** with `details: { routeClass, earliestPhase }` (R7 — single code, no per-phase churn), `INSUFFICIENT_PAYMASTER_DEPOSIT` 503 (sponsored lane, 6/7 chains unfunded), `WALLET_NOT_SMART` 400.
- New `info.x-phase-gating` map (RFC §6.6): SWAP executes in Phase 1; ACCRUE/LIQUIDATE gate Phase 2 (skia-desk at 2-econ behind the economics-audit inventory section); STAKE/UNSTAKE Phase 3; WRAP per-lane; COLLATERALIZE reserved Phase 4.

## Generated x-testnet block (regenerated, never hand-edited)

- `scripts/sync-x-testnet.ts` now targets `docs/mvp-spec-v0.3.0.yaml`; contract keys are registry names (`MockUSDC`/`MockDAI`); five-role wallet note; dormant-key honesty line; network-aware promotion command.
- NEW canonical address set (SwapERC20 `0xe5Ee…4bAc`, deployer `0xc8B9…dA1F`, SkiaAccountFactory/Paymaster/Policy) + the **7-chain canonical matrix with Phase-2 pilot roles** — base-sepolia marked PRIMARY (operator decision 2026-11-14), ethereum-sepolia validation leg, arbitrum-sepolia secondary. Re-targeting the block to base-sepolia = one env line (`SKIA_EVM_NETWORK=base-sepolia`) + one sync re-run.

## Deliberately KEPT (do-not-regress list)

Idempotency-Key semantics · 410 COMMIT_EXPIRED · minimal Error with `retryable` · full 9-field CommitRequest with well-defined hash preimage · `unsignedIntent` wire name · `x402Version` legacy naming (C3 DELIBERATE-NO) · AirSwapOrder contract-bound field names · bearer posture (SIWE deferred v1.7.0) · `verificationHint` fields carried with the C7 posture flag.

## Verification

YAML parse OK (OpenAPI 3.1.0) · all `$ref`s resolve · all schema `required` items exist in `properties` · generated block byte-verified against `deployments/arbitrum-sepolia.json` · all 18 `x-error-codes` present · server-truth spot-checks per MCP-2 (routes, methods, response shapes). Remaining verifications queued with the hardening queue: SDK type mirror `tsc` strict pass, smoke suite 18/18, `getNetworkCoverage()` zero-drift tripwire, MCP schema v0.1.2 additive `skia_registry` tool.

## Open operator calls (unchanged, non-blocking)

C7 posture · `DORMANT_CHAIN` server-side rejection posture · x402 standard migration timing · registry payload signing key.
