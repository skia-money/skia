# Round-3 OpenAPI Contract Pass — Change List (spec v0.1.0 → v0.3.0)

| | |
| --- | --- |
| **Status** | **EXECUTED 2026-11-14** — one pass, per operator go. Deliverable: `docs/mvp-spec-v0.3.0.yaml` (see §6 execution record). |
| **Date** | 2026-11-14 |
| **Inputs** | CONTRACT-5 cutover record (C5/C10) · round-2 verdicts R2-1..R2-15 (`docs/ops/contract-updates-v0.3.1-sdk-feedback.md`) · C3a/C3b/C7/C8/C9 items · Capital State Registry RFC v0.1.0 (`docs/phase2/capital-state-registry-rfc-v0.1.md`) · operator pilot-chain decision (2026-11-14: Base Sepolia primary, Ethereum Sepolia validation) |
| **Governing rule** | The spec is restructured **exactly once** (the standing deferral). Everything below lands in that one pass. |

---

## 0. Why a full restructure now

The live spec (`docs/mvp-spec-v0.1.0.yaml`) describes a server that no longer exists:

| Spec says | Server/SDK/MCP reality (live-verified) |
| --- | --- |
| 1 chain (`arbitrum`), 3 tokens (USDC/USDT/DAI) | 10 app-chain keys (7 live + 3 dormant, CONTRACT-5); 7 accepted tokens, 2 canonical |
| 3 endpoints (`/quote`, `/commit`, `/reveal`) | ~20 live routes: layer-info, wallets (EOA + smart/ERC-4337 + session keys + userops), orders, faucet, commitment-hash, payment/verify, tier, leaderboard, rebate, webhooks, MCP |
| Paths `/quote`, `/commit`, `/reveal` | Live paths are `/api/quote`, `/api/commit`, `/api/reveal`, … |
| `RevealResponse.txHash` required string | `txHash: string \| null` + `onChain` + `settlementMode` (C8/R2-3 shipped SDK-side; server field additive) |
| `commitmentExpiry` format date-time | unix-seconds string canonical, hash parity proven both ways (C9/R2-5) |
| x-testnet block: OLD universe — deployer `0x08d8…`, SwapERC20 `0xfc17…A42B`, four-role text, deployedAt 2026-11-01 | NEW five-role canonical set — deployer `0xc8B9…dA1F`, SwapERC20 `0xe5Ee…4bAc`, 7-chain matrix; the block is GENERATED (`spec:sync-testnet`), so it regenerates mechanically |
| No chain status, no settlement ids, no custody, no smart wallets, no registry | All shipped live: `status: live\|dormant`, `settlementChainIdNumeric`, custody enum, ERC-4337 stack, registry RFC ready |

Every accumulated contract item (C3a/C3b, C7, C8, C9, C10, C5, R2 verdicts, MCP-2) was filed to land in this single pass. This is that pass.

## 1. Ground rules

1. **Wire stability.** No renames of live fields. `unsignedIntent` stays the wire name (SDK type is `MakerIntent`); `x402Version` stays on the payment request with its naming-honesty note; `AirSwapOrder` field names are contract-bound.
2. **Deprecate, never remove.** Fields flagged for retirement (QuoteResponse top-level mirrors) are marked `deprecated: true` with a removal target (v1), not deleted.
3. **Generated blocks are regenerated, never hand-edited.** The x-testnet block comes from `bun run spec:sync-testnet -- --network <key>` against `deployments/<network>.json`.
4. **New file, old file archived.** `docs/mvp-spec-v0.1.0.yaml` stays untouched as the historical record; the pass produces `docs/mvp-spec-v0.3.0.yaml` (`info.version: 0.3.0`), matching the gameplan version and the mcp-schema versioned-file precedent.
5. **Forward contracts ship before features.** Error contracts that agents must code against (`PHASE_GATED`, settlementMode) enter the spec in this pass even where the triggering feature activates in Phase 2.

## 2. The change list

### A. Frame

