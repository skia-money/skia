# Skia Auth Posture — Testnet Milestone (Item 5)

Decision record for the pre-testnet plan. Short version:

> **KEEP** the `ethSigAuth` bearer for the whole testnet milestone.
> **DEFER** SIWE (Sign-In With Ethereum, EIP-4361) to **v1.7.0**.
> The **real** security boundary is — and stays — the EIP-712 order signature
> verified by SwapERC20 on-chain, not the API bearer.

---

## 1. What exists today (measured against `src/lib/server/auth.ts` + routes)

| Surface                          | Auth                                        | Behavior |
| -------------------------------- | ------------------------------------------- | -------- |
| `GET /quote` (Sovereign, free)   | bearer **optional**                         | Anonymous quotes allowed (MVP spec `security: []`); a valid bearer upgrades to tiered pricing + attribution. |
| `POST /quote` (Edge, x402)       | bearer **required**                         | `401 UNAUTHORIZED` without it; per-address burst rate limit (100/min). |
| `POST /commit`                   | bearer **required**                         | `401` without it; caller address must match the quote's taker (`403 FORBIDDEN` otherwise). |
| `POST /reveal`                   | bearer **required**                         | Same ownership check before any settlement path. |
| `GET /tier/{agentId}`, `/history`| bearer **required** + address-scoped        | `403 FORBIDDEN` when `agentId ≠ bearer`. |
| `GET /leaderboard`               | bearer **required**                         | Read-only ranking. |
| `POST /payment/verify`           | bearer **required**                         | x402 payment correlation. |
| `/webhook/subscriptions` CRUD    | bearer **required** + address-scoped        | Subscriptions are owned by the bearer address. |

Bearer format (all surfaces): `Authorization: Bearer 0x<walletAddress>` — the
simulated `ethSigAuth` scheme from upstream v1.6.3 (`http bearer`,
`bearerFormat: ethereum-signature`).

## 2. Honest limitations (testnet scope — stated, not hidden)

1. **The bearer is a *simulated* signature credential.** Today the token is the
   address string itself; possession of the address is accepted as identity.
   No EIP-191/EIP-712 signature is verified per request, there is no expiry,
   nonce, or revocation. Fine for testnet agents; unacceptable for mainnet.
2. **Custodial keys at rest are plaintext** in SQLite (`Wallet.privateKey`,
   `custody = "server-custodial"`). Encryption at rest + custody UX is the
   explicit scope of **Item 2**; the UI already carries the
   **TESTNET CUSTODIAL** warning at onboarding.
3. **`X-Integrator-Id` is attribution metadata, NOT auth.** It is an
   untrusted label (documented in `docs/extensions/integrator-attribution-v1.7.0.yaml`);
   it must never gate access. The Sovereign layer ignores it by design.
4. **x402 is payment, not auth.** A paid request proves funds moved; it does
   not prove identity. Payment verification (`/payment/verify`) and
   authentication (`ethSigAuth`) are separate axes and stay separate.

## 3. Why the bearer stays for testnet (decision rationale)

- **Agents are non-interactive.** SIWE requires a human with a wallet extension
  to click "sign". The primary consumers of this API are autonomous agents;
  a static credential is the correct shape for machine-to-machine access.
- **No settlement security depends on the bearer. Commit/reveal settlement
  authorization is the maker's EIP-712 `Order` signature, verified by the
  deployed SwapERC20 contract via `ecrecover` (proven on-chain in Item 3's
  14-check verification and Item 4's live settlement). CORRECTED 2026-11-15
  (round-4 pass, R4-1 — the v1 sentence "a leaked bearer alone cannot move
  someone's tokens without a valid signature" was FALSE as stated): the
  signature protects the MAKER side only. Taker-side authorization is the API
  credential itself — on every custody path the taker key is the
  server-custodial wallet key, so a FORGED bearer CAN drive commit/reveal or
  userops against someone's wallet: the attacker simply supplies their own
  maker signature (an order offering their own address favorable terms) and
  SwapERC20 executes the transfers. The sentence holds only where the user
  holds their own signer. What actually limits this today: the bearer is the
  address string (identity-by-assertion, §2.1) and the guarded surfaces check
  `bearer == path address` — cosmetic against a forger. What closes it:
  custody encryption-at-rest + real signature-verified auth (§4, v1.7.0).
- **Zero migration friction for integrators.** Keeping the simulated bearer
  through testnet means the v1.7.0 upgrade (real signed bearers) is the single
  breaking change agents must absorb, not two.
- **x402 already carries the Edge layer's economic gate.** Doubling it with
  heavy per-request crypto auth adds latency the testnet doesn't need.

## 4. What SIWE v1.7.0 adds (deferred scope, sketched now so v1.6.x doesn't paint us into a corner)

- **EIP-4361 sign-in for the hosted UI (human path)**: wallet signs a SIWE
  message (domain, uri, nonce, issued-at, statement binding the integrator id);
  server verifies + issues a session cookie. Human sessions get wallet-bound
  identity; the **bearer stays** for the pure API/agent path.
- **Real `ethSigAuth` for API agents**: bearer becomes an actual
  `0x`-prefixed EIP-191 signature over a server-issued challenge (or a
  short-lived JWT derived from one). Address is recovered, not asserted.
- **Key custody upgrade path** (pairs with Item 2): encrypted-at-rest custodial
  keys, optional export/"bring your own key" so a session can settle from the
  user's own signer.
- Nonce store + replay protection for SIWE messages (single-use, TTL).

## 5. Mainnet promotion checklist (testnet → production)

- [ ] Replace simulated bearer with real signature-verified auth (§4).
- [ ] Custodial keys encrypted at rest; custody UI + export (Item 2 follow-through).
- [ ] SIWE sessions for the hosted UI; bearer scoped to agent API keys.
- [ ] Per-integrator allowlisting + tier-gated rate limits driven by
      `X-Integrator-Id` **after** it is signature-bound (extension v1.7.0).
- [ ] 401/403 error shapes unchanged (`UNAUTHORIZED`, `FORBIDDEN`,
      `retryable: false`) so existing agent code survives the upgrade.

## 6. Cross-references

- `docs/mvp-spec-v0.1.0.yaml` — `securitySchemes.ethSigAuth` carries the
  condensed posture + `x-auth-posture` vendor block (this document in spec form).
- `docs/extensions/integrator-attribution-v1.7.0.yaml` — attribution ≠ auth.
- `docs/testnet-deployment.md` — key custody roles (deployer/relayer/taker).
- worklog.md Task 2 (custodial keys), Task 11 (on-chain settlement = the real boundary).
