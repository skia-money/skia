---
title: Advanced usage
description: Chain-id discipline, two-tier stablecoins, simulated settlements, single-fire semantics, crash recovery, edge payments, the MCP client, and the current wire drift.
sidebar_position: 6
---

# Advanced usage

## Chain-id discipline

`chainId` is the app-chain STRING key (`"arbitrum"`), never a numeric EIP-155 id. Labels, status, and settlement ids are three different things, and conflating them has burned this codebase once already: the original skeleton pinned X Layer to `195` — a dead pin; X Layer testnet is **1952**.

- `SKIA_CHAINS[key].chainIdNumeric` is the **production (mainnet) id the label derives from** — do NOT build signature domains or explorer links from it.
- The REAL settlement ids live in `SKIA_CHAINS[key].settlementChainIdNumeric` and, authoritatively, in `WalletSummary.settlementNetwork.chainIdNumeric`.

```ts
import { settlementNumericIdFor } from "@skia-money/sdk";
settlementNumericIdFor("xlayer"); // 1952 — use for domains/explorers (NOT 195)
```

The SDK-known chain matrix as of v0.2.1:

| app-chain key | label id (production) | settlement (testnet) | status |
| --- | --- | --- | --- |
| `ethereum` | 1 | 11155111 (sepolia) | live |
| `arbitrum` | 42161 | 421614 (sepolia) | live |
| `base` | 8453 | 84532 (sepolia) | live |
| `robinhood` | 46630 (no mainnet yet — the testnet id IS the label id) | 46630 | live |
| `mantle` | 5000 | 5003 (sepolia) | live |
| `ink` | 57073 | 763373 (sepolia) | live |
| `xlayer` | 196 | 1952 (NOT the dead 195 pin) | live |
| `taiko` / `bsc` / `polygon` | 167000 / 56 / 137 | null — DORMANT, no deployment, not Phase 1 | dormant |

Only the label matching the ACTIVE settlement network settles on-chain; the other live labels settle DB-simulated with honest labels (`onChain: false`, `txHash: null`). Dormant keys are refused client-side (`InvalidParamError`). The canonical Phase-1 matrix is 7 testnet deployments, all addressable through their app-chain key since the CONTRACT-5 cutover, and the SDK diffs the matrix against the live server in-band:

```ts
const coverage = await skia.getNetworkCoverage();
coverage.addressable;   // all 7 deployments (robinhood-testnet 46630, mantle-sepolia 5003,
                        // ink-sepolia 763373, xlayer-testnet 1952 — NOT 195 — included)
coverage.dormantKeys;   // ["taiko", "bsc", "polygon"] — marked, refused client-side
coverage.matrixDrift;   // must stay empty — CI check against your target deployment
```

## Two-tier stablecoins

The API **accepts** seven symbols: `LUSD, PYUSD, USDS, USDC, USDT, GHO, DAI` — all in `SKIA_TOKENS`. Only **USDC and DAI** have deployed mocks in the canonical testnet registry (`MockUSDC` / `MockDAI` — `SKIA_CANONICAL_TOKENS`). Two tiers, do not conflate them:

```ts
import { isCanonicalTestnetToken, CANONICAL_TOKEN_REGISTRY } from "@skia-money/sdk";
isCanonicalTestnetToken("USDC"); // true  — settlement-real (registry mock)
isCanonicalTestnetToken("USDT"); // false — accepted symbol, NO on-chain balance
```

