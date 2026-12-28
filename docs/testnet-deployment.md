# Skia Testnet Deployment

Item 3 of the pre-testnet plan: the settlement stack is deployed to a REAL EVM
and verified end-to-end on-chain. Two targets share one pipeline:

| Target             | chainId | RPC                                   | Deployer key                              |
| ------------------ | ------- | ------------------------------------- | ----------------------------------------- |
| `local-anvil`      | 31337   | `http://127.0.0.1:8545` (mini service)| public Anvil dev key #0 (= default relayer)|
| `arbitrum-sepolia` | 421614  | public Arbiscan RPC (env-overridable) | **funded key required** (see below)       |

## Components

- `contracts/src/SwapERC20.sol` — AirSwap-**inspired original** settlement
  contract (NOT domain-compatible with AirSwap deployments — the 2026-12-28
  divergence sweep corrected the earlier claim; compatibility is with
  `src/lib/server/order-crypto.ts` ONLY). EIP-712 domain `{name: "SwapERC20", version: "4", chainId,
  verifyingContract}`; Order = `{nonce, expiry, protocolFee, Signer, Sender,
  Affiliate}` with typehashes matching `src/lib/server/order-crypto.ts`
  byte-for-byte (NOTE: referenced struct types are listed **alphabetically** —
  Affiliate, Sender, Signer — because that is the canonical `encodeType` order
  viem/ethers sign with). Entrypoints: `swap()` (sender-bound) and
  `swapAnySender()` (zero-address sender = permissionless).
  SIGNING TRAP (external round 2, 2026-11-19 — measured, live-state repro):
  the typehash VALUE alone does not define the digest. `ORDER_TYPEHASH()`
  (0x2584b14e…) is defined over the NESTED encoding
  `abi.encode(ORDER_TYPEHASH, nonce, expiry, protocolFee, hashSigner(...),
  hashSender(...), hashAffiliate(...))`. A partner read the on-chain typehash
  and hashed 12 FLAT scalar fields under it (npm `OrderERC20`-style layout) —
  every order then reverted `UNAUTHORIZED`: ecrecover still succeeds but
  recovers a wrong non-zero address ≠ signer.wallet (SwapERC20.sol:320-323),
  and the error string reads like an authorization failure. Self-check before
  submitting: on-chain `hashOrder(order)` (selector 0x8c51e6d0) MUST equal
  your local digest — mismatch = wrong layout, do not ship. Error-string
  rename (`SIGNER_MISMATCH` at the signer-match require) is queued for the
  CV-1 redeploy bundle, not standalone (address churn for zero functional
  gain).
  NONCE BEHAVIOR — one story, contract-verified (de-duplicated 2026-11-15,
  round-4 pass R4-7; this doc previously carried two contradictory stories in
  one breath): the nonce bitmap is **TAKER-keyed**
  (`nonceBitmap[taker][……]`, SwapERC20.sol:138-139) and `swapAnySender()` burns
  under the **CALLER's** bitmap (line 271) — so ONE signed permissionless
  quote is fillable **once per distinct taker** (a relayer multi-fill hazard,
  not a global one-fill), and maker `cancel()` burns only the caller's own
  bitmap (lines 367-371) — **maker cancel does not work for either
  entrypoint**, unlike upstream AirSwap v4 (signer-keyed). x-verification:
  pending the two-wallet test receipt (SV-5 — confirmatory; the bytecode
  reading is confirmed). FIX ON THE BOARD (CV-1, mainnet gate): re-key nonces
  to signerWallet (upstream v4) BEFORE any integrator hardcodes the SwapERC20
  address — the re-key moves the CREATE2 address, the EIP-712
  verifyingContract, and re-binds SkiaDefaultPolicy.target + session-key
  allowlists. Fee-on-signer in bps charged ON TOP of signerAmount,
  `feeWallet` owner-set, `cancel`/`cancelUpTo`, signer/sender authorizations,
  reentrancy guard.
  UPDATE (2026-12-28, post-SP-08 E1): the TAKER-keyed story above describes the
  PRE-E1 generation only. The shipped contract keys the bitmap to the MAKER
  (§1 Design A): one fill burns one nonce GLOBALLY for that maker, a second
  presentation reverts whichever address settles it, and maker
  `cancel`/`cancelUpTo` act on the maker's own space. Battery:
  `contracts/test/SwapERC20NonceSemantics.t.sol`.
- `contracts/src/mocks/MockERC20.sol` — dependency-free ERC20 with public
  `faucet()` (1M tokens/call). Deployed as **MockUSDC (6 decimals)** and
  **MockDAI (18 decimals)** so the app token registry maps by symbol.