- **CR-1 — New spec file.** `docs/mvp-spec-v0.3.0.yaml`; `info.version: 0.3.0`; description rewritten (multi-chain, two-tier tokens, commit/reveal settlement, ERC-4337 sponsored lane, registry pointer). The "deliberately KEPT" list survives verbatim (Idempotency-Key, 410 COMMIT_EXPIRED, minimal Error with `retryable`, full 9-field CommitRequest) — all four were re-justified by external review and must not regress.
- **CR-2 — Real paths.** All paths prefixed `/api/…` to match the live server (`/api/quote`, `/api/commit`, `/api/reveal`, `/api/layer-info`, …). The `/v1` server URL becomes the actual deployment URL.

### B. Chains — C5 cutover into the spec

- **CR-3 — ChainIdParam enum:** the 10 app-chain keys (`ethereum, arbitrum, base, robinhood, mantle, ink, xlayer, taiko, bsc, polygon`) with the dormancy description: dormant keys remain wire-accepted for backward compatibility, marked `status: "dormant"`, have no network backing, settle DB-simulated with honest labels; the SDK refuses them client-side (`assertQuoteInput`). Numeric EIP-155 aliases are documented as an MCP-layer convenience (`CHAIN_INPUT` enum), not a REST contract.
- **CR-4 — New schema `SupportedChain`:**
  ```yaml
  SupportedChain:
    type: object
    required: [key, name, chainIdNumeric, status]
    properties:
      key: { type: string }
      name: { type: string }
      chainIdNumeric: { type: integer, description: "MAINNET id the label derives from — never a signature domain (R2-2). EXCEPTION: robinhood carries its TESTNET id 46630; no mainnet exists." }
      status: { type: string, enum: [live, dormant] }
      settlementChainIdNumeric: { type: integer, nullable: true, description: "REAL EIP-155 id of the canonical TESTNET deployment; null for dormant. Signing/explorer ids come from WalletSummary.settlementNetwork — this mirror is the fallback." }
  ```
- **CR-5 — `GET /api/layer-info` specced** (exists live, absent from spec): `LayerInfo` schema = layers (sovereign/edge + monetization + rate-limit policy), `supportedChains[]` (CR-4 shape, with `status` + `settlementChainIdNumeric` — closes C10 in the spec), `supportedTokens[]` (accepted set), `signedBuilderMessage` (+ `verificationHint` with the **C7 posture flag**: nostr/ipfs/tor fields documented as pending removal/gating — posture call open), optional `xTestnet` extension.

### C. x-testnet refresh (mechanical)

- **CR-6 — Regenerate the block:** `bun run spec:sync-testnet -- --network arbitrum-sepolia` against the post-cutover `deployments/arbitrum-sepolia.json`. This replaces the OLD-universe addresses (deployer `0x08d8…`, SwapERC20 `0xfc17…A42B`, factory `0xb915…a388`, four-role text) with the NEW canonical set (deployer `0xc8B9…dA1F`, SwapERC20 `0xe5Ee…4bAc`, SkiaAccountFactory/Paymaster/Policy, five-role text) and the 7-chain canonical matrix note. Mock token keys renamed `MockUSDC`/`MockDAI` (registry names, honesty). **Pilot-chain note:** when the operator flips `SKIA_EVM_NETWORK=base-sepolia`, one env line + one sync re-run re-targets the block (per the 2026-11-14 pilot decision; no hand edits).

### D. Tokens — the two-tier registry

- **CR-7 — Token enums:** accepted set = `LUSD, PYUSD, USDS, USDC, USDT, GHO, DAI` (TokenIn/TokenOut descriptions). New `x-token-tiers` doc block: **canonical** (MockUSDC, MockDAI — deployed in the canonical testnet registry, the only settlement-real assets; PaymentGuard `allowedAssets` pinned to this tier) vs **accepted-undeployed** (quote-valid symbols; synthetic addresses on the simulated surface; no on-chain balance anywhere). `isCanonicalTestnetToken` semantics referenced. Warning line: testnet "USDC" = MockUSDC, not Circle's — prevents the bridging-into-a-mock incident.

### E. Quote

