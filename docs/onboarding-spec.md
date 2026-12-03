# Skia Onboarding Spec — the User Journey (Portis-days UX, ERC-4337 underneath)

Status: DESIGN (operator-directed, Nov 2 2026). Anchors the M4 "onboarding is
seamless" exit criterion. Zero implementation in this document — Bucket-1
contracts and the agent API surface are UNCHANGED. Owner: Skia core.

> Product contract, one sentence:
> **An identifier (email OR unique name) + a password gets you a usable wallet
> in under a minute — no extension, no gas, no seed-phrase quiz before first
> use — and the seed phrase lives behind the scenes with a "write it down"
> recommendation, exactly like the Portis days.**

The Portis reference (operator's words): embedded wallet, email+password login,
keys managed invisibly, dapp onboarding with zero ceremony. Portis hid the key
completely; we differ deliberately in ONE place — we SHOW the seed once and
recommend writing it down, because Skia's brand is sovereignty, and a user who
cannot leave is not sovereign.

---

## 1. Identifier model — "a name, not an inbox" (operator requirement)

- The identifier is an **email OR a unique name** — a human-readable HANDLE.
- It is **not dependent on the email account**: no magic links, no inbox
  verification required to create or access the wallet. Losing the inbox must
  never lock a user out. (Optional, clearly-labeled email verification may
  exist later for UX convenience only — it is never load-bearing.)
- Uniqueness: case-insensitive, stored lowercased; enumeration rate-limited
  (existing `rate-limit.ts` lane).
- The identifier+password pair is self-contained: with the password (or the
  seed) alone, the wallet is fully recoverable on any device.

## 2. Credential & key storage — where the 12 words live (operator question)

**Answer: client-side generation, password-encrypted at rest, server = dumb
ciphertext vault, user's written backup = the real recovery.**

Provisioning flow (all key material generated client-side):

```
signup(identifier, password)
  1. client generates EOA keypair locally        (viem generatePrivateKey)
  2. KEK   = Argon2id(password, saltUser)        (client-side; server NEVER
                                                  sees password or KEK)
  3. blob  = AES-256-GCM(key=KEK).encrypt(pk)    (12-word BIP-39 shown ONCE
                                                  behind a write-it-down
                                                  interstitial BEFORE encryption)
  4. POST /accounts { identifier,
       authHash  = Argon2id(password, "auth" domain salt),   // login verify
       kdfParams, salt, ciphertextBlob }                     // wallet decrypt
  5. server creates the identity row + stores the blob. Done.
```

- **Auth hash ≠ encryption key**: distinct domain salts. A server breach
  yields a login-verifier and ciphertext — no keys, no passwords, no KEK.
- Storage locations of the master key: (a) user memory only while unlocked,
  zeroed on lock; (b) optional client-side IndexedDB cache, auto-locked;
  (c) server ciphertext blob (cross-device sync); (d) the user's paper backup.
- Backup UX: full-screen seed display, copy disabled, screenshot warning,
  **2-of-4 word confirmation challenge** → account marked `backedUp`;
  skippable with a persistent nag until confirmed (never blocks first trade).
- Re-display of the seed requires the password + explicit warning, and is
  rate-limited + audit-logged.

## 3. EOA or smart wallet? Both — composed (operator question)

The user gets ONE visible wallet that is a smart account, owned by an EOA they
never have to think about:

| Layer | What it is | What the user experiences |
|---|---|---|
| EOA (master signer) | generated in §2, encrypted at rest | invisible; "the key behind the scenes" |
| **SkiaAccount** (ERC-4337) | `CREATE2(factory, salt, keccak(initCode(entryPoint, owner)))` | **their wallet address — computable and displayed INSTANTLY at signup, zero gas (counterfactual)** |
| Session keys | v1 on-chain policy (shipped, Step 3) | day-to-day signing; scoped, expiring, revocable; master key stays cold |
| Paymaster | Task 23-bounded sponsor budget | first action pays ZERO gas — deploy + action in ONE sponsored userOp |

The magic moment this architecture already enables: the address exists
mathematically before any deployment (SkiaAccountFactory.getAddress), so
signup shows a real, deposit-ready wallet address with **no transaction at
all**. The account deploys lazily on first use, gas-sponsored.

## 4. Recovery matrix (stated honestly at signup)

| Scenario | Path |
|---|---|
| Device lost, password remembered | login anywhere → server ciphertext → decrypt with password |
| Password forgotten, seed saved | seed-import → key recovered → re-encrypt under new password (blob rotated) |
| **Both lost** | **irreversible loss** — no custodial bailout. Stated plainly at signup; this is the sovereignty trade |
| Seed compromised | v1 honest limitation: move funds to a new account (master key = account). Owner-rotation module = parking lot |
| Password reset request | REQUIRES the seed (proves custody) — otherwise "password reset" would be a custodial backdoor, contradicting §1 |

## 5. Custody evolution (from today's testnet model)

Today (testnet, honest + warned): server-custodial wallets, keys in SQLite,
TESTNET CUSTODIAL banner, bearer = address string (agents). This spec does not
retrofit that — it defines the NEXT stage, phased so nothing in Bucket 1 moves:

- **Phase A (now, M1)** — unchanged: custodial testnet wallets + agent bearer.
- **Phase B (M2, SDK)** — embedded-wallet accounts ship for the human/TMA
  path per §2–§4; server plaintext custody shrinks to legacy rows only.
- **Phase C (M4, TMA)** — Telegram Mini App: TMA initData-signed auth binds a
  telegram identity to the SAME account (convenience layer, not a new
  identity); seed backup flow enforced inside the TMA; session keys carry all
  day-to-day actions; gas always sponsored.
- Agents NEVER migrate to passwords: identifier+password is the HUMAN path.
  The agent path keeps the bearer (SIWE/EIP-4361 upgrade remains v1.7.0 scope
  per docs/auth-posture-testnet.md). Two surfaces, one account model.

## 6. Security invariants (hard requirements, non-negotiable)

1. Plaintext private key exists ONLY in client memory, post-unlock.
2. Server stores: identifier, auth hash, KDF params/salt, ciphertext blob —
   nothing else. No plaintext keys, ever (closes auth-posture Item 2).
3. Argon2id (memory-hard; PBKDF2-SHA256 ≥600k fallback only for constrained
   webviews), unique per-user salt, domain-separated auth vs KEK derivation.
4. No inbox verification gates wallet access (§1).
5. Seed display flow per §2 (once, challenge-gated, logged).
6. Identifier enumeration rate-limited; login constant-time comparisons.
7. Blob sync is versioned and client-confirmed; the server cannot rotate
   ciphertext unilaterally (no silent key-replacement).

## 7. Integration points with what already exists

- Identity row keys the existing tier engine (`TierProfile.agentId`).
- Counterfactual math: `chain/smart-account.ts` `getAccountAddress` (already
  chain-agnostic — same address on all core-four chains).
- Sponsorship bounds: `smart-wallets.ts` draw cap (0.005 ETH/day/wallet) +
  `sponsor-budget.ts` supply loop — unchanged.
- Session keys: v1 on-chain policy (shipped) → v2 grammar per
  docs/session-key-architecture.md — unchanged.

## 8. Open product decisions (operator)

1. Seed display at signup: skippable-with-nag (recommended) vs forced gate?
2. Unique names without any email at all — allowed from day one, or email
   first with names later? (Recommend: allow both from day one; §1 supports it.)
3. `backedUp` state as a tier/rebate input later (parking lot — do NOT tie
   onboarding incentives into Bucket 1).
4. TMA auto-provisioning: create the embedded wallet on first TMA open, or
   require explicit signup first? (Recommend: explicit — the backup moment
   deserves intent.)
