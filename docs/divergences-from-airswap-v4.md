# Divergences from upstream AirSwap SwapERC20 v4

> Created 2026-11-15 (Task 38). This file documents every DELIBERATE divergence
> between the Skia testnet `contracts/src/SwapERC20.sol` and upstream
> AirSwap `SwapERC20` v4, so an integrator porting from AirSwap docs is never
> surprised by silent behavior differences. Each row cites the contract line
> that proves it (CLAIM-1 discipline).
>
> Related: docs/ops/sdk-hardening-drift.md (drift ledger — FINDING-1), the
> P0 list in docs/ops/gameplan-v0.3.0-phase1-hardening.md, upstream reference
> https://github.com/airswap/airswap-protocols (SwapERC20 v4).

---

## FINDING-1 — The Affiliate struct is vestigial (pays NOTHING)

**Status:** CONFIRMED against live code 2026-11-15 · **Severity:** contract-level
divergence, silently fails merchant integrations · **Fix:** DEFERRED to Phase 3
(decision recorded in the gameplan) — restoration is a new artifact pin
(`skia.swaperc20.v4.v2` class), so it rides the same repin wave discipline as
the nonce re-key, never an urgent unilateral edit.

### What upstream v4 does

AirSwap SwapERC20 v4 `_settle()` performs FOUR value moves:

1. `signer.token`: signer → senderWallet (the taker receives)
2. `signer.token`: signer → feeWallet (protocol fee, on top)
3. `sender.token`: senderWallet → signer.wallet (the taker pays)
4. **`affiliate.token`: senderWallet → affiliateWallet** (the affiliate take,
   paid from the SENDER's wallet when `affiliate.amount > 0`)

The Affiliate struct is part of the signed Order and the EIP-712 typehash —
integrators can route a third-party payout (referrer, merchant, aggregator)
inside a single settlement.

### What the Skia fork does

`_settle()` (SwapERC20.sol:280–360) performs EXACTLY THREE value moves:

| # | Token | From | To | Cite |
|---|---|---|---|---|
| 1 | `signer.token` | `signer.wallet` | `takerWallet` | SwapERC20.sol:346–349 |
| 2 | `signer.token` | `signer.wallet` | `feeWallet` (only if fee > 0) | SwapERC20.sol:350–355 |
| 3 | `sender.token` | `takerWallet` | `signer.wallet` | SwapERC20.sol:356–359 |

The Affiliate struct is still fully present in the ORDER HASH and the event —
`hashAffiliate(order.affiliate)` feeds `hashOrderCore` (SwapERC20.sol:212) and
`affiliate.wallet` is emitted on `Swap` (SwapERC20.sol:339) — but **no transfer
ever touches it**. A nonzero `affiliate.amount` changes NOTHING in settlement:
the fourth move simply does not exist in this fork.

### Why it happened

Testnet simplification: the fork dropped the affiliate leg (plus OpenZeppelin,
the deployed-at domain snapshot, and expiry variants — see the contract
header, lines 40–43). The struct stayed because removing it would break
byte-compatibility with the EIP-712 typehash the relayer's
`src/lib/server/order-crypto.ts` signs (`ORDER_TYPEHASH` references
`Affiliate(...)`, SwapERC20.sol:108–120).

### Impact

1. **Merchant-direct settlement is blocked.** An integrator porting from
   upstream AirSwap docs that sets `affiliate = {merchant, token, amount}`
   gets: order verifies, Swap event CLAIMS an affiliate, and the merchant
   receives NOTHING — a silent failure. The Claude Invoices prototype hit the
   same wall one layer up (settlement delivers to the payer; orders carry no
   recipient field), which makes this the contract-level root of the
   "cannot pay a merchant" gap.
2. **Event says more than the chain does.** `Swap.affiliateWallet` is emitted
   with a nonzero wallet even though zero value moved — indexers reading the
   event would double-count an affiliate leg that never happened.
3. **Spec/docs imply upstream parity.** The Order typehash is byte-identical
   to upstream (deliberately), so typed-data tooling suggests full v4
   semantics. It is not.

### Options (recorded for the Phase 3 decision)

| Option | Change surface | Trust model | Verdict |
|---|---|---|---|
| Merchant as `signerWallet` | none (today's path) | merchant holds a key + signs orders | works now; wrong trust model for pure payout |
| Add `recipient` field to Order | new Skia fork (typehash change) | explicit, minimal | clean but non-upstream |
| **Restore affiliate + API-expose** (RECOMMENDED) | new Skia fork — one extra `transferFrom(sender→affiliate)` in `_settle` | upstream parity; payer-funded affiliate take | Phase 3 pick |
| Relayer post-settle forwarding | relayer ledger only | relayer must be trusted to forward | rejected — adds a trust assumption |

### Diff discipline note

Restoring the affiliate leg is ADDITIVE in the AirSwap sense (one conditional
transfer) but it MOVES FUNDS, so it must never ship as a silent in-place edit:
new artifact pin, new release notes, spec x-settlement note, and this file
updated to flip the row to "restored in <pin>".

---

## Other deliberate divergences (documented for completeness)

These are known, intended testnet simplifications — each is visible in the
contract header or inline comments:

| # | Divergence | Upstream v4 behavior | Skia fork behavior | Cite |
|---|---|---|---|---|
| D-1 | Domain separator | Deployed-at chainId snapshot (`chainId()` at construction) | Always `block.chainid` — always correct on the live chain | SwapERC20.sol:56–71 |
| D-2 | Dependency set | OpenZeppelin (ReentrancyGuard, ECDSA, Pausable…) | Self-contained, no OZ; reentrancy + EIP-2 s-bound inlined | SwapERC20.sol:40–43, 179–184, 427–433 |
| D-3 | Authorization model | Expiry variants (`authorizeSender` with expiry) | Boolean grants only | SwapERC20.sol:392–401 |
| D-4 | `cancelUpTo` | Unbounded loop | `MAX_CANCEL_UPTO = 1_000_000` gas bound | SwapERC20.sol:128, 374–385 |
| D-5 | Nonce ownership | Nonces burn under the SIGNER bitmap; maker cancels its own orders; one order fills ONCE | Nonces burn under the TAKER bitmap (`swapAnySender` keys on `msg.sender`) — **known P0-1**: same permissionless order fillable once PER DISTINCT taker; maker `cancel()` is ineffective. Fix = re-key to signer-keyed nonces in the repin wave (SwapERC20 redeploy, NOT this file's affiliate decision — tracked as P0-1) | SwapERC20.sol:271, 297, 326, 367–385 |
| D-6 | Fee cap | `MAX_PROTOCOL_FEE` governance-configurable | Fixed constant 1000 bps (10%) | SwapERC20.sol:127 |
| D-7 | Transfer safety | Some upstream versions ignore bool returns | Return values REQUIRED (`require(IERC20(...).transferFrom(...))`) — testnet token set is known-standard | SwapERC20.sol:344–345 |

> D-5 is not a "simplification" — it is the confirmed P0-1 hazard; it is listed
> here only so the divergence ledger is complete. Its fix is owned by the P0
> wave in the gameplan, not by this document.


---

## UPDATE 2026-12-28 — divergence sweep closed out in the F4 wave (2026-12-25 + 2026-12-28 upgrade)

The full-source sweep (war-room input 2026-12-25, triaged and executed
2026-12-28) confirmed the ledger above and closed its stale rows:

- **D-5 (nonce ownership)** — RESOLVED by v4 E1 (§1 Design A, maker-keyed
  nonces): fills burn `(signer.wallet, nonce)` globally; a permissionless
  order fills ONCE no matter who presents it; `cancel`/`cancelUpTo` act on
  the maker's own space. Battery: `contracts/test/SwapERC20NonceSemantics.t.sol`.
  The "TAKER-keyed" text in the D-5 row describes the PRE-E1 generation only.
- **D-7 (transfer safety)** — SUPERSEDED by F4: settlement transfers run
  through Solady `SafeTransferLib.trySafeTransferFrom` (vendored verbatim,
  blob-verified — `contracts/src/utils/PROVENANCE.md`). No-return
  (USDT-class) tokens settle; explicit-false, reverting, and codeless-address
  tokens fail closed with the leg strings the relayer maps. Battery:
  `contracts/test/SwapERC20TokenCompatibility.t.sol` (rows 1–6).
- **NEW: session-lane authority-grant refusal (E3 extension)** — the E3
  approval refusal extends to the settlement contract's authority-row
  selectors: `authorizeSender`/`authorizeSigner` bool + single-arg variants,
  the revoke pair, and upstream v4.3's `authorize(address)`/`revoke()` —
  unconditionally on the session lane, beating a deliberately permissive
  policy. The sponsorship policy is deliberately NOT narrowed (owner-signed
  ops are indistinguishable at the paymaster; see the wave record §3).
  Battery: `contracts/test/SkiaAccountSettlementAuthorityRefusal.t.sol` (D1–D5).
- **CLAIM CORRECTION** — the "AirSwap v4 domain-compatible" header claim was
  false and is corrected everywhere to "AirSwap-inspired original": the
  domain `{SwapERC20/4}`, the nested Order typehash, and the authorization
  model are Skia's own; compatibility is claimed ONLY against the Skia
  relayer (`src/lib/server/order-crypto.ts`). No audit inheritance, no
  interoperability with AirSwap deployments.

Strategic posture (operator, 2026-12-28): fork the audited core, adapt
minimally — SafeTransferLib is the first landing; the settlement-core fork of
AirSwap v4.3 is the next reviewed generation, with the Skia deltas
re-expressed as a small patch series on the upstream file.