- **CR-8 — QuoteResponse completed** to wire truth: add `tier` (TierName), `dynamicFeeApplied` (e.g. "12.35 bps"), `layer` (`sovereign | edge`), `settlementNetwork` echo when backed. Top-level settlement mirrors (`signerWallet`, `signerToken`, `signerAmount`, `senderToken`, `senderAmount`, `protocolFee`) marked `deprecated: true`, removal target v1, description: "mirror of `unsignedIntent` fields — the signed intent is authoritative; duplicated hashed fields invite drift." Wire field `unsignedIntent` unchanged (R2-7 stability).
- **CR-9 — Quote params:** add optional `expiry` (ISO date-time, currently undocumented).
- **CR-10 — Quote errors:** 400 (invalid chain/token/amount; includes dormant-chain honest-label behavior), 429, **and `501 PHASE_GATED`** — the forward contract (CR-20). Phase-1 trigger set is empty (all quotes are SWAP-class between accepted fiat symbols); the contract ships now so agents code against it once.

### F. Commit / Reveal

- **CR-11 — `commitmentExpiry` format pin (C9):** `type: string`, description "unix-seconds STRING (canonical). The hash canonicalizes to uint256 seconds either way — parity proven live 32/32. ISO accepted server-side during transition only; the SDK sends exactly one format." Schema `format: date-time` removed.
- **CR-12 — CommitRequest additive fields:** optional `chainId` (SkiaChainId), optional `quoteId`.
- **CR-13 — RevealResponse honesty (C8/R2-3):**
  ```yaml
  RevealResponse:
    type: object
    required: [orderId, txHash, status, order, onChain]
    properties:
      orderId: { type: string }
      txHash: { type: string, nullable: true, description: "Receipt-confirmed hash when settled on-chain; NULL for a DB-simulated settlement. Front ends MUST surface settlementMode and MUST NOT link a simulated result to an explorer." }
      status: { type: string, enum: [executed] }
      order: { $ref: '#/components/schemas/AirSwapOrder' }
      onChain: { type: boolean, description: "true = settled via a REAL SwapERC20 transaction; false = DB-simulated." }
      settlementMode: { type: string, enum: [on-chain, simulated], description: "Additive server field; clients derive it from onChain when absent." }
      blockNumber: { type: integer, nullable: true }
      explorerUrl: { type: string, nullable: true }
      entryPoint: { type: string, enum: [swap, swapAnySender] }
      settlement: { … unchanged convenience echo }
  ```
- **CR-14 — Error code table (exact status+code, the MCP-2 lesson):** `HASH_MISMATCH` 400 · `ALREADY_REVEALED` **400** (never 409) · `COMMIT_EXPIRED` **410** · `INSUFFICIENT_BALANCE` 400 · `ORDER_SENDER_MISMATCH` 400 · `DORMANT_CHAIN` 400 (reserved — server-side rejection available as a follow-up posture; SDK refuses client-side today) · `PHASE_GATED` **501** · `INSUFFICIENT_PAYMASTER_DEPOSIT` (sponsored lane; 6/7 chains unfunded today) · `WALLET_NOT_SMART` 400. Rendered as an `x-error-codes` map + per-path response descriptions.

### G. Missing live endpoints (agent-facing core, compact)

- **CR-15 — Wallets (EOA):** `POST /api/wallets`, `GET /api/wallets`, `GET /api/wallets/{address}` (WalletSummary), `GET /api/wallets/{address}/orders` (**the real route** — C6; the fictional `GET /api/orders/{orderId}` never enters the spec), `POST /api/wallets/{address}/faucet` (FaucetResult with `mode: on-chain | simulated`, `gasTopUp`).
- **CR-16 — Smart wallets (ERC-4337):** `POST /api/wallets/smart`, `GET /api/wallets/smart/{address}`, `POST …/deploy`, `POST/DELETE …/session-keys(/[id])`, `POST …/userops`. Schemas: `smartAccount` (kind erc-4337, deployed, entryPoint, accountFactory, paymaster, accountSalt, sessionKeys[]), session key (expiry, dailyLimit, revoked). Sponsored-lane errors documented (CR-14) with the live deposit status note: paymaster EP deposits unfunded on 6/7 chains; eth-sepolia holds the 0.005 ETH test deposit, unstaked.
- **CR-17 — `POST /api/commitment-hash`:** parity helper; both formats canonicalize to uint256 seconds (C9 cross-reference).
- **CR-18 — Custody honesty (R2-13):** `WalletSummary.custody` enum documented: `server-custodial` = the ONLY Phase-1 production path; `external` = typed for wire completeness, NOT verified E2E — self-custody claims wait for the external-path gate. `walletType` (`eoa | smart`), `settlementNetwork` (SettlementNetworkInfo — "the REAL EIP-155 id the EIP-712 domain is built from; prefer over label ids").
- **CR-19 — Monetization + attribution surface (compact, no expansion):** `GET /api/tier/{agentId}` (+ `/history`), `GET /api/leaderboard`, `POST /api/rebate`, payment verification (`POST /api/payment/verify`) with `SkiaPaymentRequest` schema carrying **C3a `expiresAt` + C3b `requestBinding`** as optional fields (validated when present; PaymentGuard refuses expired requests fail-closed the day the server sends them) and the naming-honesty note (`x402Version` is a legacy wire name; this is NOT the x402 standard — C3 DELIBERATE-NO stands for Phase 1); `POST/DELETE /api/webhook/subscriptions(/[id])`.

