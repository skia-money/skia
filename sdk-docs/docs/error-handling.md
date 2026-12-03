---
title: Error handling
description: The full error taxonomy and the retry rules — what retries, what never does, and what fails fast client-side.
sidebar_position: 5
---

# Error handling

## Taxonomy

| Error | Base | Carries | Raised when |
| --- | --- | --- | --- |
| `SkiaApiError` | `SkiaError` | `status`, server `code`, `retryable`, `details` | Any API error response. Server codes map 1:1 (`COMMITMENT_HASH_MISMATCH`, `QUOTE_EXPIRED`, `SIGNER_MISMATCH`, ...). |
| `RateLimitError` | `SkiaApiError` | `retryAfterSeconds` | 429 with a `Retry-After` header. |
| `PaymentRequiredError` | `SkiaApiError` | Raw payment header + decoded request | 402 on an edge quote — see [Edge payments](./advanced-usage.md#edge-payments). |
| `AlreadyRevealedError` | `SkiaApiError` | — | Reveal against an already-revealed commit. Also the crash-recovery trigger — see [Crash recovery](./advanced-usage.md#crash-recovery). |
| `CommitExpiredError` | `SkiaApiError` | — | Reveal past the commitment deadline. |
| `OrderSenderMismatchError` | `SkiaApiError` | — | Server-side `ORDER_SENDER_MISMATCH` — e.g. an anonymous quote committed under a taker but revealed without a custodial taker. |
| `SkiaNetworkError` | `SkiaError` | — | Genuine transport failure only. API errors are never relabeled into this — including inside the payment executor, where 429/404 from `/payment/verify` surface as typed `SkiaApiError`. |
| `PaymentGuardViolationError` | `SkiaError` | reason, `paymentId` | The guard rejects before the executor runs — zero payments recorded. See [PaymentGuard](./configuration.md#paymentguard). |
| `McpRpcError` | — | JSON-RPC `code` / `data` | A well-formed JSON-RPC error response. |
| `McpProtocolError` | — | — | Protocol violation — e.g. a JSON-RPC response id that does not match its request id. |
| `InvalidParamError` | `SkiaError` | — | Client-side fail-fast — dormant chain keys, malformed input — thrown before any network call. |

Two fidelity notes:

- Typed errors carry the server's REAL status. The 400/410 defaults document the live contract; a future 409 for already-revealed passes through unchanged.
- A 2xx response with a non-JSON body raises `SkiaApiError` with code `MALFORMED_RESPONSE` — never a null that crashes downstream.

## Retry rules

Exponential backoff with **full jitter** — base 500ms, cap 8s, 3 retries (tunable via `maxRetries`), honoring `Retry-After`.

| Response class | Retried? | Why |
| --- | --- | --- |
| Transport errors | Yes | Network-level failure — the request may not have arrived. |
| 429 / 5xx | Yes | Includes 5xx with NO JSON body — a gateway 502/503 HTML page used to classify as non-retryable through a dead ternary; fixed in external-review round 2. |
| 402 (payment required) | **Never** | Protocol error — the payment request must be settled, not retried. |
| Commitment-hash mismatch | **Never** | Protocol error — retrying the same payload reproduces the same mismatch. |
| Single-fire reveal / commit | **Never** | Protocol semantics — see [Idempotency and single-fire semantics](./advanced-usage.md#idempotency-and-single-fire-semantics). |

`MALFORMED_RESPONSE` sits outside the retry decision: it is a client-side classification of a 2xx body, and the crash-safety posture around it (single-fire semantics, persistent stores) is covered in [Advanced usage](./advanced-usage.md).
