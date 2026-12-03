---
title: "Skia TypeScript SDK"
description: "The hardened TypeScript client for the Skia settlement API — commit/reveal swaps, edge payments with PaymentGuard, crash recovery, and an MCP client."
sidebar_position: 0
---

# Skia TypeScript SDK

`@skia-money/sdk` is the hardened TypeScript client for the Skia settlement
API — built against the live server contracts, not a spec guess.

Start here:

- [Intro](./intro) — what the SDK covers.
- [Installation](./installation) — consume from the monorepo (npm publication pending).
- [Configuration](./configuration) — the `SkiaClient` options and `PaymentGuard`.
- [Authentication](./authentication) — the testnet bearer posture and custody table.
- [Error handling](./error-handling) — the typed error taxonomy and retry rules.
- [Advanced usage](./advanced-usage) — chain-id discipline, idempotency, crash recovery, edge payments, MCP.
- [Migration guides](./migration-guides) — what changed between hardening rounds.

**Other surfaces:**

- General protocol docs and the generated API Reference: [docs.skia.money](https://docs.skia.money).
- The live API: `https://api.skia.money` — discovery at `/api/layer-info`.
- Agent integration over MCP: see [the MCP guide](https://docs.skia.money/mcp-server).