- `scripts/deploy-contracts.ts` (bun + viem) — compiles nothing, deploys
  artifacts, writes the registry.
- `scripts/verify-deployment.ts` — 14 on-chain assertions (see below).
- `deployments/<network>.json` — **address source of truth** for later items
  (chain adapter item 4, `x-testnet` block item 6, E2E item 7).

## Commands

```bash
bun run contracts:compile            # forge build (solc 0.8.28, optimizer 200, paris)
bun run contracts:deploy             # deploy to local anvil + write registry
bun run contracts:verify             # 14-check on-chain smoke verification

bun run contracts:deploy -- --network arbitrum-sepolia   # real testnet (needs funded key)
bun run contracts:verify -- --network arbitrum-sepolia   # re-runs same checks there
```

## Going to Arbitrum Sepolia (user, ~5 min)

The deployer key is already wired: `SKIA_DEPLOYER_PRIVATE_KEY` lives in
`.env.local` (gitignored, chmod 600) and Bun auto-loads it, so step 3 below is
done. Remaining: fund the key.

### Faucet reality (checked 2026-10)

Most big faucets gate on a **mainnet ETH balance** (abuse prevention):

| Faucet                    | Gate                                           | Drip        |
| ------------------------- | ---------------------------------------------- | ----------- |
| **Google Cloud Web3** ✅  | Google sign-in only, **no mainnet balance**    | ~0.05 ETH   |
| QuickNode                 | ≥ 0.001 ETH on Ethereum **mainnet** (verified) | ~0.1 ETH    |
| Alchemy                   | ≥ 0.001 ETH on Ethereum **mainnet**            | 0.1 ETH/24h |
| Chainlink                 | ≥ 1 LINK on mainnet (native-token requests)    | —           |
| GetBlock                  | account + crypto deposit                       | —           |

**Recommended**: <https://cloud.google.com/application/web3/faucet> → pick
**Arbitrum Sepolia** in the network selector → paste the deployer address.
Sign in with a Google account; no mainnet balance needed.

**Fallback** (if Google is rate-limited): send ~0.002 ETH (~$5) mainnet to the
deployer address once — that unlocks QuickNode/Alchemy permanently.

### Amount guidance

`0.05 ETH` covers: 3 contract deploys + relayer self-faucet calls + several
0.01 ETH taker gas grants (`SKIA_USER_GAS_GRANT_ETH`). If the faucet offers
more, take it — the relayer doubles as maker inventory on testnet.

### One key, two roles

The funded key serves as **both** deployer and relayer:

1. `bun run contracts:deploy -- --network arbitrum-sepolia` (uses `SKIA_DEPLOYER_PRIVATE_KEY`)
2. `bun run contracts:verify -- --network arbitrum-sepolia`
3. Flip the app onto it: uncomment `RELAYER_PRIVATE_KEY` and
   `SKIA_EVM_NETWORK=arbitrum-sepolia` in `.env.local`, restart `bun run dev`.
   (They stay commented until now so the local-anvil relayer identity is not
   hijacked while developing locally.)
4. `bun run spec:sync-testnet -- --network arbitrum-sepolia` — regenerates the
   `info.x-testnet` block with the Sepolia addresses + Arbiscan explorer.

After step 3, every settlement txHash is viewable at
`https://sepolia.arbiscan.io/tx/<hash>` and the UI links it automatically.

The public Anvil dev key is **refused** on public networks by both scripts.

## What the verification proves (14/14 on local-anvil)

1. chainId matches the registry
2. on-chain `domainSeparator()` == independent viem-computed EIP-712 domain
3. on-chain `ORDER_TYPEHASH` == the app's typehash
4. token metadata (USDC/6, DAI/18)
5. on-chain `hashOrder(order)` == independent typed-data digest
6. **real swap settles**: viem-signed order -> `swap()` mined, real txHash
7. exact balance deltas incl. protocol fee to a dedicated `feeWallet`
   (signer −10.007 DAI, feeWallet +0.007 DAI, taker +10 DAI −5 USDC)
8. nonce burned (`nonceUsed == true`); replay reverts `NONCE_ALREADY_USED`
9. `swapAnySender()` settles zero-address-sender (permissionless) orders
10. `swapAnySender` on a sender-bound order reverts `SENDER_NOT_NULL`
11. tampered signature reverts
12. expired order reverts `EXPIRY_PASSED`

## Local node

