# Skia — Economics Audit: The Wei Path of the Spread

**Task 17 · Step 1 of the Grok sequence (Money Path first)**
**Network:** Arbitrum Sepolia (chainId 421614) · **Registry:** `deployments/arbitrum-sepolia.json`
**Question answered here:** *"Where exactly does the 'missing' DAI go when a taker sells 100 USDC for ~99.87 DAI?"*

---

## 1. The fee model (from contract source, not folklore)

`contracts/src/SwapERC20.sol` (vendored AirSwap v4-domain-compatible):

- `protocolFee` is carried **inside the signed Order** (basis points) — a caller cannot tamper with it; the contract only checks `protocolFee ≤ MAX_PROTOCOL_FEE (1000 = 10%)`.
- Fee is charged to the **SIGNER in the signer token, ON TOP of signerAmount**:
  `feeAmount = signerAmount × protocolFee / 10_000`
- Transfers per settlement (in this order): `signer → taker (signerAmount)`, `signer → feeWallet (feeAmount)`, `taker → signer (senderAmount)`.

Quote-side (`src/lib/server/quote-math.ts`): the taker's output already embeds a **dynamic 4–8 bps spread** (`feeBps = round(4 + rand×4)`) plus a ±0.04% rate jitter; the signed order carries a fixed **`protocolFee = 7` bps**. So per trade:

```
taker cost vs 1:1  =  protocolFee (7 bps of signerAmount → feeWallet)
                    +  spread        (4–8 bps ± jitter, retained in relayer inventory)
```

The relayer's per-trade P&L: `+senderAmount (USDC) − signerAmount (DAI) − feeAmount (DAI)`.

## 2. The single-key era: fees paid to ourselves (the audit's inciting finding)

