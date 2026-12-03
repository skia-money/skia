---
title: Welcome
description: What @skia-money/sdk is, what it covers, and where the rest of the documentation lives.
sidebar_position: 1
---

# Welcome

`@skia-money/sdk` is a hardened TypeScript client for the **Skia settlement API** — commit/reveal swaps, edge-layer payments, portfolio and tier reads, and an MCP (JSON-RPC 2.0) client.

It is built **against the live server contracts, not a spec guess**. Where the incoming skeleton and the server disagreed, the server won. Where the SDK and the wire still disagree — the wire is ahead — the gap is documented rather than papered over. See the wire-drift note in [Advanced usage](./advanced-usage.md#wire-drift).

## What it covers

- **One-shot sovereign swaps** — `swap()`: quote → commit → reveal, single-fire, idempotent by key.
- **Commit/reveal primitives** — the commitment hash is computed locally (keccak256 over abi.encodePacked semantics) with a client-generated `bytes32` commit nonce. The server recomputes and verifies at commit time — parity is by construction and provable at runtime via `client.serverCommitmentHash({...})`.
- **Edge payments with PaymentGuard** — the pay-and-resubmit 402 flow, with amount caps and allow-lists checked before any money moves.
- **Idempotency + single-fire semantics** — pluggable idempotency store; reveal and commit are single-fire by default.
- **Crash recovery** — `resumeSwap()`, order-history recovery, refuse-to-guess on ambiguous matches.
- **MCP client** — `SkiaMcpClient` with a typed handshake and the shared error taxonomy.

## Posture worth reading before production work

Two facts to internalize early, both disclosed rather than hidden: `server-custodial` is the only production custody path in Phase 1, and the auth bearer is an unsigned address (simulated ethSigAuth). Details in [Authentication](./authentication.md).

## Where the rest of the documentation lives

| Resource | Where |
| --- | --- |
| General developer docs | [docs.skia.money](https://docs.skia.money) — Mintlify, built from `docs/` in the repo root. The two sites cross-link. |
| API reference | Generated from the OpenAPI spec of record, `docs/mvp-spec-v0.4.7.yaml`. |
| SDK drift ledger | `docs/ops/sdk-hardening-drift.md` — every skeleton-vs-server divergence, proven by smoke runs. |
| External-review resolutions | `docs/ops/contract-updates-v0.3.1-sdk-feedback.md`. |

## Next steps

1. [Installation](./installation.md) — consume from the monorepo; npm publication is gated.
2. [Configuration](./configuration.md) — the full `SkiaClient` constructor surface, including the PaymentGuard.
3. [Authentication](./authentication.md) — the bearer-is-an-address posture, custody tiers, and the disclosed mainnet blockers.
4. [Advanced usage](./advanced-usage.md) — chain ids, stablecoin tiers, simulated settlements, crash recovery, edge payments, MCP.
5. [Error handling](./error-handling.md) and [Migration guides](./migration-guides.md).