`mini-services/local-evm` runs anvil on port 8545 (chainId 31337, default dev
mnemonic → account #0 is the Skia default relayer, pre-funded with 10k ETH).
Server-side only; not exposed through the gateway.

## Operator funding status (2026-11-09, live probe)

SCOPE (executive calls, Nov 2 + Nov 9 2026): the production core four are
**arbitrum, robinhood (arbitrum-nitro), base, ethereum** — BSC/BNB stays in
Bucket 2 ("a scratch for now"). NOV 9 UPDATE: **Polygon Amoy was PROMOTED to
the testnet deployment scope** (was Bucket 2) — the testnet matrix is now
FIVE chains; production sequencing unchanged (Base first). Mainnet launch
uses FRESH addresses via a documented key ceremony; testnet keys never carry
value.

Canonical DEPLOYER `0x08d864ee93c9C98f00d935f80401e738dc39758A` is pinned in
every registry; the operator funds exactly that address. Refresh any time:

```bash
bun run ops:funding-probe                 # all networks → deployments/funding-status.json
bun run ops:funding-probe -- --network ethereum-sepolia
```

| network | status | notes |
| --- | --- | --- |
| ethereum-sepolia | **FUNDED** | deployer holds **0.10200026 ETH** (0.05 Nov 1 + 0.05 Google Cloud faucet Nov 9 tx `0xfc384a…7dfbb` + 0.002 Nov 9–10) — deploy-ready the moment `SKIA_DEPLOYER_KEY` is in `.env`. NB: the Google faucet's **PYUSD leg REVERTED on-chain** (UI said "complete"; receipt says reverted, balanceOf = 0) — measured, not trusted |
| base-sepolia | **FUNDED** | **0.002 ETH landed at the deployer** (CDP-faucet move executed by the operator, verified live by probe Nov 10) — enough gas for a Base Sepolia deployment at Base's sub-gwei fees; deploy-ready with `SKIA_DEPLOYER_KEY` |
| bnb-testnet | BUCKET 2 | executive call Nov 2 + Nov 9: "bnb is a scratch for now" — no testnet BNB needed; the `bnb-testnet` network key stays config-only, zero new code |
| polygon-amoy | PENDING (scaffolded) | promoted to the testnet scope Nov 9; registry scaffolded same-hour — CREATE2 math verified, **identical addresses** to every chain (SwapERC20 `0xfc17…A42B`), live chainId 80002 probed. Gas: faucet.polygon.technology (Amoy POL) → `0x08d8…758A`, then deploy |
| robinhood-testnet | **FUNDED (verified)** | **RPC found + probed Nov 10**: `https://rpc.testnet.chain.robinhood.com` (official docs.robinhood.com/chain/add-network-to-wallet; explorer `explorer.testnet.chain.robinhood.com`). chainId pins 46630, **deployer holds 0.02 ETH** (two 0.01 faucet drops, tx `0xa8f8…ec386` Nov 9: +5 each TSLA/AMZN/PLTR/NFLX/AMD stock tokens — token contracts captured: `0xc9f9…bd4e`, `0x5884…9e02`, `0x1fbe…98d0`, `0x3b82…8c93`, `0x7117…678d`). Universal proxy pin OK — deploy-ready with `SKIA_DEPLOYER_KEY`. Confirmed Arbitrum Orbit settling to ETH Sepolia |
| monad-testnet | **FUNDED + LIVE (w0 lane)** | deployed 2026-11-19 from w0 `0x6B50d0B663d88Af60a977b03Ef00f02c43D2bE35` (≠ canonical deployer — key-independence proven); 0.35 MON funded, deployment burned ≈0.94 MON; **PVG lesson: 1M PVG cost 0.163 MON, charged in full, never refunded — size per-chain or route through the paymaster**; **AA21 lesson: fund accounts against MAX prefund `maxFee × (PVG+VGL+CGL)`, not expected burn**; the Nov-9 "20 USDC, no native gas" receipt is superseded |
| hyperevm-testnet | **PENDING — operator faucet claim** | chain 998 pre-furnished (EntryPoint v0.7 + all three CREATE2 proxies), 0.1 gwei; deployment pre-verified in simulation (7,075,525 gas ≈ 0.0007 HYPE, fits 3M block); w0 `0x6B50…bE35` holds 0 HYPE and the faucet is **web-only** (API 404s) — claim 0.05 HYPE via the Hyperliquid testnet app (0.005 covers deploy ×7; 0.05 covers deploy + full battery); fire sequence on standby |
| bucket-2 receipts | recorded, no action | "cirBTC" chain (Circle-ecosystem, gas paid in USDC via FiatTokenProxy, tx `0x55d6…52f4`, 0.0001 cirBTC) — identity unconfirmed, Bucket 2, docs-only. (Monad receipt retired 2026-11-19: Monad is LIVE — see its row above) |
| arbitrum-sepolia | PARTIAL (control) | live deployment; relayer/sponsor lanes thin (documented consumables) |

Deploy gate per chain: `SKIA_DEPLOYER_KEY` in `.env` (testnet key — zero value
by policy, may be handed to the ops sandbox; MAINNET keys are generated fresh
in an unshared key ceremony per the mainnetAddressPolicy) →
`bun run conformance --network <key>` runs Phase A read-only and Phase B only
when the deployer holds ≥ 0.005 native.

## CANONICAL SET — full cutover to the five-role topology (2026-11-10, Task 30)

The operator chose FULL CUTOVER (qwen concurred): a fresh redeploy under the
NEW five-role topology — deployer `0xc8B9…dA1F` (owns SkiaFactory), treasury
`0x8463…558c` (constructor-wired feeWallet), relayer `0x7F1a…4437`, sponsor
`0xA334…d650`, paymaster signer `0xE865…6737`. The OLD canonical set
(deployer `0x08d8…758A` / treasury `0xD7F4…5Ee9`) is **superseded**: every
registry records the prior addresses in `history[]`, and the old deployer is
provably cut off — `factory.adminCall` from `0x08d8` REVERTS `UNAUTHORIZED`
on the new universe (live eth_call proof).

| contract | NEW universal address (identical on ALL NINE live chains) |
| --- | --- |
| SkiaFactory | `0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42` (owner `0xc8B9…dA1F`) |
| SwapERC20 | `0xe5Ee89fA4b3Ea79937a69609EC93Cd3b83E24bAc` (feeWallet `0x8463…558c`) |
| MockUSDC | `0x23251ccD011337F659898FEc5357B4A0311e083B` |
| MockDAI | `0x5D5Fe290FA1Bd10a71aCbD103232F1755b3f851a` |
| SkiaAccountFactory | `0xfD4e462e972433135730584e69Dc4b933D4b4886` |
| SkiaPaymasterPolicy | `0x42F0b663501E15809FB9bd224b62497890Ae346C` |
| SkiaPaymaster | `0xB38baA9212053B2a456aBCCde9f88a1cf10F1B48` (verifyingSigner `0xE865…6737`) |

Chains live under the NEW set (deploy gas was swept role-to-role; the legacy
deployer's final act on Ink was funding its successor):

| chain | chainId | status |
| --- | --- | --- |
| ethereum-sepolia | 11155111 | **LIVE** (cutover redeploy; five-role test canonical) |
| base-sepolia | 84532 | **LIVE** (cutover redeploy) |
| arbitrum-sepolia | 421614 | **LIVE** (cutover redeploy) |
| robinhood-testnet | 46630 | **LIVE** (cutover redeploy) |
| mantle-sepolia | 5003 | **LIVE** (NEW port — operator pre-funded 10 MNT at `0xc8B9`) |
| ink-sepolia | 763373 | **LIVE** (NEW port — Kraken L2; RPC `rpc-gel-sepolia.inkonchain.com`, explorer `explorer-sepolia.inkonchain.com`) |
| xlayer-testnet | 1952 | **LIVE** (NEW port — OKX L2; NOTE chainId is 1952 `0x7a0`, the legacy 195 pin is dead; RPC `testrpc.xlayer.tech/terigon`) |
| monad-testnet | 10143 | **LIVE** (NEW port, 2026-11-19 — deployment REPRODUCED from the recovered salts/initcodes via Arachnid proxy + `SkiaFactory.deploy(bytes32,bytes)` selector `0xcdcb760a`, executed by w0 `0x6B50…bE35` — a non-original wallet, proving key-independence; all seven contracts byte-identical at the program addresses; ≈9.2M gas ≈ 0.94 MON; full rehearsal battery green; runs its own gas schedule — 27,300 transfers, ~+48% storage) |
| unichain-sepolia | 1301 | **LIVE** (NEW port, 2026-12-03 — Poros MVP1: canonical set byte-verified on chain 1301 against the arbitrum-sepolia reference via eth_getCode parity probe — all nine addresses IDENTICAL, SwapERC20 runtime exactly 7,019 bytes; registry `deployments/unichain-sepolia.json` records runtime keccak pins; creation tx hashes desk-side/null per the superseded-pin convention) |

Proof per chain: `bun scripts/verify-crosschain.ts --network <chain>` → **15/15
PASS × 7** (raw-tx proxy math, CREATE2 recomputation vs live code, chainId
independence, EIP-712 domain separation). Monad parity: CREATE2 recompute +
byte-identical runtime code on all seven contracts + full rehearsal battery
(4337 UserOp included) — full record in
`docs/ops/monad-deployment-and-hyperevm-staging-2026-11-19.md`. Unichain
parity: eth_getCode runtime comparison of all nine canonical addresses on
chain 1301 against the arbitrum-sepolia reference — byte-identical, pins in
`deployments/unichain-sepolia.json` (`parityProbe` block) and the wire record
in `docs/ops/poros-fallback-change-list.md`.

**STAGED (9th, awaiting funding): HyperEVM (chain 998)** — pre-furnished with
canonical EntryPoint v0.7 + all three CREATE2 proxies; 0.1 gwei; deployment
pre-verified in simulation (factory predicted at the canonical address;
7,075,525 gas total, fits the 3M block limit — SkiaAccountFactory is the
tightest at 70% of block; ≈0.0007 HYPE). Blocker: operator-only web faucet —
claim 0.05 HYPE for w0 `0x6B50d0B663d88Af60a977b03Ef00f02c43D2bE35`; fire
sequence (factory → children → parity → smoke → battery) runs on the word.
Recovered salts + initcodes persisted as `skia-deployment-payloads.json`
(desk copy; repo destination `deployments/skia-deployment-payloads.json`).

Five-role live test (`tool-results/test-five-role-topology.mjs`, ETH Sepolia):
deployer ownership + adminCall lane ✅ / old-deployer cutoff revert ✅ / relayer
agentic `swap()` + permissionless `swapAnySender()` (600/600 deltas exact) ✅ /
treasury feeWallet constructor-wired + 0.42 USDC fee landed ✅ / sponsor public
deposit into the NEW paymaster ✅ / pm-signer ticket getHash integrity +
wrong-rejects/right-accepts ✅.

Legacy leftovers (documented, harmless): old-universe paymaster `0xBaE57B…2023`
still holds a **0.01 ETH EntryPoint deposit** — recoverable only via the OLD
factory (`0xb915…a388`, owner `0x08d8`, key held) with
`factory.adminCall(pm, withdrawTo(...))`; old mock tokens/orders remain valid
permissionlessly but non-canonical. The deploy script now has an OWNERSHIP
GUARD on paymaster reuse (only reuses a paymaster owned by the current factory)
and an L2-aware `hasCode` retry (OP-Stack nodes return stale-empty `eth_getCode`
right after inclusion — Ink/X Layer hit this on every contract).

## Standing rehearsal fixtures (2026-11-22 — NOT canonical pins)

Two rehearsal grounds stood up alongside the canonical set; they are
deliberately excluded from `deployments/*.json` (the canonical pin set stays
pure under the codehash discipline) and are receipted in
`docs/ops/rehearsal-evidence-intake-2026-11-22.md`:

- **X Layer testnet mock venues** — MockLendingPool
  `0xE4A5D653469538DC0DEAF320CfF5D6b26580d30a` (Aave v3 surface incl.
  `liquidationCall`; reserves USD₮0/USDC_TEST/USDG @ 80/85/105 — the F4 asset
  set) + MockXOKB `0x27EF42A1621E76491AFb2e71B67856c9B0125A99` (xETH-style
  exchange-rate staking). Batteries receipted; owner-set prices make the
  CV-1/SV-5 liquidation rehearsal schedulable. F1 adapters build against
  these; mainnet activation stays a flag flip on attested rows.
- **Ethereum Sepolia — real Aave v3.6 open position** — 0.5 WETH supplied,
  0.25 withdrawn, ~0.25 WETH (~$1,000 at oracle) left standing as a live
  health-factor fixture for CV-1/SV-5 monitoring. Full loop receipted (7 txs);
  adapter facts: Glamsterdam gas (supply ≈384k / borrow ≈495k) and the
  v3.6 `getUserAccountData` silent-zero trap.

## Known follow-ups (other items, not this one)

- Item 4 (chain adapter): load `deployments/<network>.json` into the app,
  replace `SWAP_ERC20_PLACEHOLDER` in `order-crypto.ts` with the real address,
  move balances to on-chain reads (multicall), submit reveals on-chain.
- Item 6: add the `x-testnet` block to the OpenAPI contract.
- Item 7: full E2E with a block-explorer-verified txHash on Arbitrum Sepolia.