Non-canonical symbols resolve to synthetic addresses on the simulated surface and hold NO on-chain balance anywhere. Keep spend guards pinned to the canonical tier (`allowedAssets: ["USDC", "DAI"]`) until more mocks deploy — see [PaymentGuard](./configuration.md#paymentguard).

## Simulated settlements

A swap can succeed without touching a chain (DB-simulated settlement on non-backed labels). Every reveal response is normalized by the SDK:

```ts
const result = await skia.swap({ ... });
result.settlementMode; // "on-chain" | "simulated"
result.txHash;         // null when simulated — NEVER link it to an explorer
result.onChain;        // wire flag (server)
```

The server historically wired a synthetic hash on the simulated path; the SDK normalizes it away so front ends cannot link a fake hash. Crash recovery handles simulated settlements too — it returns `txHash: null`, `recovered: true` instead of throwing.

## Idempotency and single-fire semantics

- `swap()` and `commit()` accept an `idempotencyKey` and cache results in a pluggable store (`MemoryIdempotencyStore` default — inject your own for persistence across restarts).
- `reveal()` is **single-fire**: no transport retry. An already-revealed commit throws `AlreadyRevealedError`.
- `commit()` is **single-fire by default too**: the server ignores the `Idempotency-Key` header (CONTRACT-1), so an automatic mid-timeout retry could double-commit. Opt back in with `retryMutatingRequests: true` — see [Configuration](./configuration.md).
- The header is still SENT on every commit, so the server can start honoring it (additive fix) without any SDK change.

## Crash recovery

Two crash windows, two answers:

1. **Died between commit and reveal** — with a persisted `CommitResult` in hand, call `resumeSwap({ commit })`: it reveals once, and if the server answers ALREADY_REVEALED it recovers the result from order history.
2. **Died right after reveal, before the store write** — the next `swap()` / `resumeSwap()` gets ALREADY_REVEALED with no cached result, and now recovers the txHash from `GET /api/wallets/{address}/orders` (matching by window + token hints; marked `recovered: true` in the response). Zero or multiple candidates refuse to guess — money is never matched ambiguously.

```ts
// process restart with a persisted CommitResult:
const result = await skia.resumeSwap({ commit: persistedCommit });
if (result.recovered) console.log("recovered from order history:", result.txHash);
```

For full crash safety pair both with a PERSISTENT `IdempotencyStore` — with the in-memory default, a dead process loses the commit itself (that is a store choice, not an SDK one).

## Edge payments

**This is not x402.** The type name `X402PaymentRequest` is the server's legacy wire name; the flow is Skia's own pay-and-resubmit protocol. Honest comparison:

| Standard x402 (v1/v2) | Skia edge payment |
| --- | --- |
| 402 body carries requirements `{scheme, network, price, payTo}` | 402 + custom `X-Payment-Request` header (base64 JSON) |
| Client SIGNS the payment, attaches it to the retried request (`X-PAYMENT` / `PAYMENT-SIGNATURE`) | Payment settled OUT OF BAND (`POST /api/payment/verify {paymentId}` on testnet) |
| Facilitator verifies / settles | Payment correlated server-side by the payer's **bearer address**; the retry carries nothing |
| Coinbase Bazaar can index it | Nothing standard to index |

Consequence (accepted for Phase 1): a standard-x402 wallet cannot pay Skia and no facilitator/Bazaar integration exists. Standardization is tracked as CONTRACT-3 and is a mainnet-gate decision, not a testnet change.

```ts
// Auto: settle the 402 payment request and resubmit — REQUIRES a guard
const { quote, payment } = await skia.getEdgeQuote(
  { chainId: "base", tokenIn: "USDC", tokenOut: "USDS", amountIn: "1000" },
  { autoPay: true }
);

// Manual: take the payment request, settle it yourself, resubmit
const req = await skia.getEdgeQuotePaymentRequest(params); // strictly validated 402 payload
const verification = await skia.payX402(req);              // POST /payment/verify
// ...resubmit the identical quote under the same bearer
```

Auto-pay is capped or refused — the guard requirement and its caps are in [Configuration](./configuration.md#paymentguard).

## MCP client

```ts
import { SkiaMcpClient } from "@skia-money/sdk";

const mcp = new SkiaMcpClient({
  baseUrl: "http://localhost:3000",
  bearerToken: taker,
  clientInfo: { name: "my-agent", version: "1.2.0" }, // sent in the handshake
});
await mcp.initialize(); // + notifications/initialized
const tools = await mcp.listTools();
const res = await mcp.callTool("skia_quote", {
  chainId: "arbitrum",
  tokenIn: "USDC",
  tokenOut: "DAI",
  amountIn: "100",
});
```

Hardening: HTTP failures map onto the shared error taxonomy — 429 becomes `RateLimitError` with Retry-After, 401/4xx/5xx become `SkiaApiError` — and JSON-RPC response ids are matched to request ids (`McpProtocolError` on mismatch). See [Error handling](./error-handling.md).

## Wire drift

Round-13 amendment (E) of spec v0.4.7: the WIRE accepts **twelve app-chain keys** — eight live (`ethereum`, `arbitrum`, `base`, `robinhood`, `mantle`, `ink`, `xlayer`, `monad`) plus four dormant (`taiko`, `bsc`, `polygon`, `hyperevm` — hyperevm staged). The SDK as of v0.2.1 carries **ten keys** (7 live + 3 dormant) and refuses dormant keys client-side. `monad` and `hyperevm` are NOT in the SDK yet — the catch-up toward the 12-key wire is tracked in `docs/ops/sdk-hardening-drift.md`, not shipped. The version-by-version picture is in [Migration guides](./migration-guides.md).