### H. The registry (RFC v0.1.0 lands in the spec)

- **CR-20 — `501 PHASE_GATED` error schema** (R7 amendment to Part 1):
  ```yaml
  Error:
    type: object
    required: [code, message, retryable]
    properties:
      code: { type: string }
      message: { type: string }
      retryable: { type: boolean }
      details: { type: object, additionalProperties: true, description: "e.g. { routeClass, earliestPhase } for PHASE_GATED." }
  ```
  Single code, phase in details — no per-phase error-code churn.
- **CR-21 — `GET /api/registry`:** read-only, public (same posture as layer-info), params `chainId? / symbol? / exposure? / capitalState? / includeGated? / includeDeprecated?`; response = `RegistryResponse` (attestation envelope reusing the signed-builder-message mechanism, `stale` flag, `assets[]`, `routes[]` with `executableNow`). **Registry reads never gate** — visibility without executability. Schemas lifted verbatim from RFC §6 (enums: Exposure, CapitalState, DeploymentTier, RouteClass, RouteExecutor, PriceSource, CostModel; RegistryAsset six properties; RegistryRoute). Registry itself ships Phase 2; the contract enters the spec now (forward-contract rule 5).

### I. Explicitly NOT changing (stability ledger)

| Item | Verdict |
| --- | --- |
| `unsignedIntent` wire name | Stays (SDK type `MakerIntent` is client-side honesty; R2-7) |
| `x402Version` naming + custom pay-and-resubmit flow | Stays for Phase 1 (C3 DELIBERATE-NO, spec-grounded against real v1→v2 docs; the "skia-swap scheme inside the standard envelope" path is the mainnet-gate option) |
| Idempotency-Key semantics; 410 COMMIT_EXPIRED; 9-field CommitRequest; commitmentHash preimage | Untouched — re-justified by review, do-not-regress list |
| AirSwapOrder field names | Contract-bound |
| Bearer posture (address-as-identity) | Stays; SIWE deferred v1.7.0 (C1 adopt-or-defer unchanged) |
| `verificationHint` nostr/ipfs/tor fields | Spec carries the C7 posture flag; removal/gating waits for the operator posture call |
| QuoteResponse `unsignedIntent` field name | Stays; only the top-level mirrors get `deprecated: true` |

## 3. Mechanical steps and verification

1. Generate: `bun run spec:sync-testnet -- --network arbitrum-sepolia` into the new v0.3.0 file (CR-6).
2. Hand-edit sections per CR-1..CR-21 (one pass; no intermediate version committed).
3. Verify: (a) OpenAPI 3.1 lint; (b) SDK type mirror compiles (`tsc` strict — schema and `types.ts` must agree field-for-field); (c) **smoke suite stays 18/18** (`tool-results/sdk-smoke.ts` — the qwen constraint from Part 1); (d) `getNetworkCoverage()` live diff = zero drift (the C5 tripwire); (e) MCP schema sync check — `chainIdResolution`, `CHAIN_INPUT` enum, and (additive) the `skia_registry` tool definition staged for MCP schema v0.1.2; (f) every status code in CR-14's table re-verified against the live routes (the MCP-2 discipline: docs follow the server, never the reverse).
4. Release notes: `docs/release-notes-v0.3.0.md` (changelog from v0.1.0: chains, tokens, honesty fields, endpoints, registry contract, error table).

## 4. Sequencing and activation

