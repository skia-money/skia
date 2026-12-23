# Skia Settlement Interface Reference — SwapERC20 (EIP-712 types, ABI, self-checks)

> Purpose: the publishable contract interface for direct integrators and AI
> agents — the exact EIP-712 encoding, the typehash set, the fee model, the
> authorization model, and the revert taxonomy. Shipped per the external
> round-3 legibility finding ("Skia is built for AI agents but is currently
> illegible to AI agents — no public ABI, no published type definitions").
> This document plus `docs/abi/SwapERC20.json` is the content half of that
> fix; explorer source verification is the operator half (§9).
>
> Provenance: every constant below is either quoted from the pinned source
> (`contracts/src/SwapERC20.sol`, byte-identical to the deployed bytecode on
> all eight live canonical chains — keccak `0x6acdb974…21b7db`, 7019 bytes,
> externally reproduced twice; monad-testnet joined 2026-11-19 via payload
> replay, see docs/ops/monad-deployment-and-hyperevm-staging-2026-11-19.md)
> or recomputed with keccak256 and cross-checked against the deployed value.
> Nothing here is guesswork.

## 1. The contract

- **SwapERC20** — `0xe5Ee89fA4b3Ea79937a69609EC93Cd3b83E24bAc` (identical
  address on all eight live canonical chains — seven original CREATE2
  deployments plus monad-testnet, payload-replayed 2026-11-19 with the same
  CREATE2 parity).
- Self-contained (no OpenZeppelin), solc 0.8.28, EIP-2 malleability-guarded
  signatures, reentrancy-guarded settlement.
- Full ABI: **`docs/abi/SwapERC20.json`** (36 entries, extracted from the
  pinned build artifact `contracts/out/SwapERC20.sol/SwapERC20.json`).

## 2. EIP-712 domain

| Field | Value |
| --- | --- |
| `name` | `"SwapERC20"` |
| `version` | `"4"` |
| `chainId` | the chain's REAL numeric id (421614 arbitrum-sepolia, 5003 mantle-sepolia, 84532 base-sepolia, 11155111 ethereum-sepolia, …) |
| `verifyingContract` | `0xe5Ee89fA4b3Ea79937a69609EC93Cd3b83E24bAc` |

`DOMAIN_TYPEHASH = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")`
→ `0x8b73c3c69bb8fe3d512ecc4cf759cc79239f7b179b0ffacaa9a75d522b39400f` (the canonical EIP-712 domain typehash).

**Divergence from upstream AirSwap v4 (testnet simplification, always
correct on the live chain):** `domainSeparator()` is computed against the
CURRENT `block.chainid`, not a deployed-at snapshot. Sign with the live
chain id; do not cache separators across chain forks.

## 3. The Order struct — NESTED, and the one trap that eats integrators

```
Order     = nonce(uint256), expiry(uint256), protocolFee(uint256),
            signer(Signer), sender(Sender), affiliate(Affiliate)
Signer    = wallet(address), token(address), amount(uint256)
Sender    = wallet(address), token(address), amount(uint256)
Affiliate = wallet(address), token(address), amount(uint256)
```

**The encodeType actually hashed (canonical EIP-712: primary struct first,
referenced structs appended ALPHABETICALLY — Affiliate, Sender, Signer):**

```
Order(uint256 nonce,uint256 expiry,uint256 protocolFee,Signer signer,Sender sender,Affiliate affiliate)Affiliate(address wallet,address token,uint256 amount)Sender(address wallet,address token,uint256 amount)Signer(address wallet,address token,uint256 amount)
```

| Constant | Value | Notes |
| --- | --- | --- |
| `ORDER_TYPEHASH` (deployed, **the correct one**) | `0x2584b14efb84ff98f311d24edc9a461a1279e0833f15224f978b28bc0b18ba75` | keccak over the FULL encodeType above — recomputed and matched against the deployed constant |
| keccak over the primary-struct-only string | `0x4b5319baa7bc0b62717e598c044c6d0fdadc2586bb7e253a377fad0fef87ce98` | **THE TRAP.** Hashing the deployed typehash VALUE over 12 flat scalars, or keccaking only the primary part, produces a digest the contract rejects with `UNAUTHORIZED` at the signer-match require (`SwapERC20.sol:320-323`) — indistinguishable from an authorization failure. This exact construction was reproduced deterministically from the external round-2 report. |
| `SIGNER_TYPEHASH` | `0x1989a997174f4815024130298b473f9fca68be843e86fa16000c859c692db789` | keccak `"Signer(address wallet,address token,uint256 amount)"` |
| `SENDER_TYPEHASH` | `0xd4c475f490aa8c6695c23129b62e43f4ff7bd0e8a6ec9c4604456e4bdfa1e7b1` | keccak `"Sender(address wallet,address token,uint256 amount)"` |
| `AFFILIATE_TYPEHASH` | `0x396093ac69cb7543bca5866ca056f5516f50657e03c4e51fb851d443bf7a72be` | keccak `"Affiliate(address wallet,address token,uint256 amount)"` |

hashStruct: `keccak256(abi.encode(ORDER_TYPEHASH, nonce, expiry, protocolFee, hashSigner, hashSender, hashAffiliate))`; full digest: `keccak256(abi.encodePacked("\x19\x01", domainSeparator(), hashOrderCore))`.

Signature: 65-byte `r||s||v` (signatureType 0), EIP-2 s-value bound.
`affiliate` is the zero-address struct in current production quotes.

### The free self-check — run it before spending gas

The deployed contract exposes both digest getters:

- `hashOrderCore(order)` — selector `0x322e6d1a` (pure)
- `hashOrder(order)` — selector `0x8c51e6d0` (view)

Your locally computed digest MUST equal these. If `hashOrderCore` matches
but your digest doesn't, your encoding is wrong — stop, don't guess. (The
external round-2 tester captured these getters returning hashes that
disagreed with their local digest and misattributed the mismatch to an
"authorization gate". It was the encoding, both times.)

## 4. Fee model

- `protocolFee` is carried INSIDE the signed order (basis points,
  `FEE_DIVISOR = 10_000`), so a caller cannot tamper with it.
- Charged to the **SIGNER** in the **signer token**, **on top of**
  `signerAmount`: `feeAmount = signerAmount * protocolFee / 10000`,
  capped at `MAX_PROTOCOL_FEE = 1000` (10%).
- `feeWallet` = treasury from the first block (constructor-pinned;
  `0x8463c76931F5B80376fF2cf2e0424a88C6b8558c` on the canonical set).
- Externally observed rate: 7 bps to Treasury on top of `signerAmount`
  (round-3 direct settlements). The rate is relayer-configured per order.
- **LIVE RECEIPT (X Layer, 2026-11-22):** first official↔official settle —
  4.0 USDC_TEST ↔ 4.0 USD₮0, 7 bps: signer w0 paid **4.0028 USDC_TEST**
  (leg + fee, exactly 7 bps on top, in the signer token), sender w1 moved the
  FULL 4.0 USD₮0, Treasury accrued +0.0028 USDC_TEST (its first
  USDC-denominated accrual). Settle tx `0x00a2d143…f0f97`, 173,949 gas. The
  model above is now receipt-confirmed, not merely source-confirmed
  (docs/ops/rehearsal-evidence-intake-2026-11-22.md §1).

## 5. Entry points

- **`swap(order)`** — sender-bound settlement. Requires
  `sender.wallet != address(0)` (`INVALID_SENDER` otherwise). Caller must be
  the bound senderWallet **or** a party the signer authorized (§7). Nonce
  burns under the **taker's** bitmap (see §8 and the CV-1 re-key note).
- **`swapAnySender(order)`** — permissionless maker order: requires
  `sender.wallet == address(0)` (`SENDER_NOT_NULL` otherwise). The **caller**
  is the taker (receives `signer.token`, pays `sender.token`); the nonce
  burns under the **caller's** bitmap so one taker cannot grief another by
  burning nonces. The signature is verified against the order AS SIGNED —
  with the zero-address sender. No authorization link is needed at all.

## 6. Revert reasons (string-based, from source)

`INVALID_FEE_WALLET` · `UNAUTHORIZED` · `REENTRANCY` · `INVALID_SENDER` ·
`SENDER_NOT_NULL` · `EXPIRY_PASSED` · `INVALID_SIGNATURE` · `INVALID_SIGNER` ·
`INVALID_TOKEN` · `INVALID_AMOUNT` · `SELF_SWAP` · `INVALID_FEE` ·
`NONCE_ALREADY_USED`

**`UNAUTHORIZED` is overloaded (external round-3 triage; SPSEC F1 correction
2026-12-23).** Today it covers three different failures:

1. bad/malformed signature — including the hash-construction trap above;
2. wrong `msg.sender` — `swap()` called by neither the bound senderWallet
   nor a sender-authorized party;
3. missing authorization link — the SENDER never authorized the submitter
   (`swap()` reads `authorizedSender[sender.wallet][msg.sender]` — SPSEC
   F1: the read was previously keyed to `signer.wallet`, which never met
   `authorizeSender()`'s sender-keyed write and opened a
   self-authorization drain; see §7).

**Self-diagnose in that order** (§3 self-check → caller identity → the
`authorizedSender`/`authorizedSigner` mappings). A revert split into
`SIGNATURE_INVALID` / `SENDER_MISMATCH` / `SIGNER_NOT_AUTHORIZED` is filed
as a forward contract on the CV-1 re-key wave (do not redeploy testnet
chains standalone — the re-key moves CREATE2 addresses; agents may code
against the three names now).

## 7. Authorization model (open wallet-keyed delegation)

```
authorizedSender[sender][taker]     — the SENDER grants a taker the right to settle orders that bind the sender (pulling sender.token from the sender's standing approval)
authorizedSigner[signer][delegate]  — signer grants a delegate the right to SIGN orders on the signer's behalf
SetAuthorizations(wallet, account, authorized) — event
```

- SPSEC F1 (2026-12-18 private disclosure, Delynith Security; fixed before
  the first mainnet broadcast): `swap()` reads the SENDER-keyed grant
  `authorizedSender[sender.wallet][msg.sender]`, matching
  `authorizeSender(account, bool)`'s write `authorizedSender[msg.sender][
  account]` and upstream SwapERC20 v4's `senderAuthorized[sender][taker]`
  shape. The pre-fix read was keyed to `signer.wallet`: the grant and the
  check never met (dead delegation lane), and an attacker could
  self-authorize under the signer key (`authorizeSender(M, true)` sets
  `authorizedSender[M][M]`) then present a self-signed order with
  `signer.wallet = M` / `sender.wallet = victim` — passing the check and
  draining the victim's standing approval. Fix battery:
  `contracts/test/SwapERC20SenderAuthorization.t.sol`.
- `authorizeSender(account, authorized)` / `authorizeSigner(delegate, authorized)` — open to anyone; no allowlist, no gatekeeper.
- Use cases: relayers and agents as submitters (authorizeSender), session
  keys and custodians as co-signers (authorizeSigner), **non-relayer
  makers settling directly** — the API is an accelerator, not a gatekeeper
  (externally reproduced: two fresh wallets settled atomically without the
  API or relayer — exact deltas, fee to Treasury, `SELF_SWAP` and
  `NONCE_ALREADY_USED` guards live).
- Simplified testnet shape: boolean grants, no expiry variants.

## 8. Nonce model

- `nonceBitmap[taker][nonce >> 8]` bit `nonce & 0xff` — 256 nonces per
  bucket, **taker-keyed** (confirmed externally by the round-3 burn
  behavior; the CV-1 re-key to signerWallet, upstream-v4 style, remains the
  frozen mainnet gate — it moves the CREATE2 address and the verifyingContract).
- `nonceUsed(taker, nonce)` view; `cancel(nonce)`; `cancelUpTo(upTo)`
  (gas-bounded, `MAX_CANCEL_UPTO = 1_000_000`). Maker `cancel()` does not
  reach the bitmap burned by `swapAnySender()` callers (upstream divergence).
- **LIVE RECEIPT (X Layer, 2026-11-22):** replaying the byte-identical
  signature after a successful settle returns status 0 with
  `NONCE_ALREADY_USED` (52,216 gas) — the burn is receipt-confirmed per-chain,
  not only in source (docs/ops/rehearsal-evidence-intake-2026-11-22.md §1).

## 9. Explorer verification status (operator-gated — see docs/ops/forge-verify-runbook.md)

Verification is **hosting-gated / key-gated, not code-gated** (Task 34,
2026-11-12): commands are ready to run unchanged the moment the gating
input exists.

| Route | Chains | Gate |
| --- | --- | --- |
| Etherscan V2 API | arbitrum/base/ethereum sepolia | one `ETHERSCAN_API_KEY` |
| Blockscout | ink-sepolia, robinhood-testnet | verification DISABLED by the hosted instances (probe 2026-11-12) |
| OKX explorer | xlayer-testnet | OKX private API trio |
| **Sourcify (recommended addition)** | all seven — verifier-neutral, no explorer key; many explorers render Sourcify metadata | standard verified-metadata upload from the pinned artifacts |

Until then, the byte-identity proof (deployed `getCode` keccak equal to the
artifact on all seven chains) plus this document and
`docs/abi/SwapERC20.json` are the integrator's ground truth.

## 10. Integration checklist (the order that avoids every known trap)

1. Fetch the domain per chain from the live deployment registry
   (`GET /api/layer-info` → settlement addresses + chain ids).
2. Build the digest with the NESTED encodeType (§3) — verify against
   deployed `hashOrder`/`hashOrderCore`.
3. Dry-run the swap via `eth_call` and decode the revert reason (§6)
   before signing/broadcasting — a client-side `dryRun` helper is filed for
   the SDK (see docs/ops/kimi-round3-triage.md).
4. Check `nonceUsed(taker, nonce)` for sender-bound orders; for
   `swapAnySender`, remember the burn lands on the CALLER's bitmap.
5. Ensure token approvals cover `signerAmount + feeAmount` (signer side)
   and `senderAmount` (taker side).
