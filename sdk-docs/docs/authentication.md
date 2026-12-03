---
title: Authentication and custody
description: The bearer-is-an-address testnet posture, the custody ladder, and the disclosed mainnet blockers (CONTRACT-2 / CONTRACT-4).
sidebar_position: 4
---

# Authentication and custody

## The bearer is the caller's address

Auth on the current server is **simulated ethSigAuth**: the bearer token is an UNSIGNED address. Wallet creation, commit, and reveal authenticate as `senderWallet`. Pass `bearerToken` in the config to pin it — see [Configuration](./configuration.md).

This is fine for testnet due diligence and a **mainnet blocker**. Nothing in the SDK stores or transmits key material — signers are injected (`paymentIntentSigner` today; a challenge-signature scheme is CONTRACT-4), so the auth upgrade path does not require the SDK to ever hold a key.

## Known server-side weakness (documented, not hidden)

Payment correlation is by UNSIGNED bearer address: anyone who knows a payer's address can consume that payer's confirmed-but-unconsumed payment. Acceptable for Phase 1 testnet by explicit operator decision. CONTRACT-2 (payment-intent signature verification) plus CONTRACT-4 (real auth) close it on the mainnet path.

## Custody posture

`WalletSummary.custody` is one of three values. Read this table before quoting "you keep your keys" anywhere:

| Value | Meaning | Production status |
| --- | --- | --- |
| `server-custodial` | The server holds the wallet; the caller addresses it by 0x address. | **The only production path in Phase 1.** |
| `simulated` | Testnet simulation surface. | Testnet only. |
| `external` | Typed for wire completeness. | **NOT verified end-to-end.** Self-custody claims wait until the external path passes an E2E gate. |

## Disclosed mainnet blockers

- **CONTRACT-2** — payment-intent signature verification. The client-side seam (`paymentIntentSigner`, EIP-191 over `paymentId|payer|method|path|bodyHash|timestamp`) already exists; server-side enforcement does not.
- **CONTRACT-4** — real auth — a challenge-signature scheme replacing the unsigned bearer.

Both are tracked in the SDK feedback ledger, `docs/ops/contract-updates-v0.3.1-sdk-feedback.md`.