| Ships in this pass | Activates |
| --- | --- |
| Chain enums, status, settlement ids, token tiers, real paths, full endpoint surface, CR-14 error table | Immediately (documents live truth) |
| `txHash: nullable` + `settlementMode` in RevealResponse | Spec-side now; server field adoption remains C8 (convenient, not urgent — SDK already normalizes) |
| `PHASE_GATED` 501 + `/api/registry` contract | Phase 2 (registry routes + ACCRUE/LIQUIDATE) — error contract ships early per rule 5 |
| x-testnet re-target to base-sepolia | Operator flips `SKIA_EVM_NETWORK` + one sync re-run (pilot decision 2026-11-14) |

## 5. Operator calls still open (do not block the pass)

1. **C7 posture** — trim/gate `verificationHint` fields (spec carries the flag either way).
2. **`DORMANT_CHAIN` server-side rejection** — adopt the 400 now (strongest posture) or keep SDK-side refusal only (documented as reserved either way).
3. **x402 standard migration timing** — mainnet-gate decision, not this pass.
4. **Registry payload signing key** — reuse the builder wallet attestation key (RFC §6.5); confirm before Phase 2.

## 6. Execution record (2026-11-14)

**Deliverable:** `docs/mvp-spec-v0.3.0.yaml` — OpenAPI 3.1.0, 23 paths, 44 schemas, generated `info.x-testnet` spliced by `scripts/sync-x-testnet.ts` (now targeting the v0.3.0 file permanently). The v0.1.0 file is untouched (historical record).

**Verification run:** YAML parse OK; every `$ref` resolves; every schema `required` item exists in `properties`; generated block verified (NEW canonical addresses — SwapERC20 `0xe5Ee…4bAc`, deployer `0xc8B9…dA1F`; contract keys `MockUSDC`/`MockDAI`; 7-row canonical matrix with pilot roles; five-role wallet note; dormant-key honesty line). All 18 codes of the `x-error-codes` table present.

**Deviations from the letter of CR-1..CR-21 (each server-truth-verified, MCP-2 discipline):**

1. **CR-4 amended:** `SupportedChain.key` is an optional ADDITIVE forward field — the live layer-info payload carries `{ name, chainIdNumeric, status, settlementChainIdNumeric }` and no `key`. Clients derive the app-chain key by matching `SkiaChainMeta.name` until the server adopts the field.
2. **CR-15 amended:** `GET /api/wallets` NOT specced — the live route is POST-only. Docs follow the server; a list endpoint is a server follow-up, not a spec claim.
3. **Webhook list specced:** `GET /api/webhook/subscriptions` EXISTS live (the change list said POST/DELETE only) — specced per server truth.
4. **Rebate honesty:** `POST /api/rebate` documented as the live 501 `NOT_IMPLEMENTED` stub (feature-flagged, v1.8.0) rather than a pretend request/response.
5. **OpenAPI 3.1 correctness:** the change list's illustrative snippets used 3.0-style `nullable: true`; all converted to 3.1 unions (`type: [X, "null"]`; `metricsSnapshot` via `anyOf`), since 3.1 has no `nullable`.
6. **Auth reality specced, not the posture claim:** bearer enforcement is per-endpoint and several address-scoped surfaces (wallet summary, orders, faucet, smart-wallet reads/userops, commitment-hash) are UNGUARDED on testnet today. Specced anonymous with an explicit x-auth-posture note; tightening is a hardening-queue item, not a spec lie.
7. **`POST /api/quote` specced** (Edge paid quote, 402 + `X-Payment-Request` carrying `SkiaPaymentRequest`) — the live monetization surface CR-19's payment flow attaches to.
8. **`INSUFFICIENT_PAYMASTER_DEPOSIT` pinned to 503 retryable:true** (CR-14 listed the code without a status; 503-with-retry matches the operational reality — the sponsor funding run can change it).
9. **Out of scope, deliberately:** `GET /api` (root index) and `/api/ops/*` (operator-gated) — not in the approved CR list.
10. **Pilot roles embedded in the generated block** (CR-6 + the 2026-11-14 operator decision): base-sepolia marked PRIMARY, ethereum-sepolia validation leg, arbitrum-sepolia secondary; re-targeting to base-sepolia is one env line + one sync re-run.
