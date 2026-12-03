---
title: Configuration
description: The SkiaClient constructor surface — baseUrl, bearer, the edge-payment guard, idempotency store, retry and executor seams.
sidebar_position: 3
---

# Configuration

Everything is configured through the `SkiaClient` constructor:

```ts
const skia = new SkiaClient({ baseUrl: "http://localhost:3000" });
```

## Options

| Option | Default | Notes |
| --- | --- | --- |
| `baseUrl` | — (required) | API origin; trailing slash stripped. |
| `bearerToken` | — | The taker's 0x address. The bearer IS the caller's address (simulated ethSigAuth — see [Authentication](./authentication.md)). Required for authed calls; commit/reveal authenticate as `senderWallet`. |
| `timeoutMs` | `30_000` | Per-request timeout. |
| `maxRetries` | `3` | Transport retries after the first failure — see [Error handling](./error-handling.md) for what retries and what never does. |
| `autoPayX402` | `false` | Settle edge payment requests automatically. **Throws at construction/call time without a `paymentGuard`** — auto-pay is capped or refused, never ungated. |
| `paymentGuard` | — | Spending guard for ANY auto-pay path: caps plus allow-lists, checked BEFORE the executor runs. See [PaymentGuard](#paymentguard) below. |
| `idempotencyStore` | `MemoryIdempotencyStore` | Pluggable store for `swap()` / `commit()` results. Inject a PERSISTENT store for crash safety — with the in-memory default, a dead process loses the commit itself. That is a store choice, not an SDK one. |
| `retryMutatingRequests` | `false` | OFF by default — commit is single-fire by default; see [Idempotency and single-fire semantics](./advanced-usage.md#idempotency-and-single-fire-semantics). The `Idempotency-Key` header is still SENT on every commit, so the server can start honoring it (additive fix) without any SDK change. |
| `paymentExecutor` | server-simulated verifier | A real seam. Testnet uses the server-simulated verifier; a mainnet on-chain ERC-20 executor implements the same interface. |
| `paymentIntentSigner` | — | Optional. Attaches an EIP-191 signature binding `paymentId\|payer\|method\|path\|bodyHash\|timestamp`. Server-side enforcement is CONTRACT-2 — today the seam exists client-side, the enforcement does not. |
| `fetchImpl` | global `fetch` | Injectable fetch (tests / custom agents). |

## PaymentGuard

`autoPayX402: true` (or per-call `{ autoPay: true }`) **without** a `paymentGuard` throws at construction/call time. The guard checks per-payment amount caps, cumulative spend, payment count, and the asset / recipient / network / purpose allow-lists BEFORE the executor runs, and rejects before any money moves:

```ts
const skia = new SkiaClient({
  baseUrl,
  autoPayX402: true,
  paymentGuard: {
    maxAmountPerPayment: "1000000",     // 1 USDC (base units, 6 decimals)
    maxTotalSpend: "10000000",          // 10 USDC lifetime on this client
    maxPayments: 25,
    allowedAssets: ["USDC"],
    allowedPayTo: [SERVER_REVENUE_WALLET],
    allowedNetworks: ["base"],
    allowedPurposes: ["quote"],
  },
});
```

Violations raise `PaymentGuardViolationError` with the reason and the `paymentId` — zero payments recorded.

One pin worth keeping: spend guards belong on the canonical token tier — `allowedAssets: ["USDC", "DAI"]` — until more registry mocks deploy. Non-canonical symbols hold no on-chain balance anywhere; see [Two-tier stablecoins](./advanced-usage.md#two-tier-stablecoins).
