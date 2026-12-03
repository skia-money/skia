---
title: Migration guides
description: v0.2.0 external-review hardening, the v0.2.1 CONTRACT-5 cutover, and where the SDK stands against the v0.4.7 wire.
sidebar_position: 7
---

# Migration guides

## v0.2.0 — external-review hardening (round 2)

Highlights from the external-review round. The first reviewer could not see `types.ts` or `errors.ts`; every resolution below was re-verified against live server code before shipping, and the drift ledger (`docs/ops/sdk-hardening-drift.md`) carries the proofs.

- Chain labels vs REAL settlement ids separated — `SKIA_CHAINS.settlementChainIdNumeric`; see [Chain-id discipline](./advanced-usage.md#chain-id-discipline).
- Two-tier stablecoin registry — accepted vs canonical-deployed.
- `txHash: null` + `settlementMode` on simulated settlements — a swap can no longer "succeed" with a hash that exists nowhere.
- `MakerIntent` rename — the "unsigned" intent carries the maker's signature; the wire field stays `unsignedIntent` for contract stability, the client-side type is honest.
- ONE canonical `commitmentExpiry` wire format (unix seconds) — hash parity re-proven live. ISO is still accepted server-side during the transition.
- Retry rule fixed — body-less 5xx is retried again.
- `OrderSenderMismatchError` now catches server-side mismatches, not just client assumptions.
- ONE strict payment-request decoder — full shape validation, base64url-tolerant, UTF-8-correct.
- Payment requests gained `expiresAt` + `requestBinding` — the guard enforces both when the server sends them.
- Honest custody annotations — see [Authentication and custody](./authentication.md).

## v0.2.1 — CONTRACT-5 cutover

- 4 orphaned deployments gained app-chain keys — `robinhood`, `mantle`, `ink`, `xlayer` — so **all 7 canonical testnets became addressable** through their app-chain key.
- `taiko` / `bsc` / `polygon` marked **dormant** (`status` field) — no deployment, not tested, not Phase 1 (operator decision). The SDK **refuses them client-side** (`InvalidParamError`); the server keeps them on the wire only for backward compatibility and marks them `status: "dormant"` everywhere.

```ts
import { SKIA_LIVE_CHAINS, SKIA_DORMANT_CHAINS, isDormantChain } from "@skia-money/sdk";
SKIA_LIVE_CHAINS;        // ["ethereum", "arbitrum", "base", "robinhood", "mantle", "ink", "xlayer"]
SKIA_DORMANT_CHAINS;     // ["taiko", "bsc", "polygon"]
isDormantChain("taiko"); // true
```

## Current wire (spec v0.4.7) vs SDK v0.2.1 — catch-up tracked, not shipped

Round-13 amendment (E) of spec v0.4.7 puts the WIRE at **twelve app-chain keys**:

| Tier | Keys |
| --- | --- |
| Live (8) | `ethereum`, `arbitrum`, `base`, `robinhood`, `mantle`, `ink`, `xlayer`, `monad` — each backed by a deterministic canonical testnet deployment (monad's was reproduced 2026-11-19) |
| Dormant (4) | `taiko`, `bsc`, `polygon`, `hyperevm` — wire-accepted for backward compatibility; hyperevm is STAGED (pre-furnished EP v0.7) |

The SDK as of v0.2.1 carries **ten keys** (7 live + 3 dormant) and refuses dormant keys client-side. To be explicit: **the SDK does not know `monad` or `hyperevm` yet.** The catch-up toward the 12-key wire is tracked in `docs/ops/sdk-hardening-drift.md` and has NOT shipped in v0.2.1. Pin integrations to the ten SDK-known keys until the catch-up release lands; the SDK-known matrix as it exists today is in [Advanced usage](./advanced-usage.md#chain-id-discipline).