Release-proof settlement, pre-separation — tx
[`0x72be152c65f8c525aa0b9c4981c21a95f759b43025c81a9ffe5b4f60ee14726a`](https://sepolia.arbiscan.io/tx/0x72be152c65f8c525aa0b9c4981c21a95f759b43025c81a9ffe5b4f60ee14726a)
(block 324,506,849, taker `0xfEe8…cc6`):

| Flow | Token | Wei | parties |
|---|---|---:|---|
| senderAmount | USDC | `100000000` (100.000000) | taker → `0x08d8…758A` (deployer=relayer) |
| signerAmount | DAI | `99860936910824000000` (99.860936910824) | `0x08d8…758A` → taker |
| **feeAmount** | DAI | `69902655837576800` (0.0699026558375768) | **`0x08d8…758A` → `0x08d8…758A` — a SELF-TRANSFER** |

- Fee check: `99860936910824000000 × 7 / 10000 = 69902655837576800` — **MATCH**.
- `SwapERC20.feeWallet` was set to the deployer at construction, and deployer = relayer. The protocol fee was a circular self-transfer — economically invisible at the topology level.
- **Relayer spread (wei-exact, USDC 6dp normalized to DAI 18dp at the 1:1 reference):**
  `100000000000000000000 − 99860936910824000000 − 69902655837576800 = 69160433338423200` = **0.0691604333384232 DAI-eq** (6.916 bps).
- **Total taker cost vs 1:1 = 0.139063089176 DAI** — the "missing 0.139 DAI," fully decomposed: 7 bps fee + 6.916 bps spread.

## 3. The four-role separation (Task 17)

| Role | Key (env) | Address | Jobs |
|---|---|---|---|
| DEPLOYER | `SKIA_DEPLOYER_KEY` | `0x08d864ee93c9C98f00d935f80401e738dc39758A` | Contract owner, funder of last resort |
| RELAYER | `SKIA_RELAYER_KEY` | `0x655300E1d7B8464cc93bE2dF92eba4A9A8503E89` | Signs EIP-712 maker orders; holds/moves maker inventory (token lane) |
| TREASURY | `SKIA_TREASURY_KEY` | `0xD7F4D6BaE29be2a234e2401AA5c66150a6fb5Ee9` | Receives the protocol fee (receive-only); sweep destination |
| SPONSOR | `SKIA_SPONSOR_KEY` | `0x7D0D492D1eECcb96A7489Da8772B654a8C30D2A8` | Pays user gas grants; future ERC-4337 paymaster funder |

On-chain admin op (owner-only setter — **no redeploy, release addresses unchanged**):

- `SwapERC20.setFeeWallet(TREASURY)` — tx
  [`0x2ef336b7a9fc70f40a65fe3074d3318fd08856c8cec67f3326e05c2fa1bf160d`](https://sepolia.arbiscan.io/tx/0x2ef336b7a9fc70f40a65fe3074d3318fd08856c8cec67f3326e05c2fa1bf160d)
  (block 324,771,557); `feeWallet` read back = `0xD7F4…5Ee9` VERIFIED.

Funding (deployer → lanes, receipt-verified): RELAYER 0.002 ETH
([`0xf91f65e8…12f57584c`](https://sepolia.arbiscan.io/tx/0xf91f65e80ee4ba23c05d0e386af237e1810c737676b495c52dc7b5212f57584c)),
SPONSOR 0.02 ETH
([`0x50440cef…ed7be648`](https://sepolia.arbiscan.io/tx/0x50440cef1387ccc7a09da87c34989d53b477390cb1f346a26db2a644ed7be648)).
TREASURY is deliberately unfunded — receive-only. Runbooks: `bun run wallets:fund`, `bun run wallets:sweep`.

## 4. The four-role era: every wei lands where it should

Fresh browser E2E — 100 USDC → DAI on the Sovereign layer, new custodial taker `0xB718…0627` — settlement tx
[`0x4f93fefc26373c7cd51d17026f199a61333a5f17e255a284501cea5cf5794720`](https://sepolia.arbiscan.io/tx/0x4f93fefc26373c7cd51d17026f199a61333a5f17e255a284501cea5cf5794720)
(block 324,771,999, status success, gas 125,961, `swapAnySender` from the taker key):

| Flow | Token | Wei | Parties |
|---|---|---:|---|
| senderAmount | USDC | `100000000` (100.000000) | taker → **RELAYER** |
| signerAmount | DAI | `99870947511148000000` (99.870947511148) | **RELAYER** → taker |
| **feeAmount** | DAI | `69909663257803600` (0.0699096632578036) | **RELAYER → TREASURY** — cross-wallet, automatic, per-trade |

- Fee check: `99870947511148000000 × 7 / 10000 = 69909663257803600` — **MATCH (7 bps)**.
- **Self-transfer: GONE.** The fee is now visible treasury revenue.
- Spread this trade: `100000000000000000000 − 99870947511148000000 − 69909663257803600 = 59142825594196400` = **0.0591428255941964 DAI-eq** (5.914 bps — inside the designed 4–8 bps+jitter envelope).
- Total taker cost vs 1:1 = `129052488852000000` = **0.129052488852** = fee + spread, exact to the wei.

**Sweep of the spread (payout lane, operator-invoked):**
[`0x7c6327a1ade3aafc0d355e28c5b58cd52fd341df59a4a50b9506c4c75232f835`](https://sepolia.arbiscan.io/tx/0x7c6327a1ade3aafc0d355e28c5b58cd52fd341df59a4a50b9506c4c75232f835)
moves exactly `59142825594196400` DAI-wei from RELAYER to TREASURY.

## 5. Treasury reconciliation (the machine prints, and now we can prove it)

| Wallet | Before | After | Explanation |
|---|---:|---:|---|
| **TREASURY DAI** | `0` | **`129052488852000000`** (0.129052488852) | fee `69909663257803600` + swept spread `59142825594196400` — **exactly the taker's total cost vs 1:1** |
| TREASURY ETH | 0 | 0 | receive-only in tokens (native gas goes out via SPONSOR) |
| SPONSOR ETH | 0.02 | 0.00999958 | −0.01 gas grant to taker − dust gas |
| taker ETH | 0 | 0.00999655… | SPONSOR grant 0.01 − taker gas (approve + swap, 125,961 + approval) |
| RELAYER DAI | 0 | 999,150.000000000000000 | 1,000,000 faucet − 750 bootstrap grant − 99.870947511148 settlement − 0.0699096632578036 fee − 0.0591428255941964 sweep — **exact round number**: what left inventory beyond the round-number float is now 100% in treasury |
| RELAYER USDC | 0 | 999,100 | 1,000,000 faucet − 1,000 bootstrap grant + 100 trade inflow |
| taker tokens | — | 900 USDC / 849.870947511148 DAI | 1,000−100 and 750+99.870947511148 |

## 6. Findings & operational notes

1. **Revenue decomposition is now enforced by topology, not by accounting.** The fee lane is contractual (`feeWallet`), the spread lane is inventory + `wallets:sweep`. Treasury can reconstruct its own P&L from Arbiscan alone.
2. **The gas grant lane is isolated.** A sponsored wallet can never drain trading float, and relayer insolvency can never strand user wallets without gas (`provisioning.ts` routes `fundUserGas` through `sponsorWalletClient()`; falls back to the relayer identity only in keyless local-anvil dev).
3. **Grant runway:** default grant is 0.01 ETH/wallet (`SKIA_USER_GAS_GRANT_ETH` to tune); SPONSOR held 0.02 → ~2 grants. Refill with `bun run wallets:fund` (idempotent min-balance top-ups from DEPLOYER).
4. **Arbitrum quirk (documented, not a bug):** the Swap **event's** `blockNumber` field reads ≈ the L1 Sepolia height (12,036,218 here; 11,879,671 on the old tx) — NOT the L2 height. The **receipt's** `blockNumber` (324,771,999 / 324,506,849) is authoritative and is what the API returns. We never rely on the event field.
5. **Spread varies by design** (4–8 bps + ±0.04% jitter): 6.916 bps (old trade) vs 5.914 bps (new trade). The 7 bps protocol fee is constant per signed order.
6. **USDC-side precision:** the spread measured in DAI-eq (18dp) may not be representable in USDC 6dp; sweeps are therefore exact in DAI and would round in USDC. Sweep DAI for wei-exact reconciliation.
7. **Commit-reveal untouched:** the refactor touched key resolution, clients, provisioning, deploy plumbing, and docs. The cryptographic core (`computeCommitmentHash`, EIP-712 order signing/verification, nonce/expiry checks) is byte-identical.

## 7. Verdict

Before: a single key wore four hats, the fee was a self-transfer, and the "missing 0.139" was unexplained friction. After: **DEPLOYER funds, RELAYER trades, TREASURY earns, SPONSOR onboards** — and one trade's complete wei path is receipt-proven on a public explorer, from taker input to treasury balance, with zero unexplained dust.

---

## 8. Task 22 — the negative-spread quoting envelope (hardening)

**The first revenue-critical fix.** Money-path Task 20 recorded the inciting incident: the first fill offered to a fresh 0-ETH account had a NEGATIVE spread component — the machine subsidized the taker. This section documents why that was structurally possible and how it is now impossible.

### 8.1 What was wrong (two defects, one root)

1. **Independent draws (the subsidy).** The pre-hardening engine drew the dynamic fee (`4–8 bps`) and the market jitter (`±4 bps`) INDEPENDENTLY, then charged the fixed 7 bps protocol fee on top. Worst case (fee 4, jitter +4) the taker received more value than the desk gave up, and after the protocol fee the desk's net spread was **−2.0 bps at the band floor**. The observed −0.6 (money-path log) was a mid-band draw. Scale correction: the money-path e2e divided by `1e18` instead of the `1e20` notional — its "bps" were 100× overstated; the true subsidy that day was −0.006 bps (≈0.000006 DAI on 100). The direction of the finding stands; the magnitude is hereby corrected.
2. **Numéraire disagreement (the phantom edge).** `TOKEN_REFERENCE_RATE` is USD-per-unit everywhere (`usdValue`, wallet-service, reveal notional), so the fair rate is `refIn/refOut` — but the quote engine used `refOut/refIn`. Every pair was quoted off fair, hiding a ~+10 bps phantom edge on USDC→DAI in ref terms while the on-chain 1:1 measure simultaneously showed subsidies: the desk's quoted shape and its P&L measure disagreed about what a dollar is. An envelope asserted against one measure while the engine priced in another refuses everything (the fail-closed check did exactly that on first contact — 20,000/20,000 refusals — which is how the second defect was found).

### 8.2 Desk model v2 — one numéraire, at par

The supported set is **all stables**. The desk now quotes **AT PAR** (1 unit of any supported stable = $1); `TOKEN_REFERENCE_RATE` stays display-only (tier volume, portfolio, reveal notional). The envelope is measured in exactly the units the chain and treasury reconcile: `taker cost vs 1:1 = protocol fee + spread`. A per-pair ref mark can layer on top of the envelope later, outside it. One numéraire → zero phantom edges → sweeps always positive.

### 8.3 The envelope equation

The desk draws a target net spread `s ∈ [SPREAD_TARGET_MIN, SPREAD_TARGET_MAX]` and DERIVES the dynamic fee that realizes it against the realized jitter `j`:

```
(1 + j)·(1 − f/1e4)·(1 + pf/1e4) = 1 − s/1e4
⇒  f = 1e4·(1 − (1 − s/1e4) / ((1 + j)·(1 + pf/1e4)))
```

By construction the realized net spread equals `s` exactly — a subsidizing quote is **not expressible**. `buildQuoteFields` then re-verifies the envelope from the FINAL base-unit integers (`realizedNetSpreadBps`) and throws **`QUOTE_BELOW_SPREAD_FLOOR`** (500, fail-closed) if any future edit, per-chain override, or rounding path breaks the invariant.

- **Config:** `SKIA_MIN_SPREAD_BPS` (default 4, clamp 0–1000) — the revenue floor; clamps the draw AND the assertion. The floor can only tighten the band, never widen it.
- **New fee band:** [6.995, 18.982] bps (derived, jitter-aware) — replaces the flat [4, 8] that was unrelated to the spread.
- **Taker cost:** 7 bps fee + 4–8 bps spread = **11–15 bps vs 1:1** — §1's stated model, now literally true.

### 8.4 Evidence

- **Grid + Monte-Carlo probe** (`tool-results/envelope-probe.ts`, runbook): full (jitter × target) grid identity to float-eps; 20,000 quotes through the real construction path — min realized **4.0003 bps**, below-floor **0**, refused **0**; money-path 1:1 measure **[4, 7] bps** (pre-fix band [−2.0, +10.0]).
- **Live API** (dev server, arbitrum-sepolia registry, non-backed chain for the unfunded-maker case): six consecutive quotes — net spread 4–7 bps, taker cost 11–14 bps, signed EIP-712 orders attached, every quote inside the envelope.
- **Backed-chain quotes remain funding-gated by design:** `ensureRelayerInventory` self-faucets mock inventory on-chain and needs gas — an unfunded maker is refused (RELAYER_INVENTORY path). Same gate as conformance Phase B; unlocks with the funded operational wallets.
