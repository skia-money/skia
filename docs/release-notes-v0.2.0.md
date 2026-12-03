# Skia — Release Notes

## v0.2.0 "Pentad" — Five-Role Topology Cutover, Seven-Chain Canonical Set

- **Release date:** 2026-11-10 (UTC) · canonical set deployed per registry `deployedAt 2026-11-10T10:33:16 → 10:46:59Z` (per chain)
- **Contract:** Skia Agentic Swap Relay (spec [`docs/mvp-spec-v0.1.0.yaml`](mvp-spec-v0.1.0.yaml), OpenAPI 3.1.0 — unchanged; agent-facing API contract is identical to v0.1.0)
- **Settlement networks (7):** Ethereum Sepolia · Base Sepolia · Arbitrum Sepolia · Robinhood Testnet · Mantle Sepolia · Ink Sepolia · X Layer Testnet
- **Status:** ✅ Canonical set live on 7 chains, byte-identical addresses everywhere · five-role topology exercised live · old deployer provably cut off
- **North star:** Sovereignty — every order is self-settleable by its taker; the relay is convenience, not custody of truth. *Now with an owner topology designed to survive the loss of any single key.*

---

### TL;DR

Skia cuts over from the v0.1.0 single-key architecture to a **five-role key topology** — deployer / relayer / treasury / sponsor / paymaster-signer, five independently held keys with non-overlapping powers — and redeploys the **entire deterministic contract set** so it lives at **byte-identical addresses on seven chains** (up from four). The old deployer is not deprecated-but-trusted; it is **provably powerless** over the new set (its admin calls revert `UNAUTHORIZED` on-chain). The ERC-4337 stack (accounts + sponsored settlement) is now part of the canonical deployment on every chain, bound to the canonical eth-infinitism EntryPoint v0.7 singleton. Registry `history[]` preserves every superseded address per chain, so the cutover is auditable, not a rewrite.

---

### Highlights

1. **Five-role topology, one power per key.**
   | Role | Address | Power |
   |---|---|---|
   | Deployer | `0xc8B9AC8A7b34B6c0adEC5C401cf9588D82a2dA1F` | Owns SkiaFactory; the only key that can `adminCall` (policy rebind, stake, fee-wallet changes) |
   | Relayer | `0x7F1ae3b7129aDd1E7F18d86084ea3d10aD6a4437` | Maker inventory + settlement execution (agentic lane) |
   | Treasury | `0x8463c76931F5B80376fF2cf2e0424a88C6b8558c` | `feeWallet` — constructor-wired from block one, immutable until an admin call |
   | Sponsor | `0xA334482F112974A72c06a8516C0Ff3B4889Dd650` | Paymaster deposit funder (gas float) |
   | PaymasterSigner | `0xE865bBb894FbF81DA4c35Be054E41B09D01f6737` | Off-chain sponsorship tickets (`getHash` EIP-191 lane); **never needs gas** |

2. **The cutoff is proven, not asserted.** `adminCall` from the OLD deployer `0x08d8…758A` against the new factory **reverts `UNAUTHORIZED` on-chain**. The old universe still settles permissionlessly (swap/swapAnySender, createAccount, depositTo survive forever) but is admin-frozen. Old addresses are superseded in every registry's `history[]` and are out of scope for all operational work going forward.

3. **Seven chains, one address set.** Universal proxy (`0x4e59…56C`, arachnid deterministic-deployment proxy) → `SkiaFactory` (CREATE2, salt `keccak("skia.factory.v1")`) → children (fixed salts). No chainId anywhere in the CREATE2 inputs. The full canonical set is **byte-identical on all seven chains** — an integrator wires the addresses once.

4. **ERC-4337 canonicalized.** `SkiaAccountFactory` + `SkiaPaymaster` (eth-infinitism v0.7.0 forks with delimited additive sections — see [`contracts/src/account/PROVENANCE.md`](../contracts/src/account/PROVENANCE.md)) ship in the canonical set on every chain, bound to the canonical EntryPoint v0.7 singleton `0x0000000071727De22E5E9d8BAf0edAc6f37da032`. Sponsorship is policy-gated **on-chain**: only settlement ops (target = SwapERC20, approvals to SwapERC20, 0-value self-management, deploy-only) pass `SkiaDefaultPolicy` — everything else is rejected at AA34 even if the ticket signer were compromised. Policy is swappable via factory `adminCall`; never hardcoded.

5. **Five-role live test, 6/6 — real transactions on Ethereum Sepolia.** Deployer `adminCall` ✅ · old-deployer cutoff revert ✅ · relayer `swap()` + `swapAnySender()` with exact deltas ✅ · treasury fee `0.42 USDC` (7 bps, rides **on top** of signer amount — differs from AirSwap v4 fee-from-amount) ✅ · sponsor public `deposit()` 0.005 ETH into the new paymaster, EP-credited ✅ · pmSigner `validatePaymasterUserOp` simulated from the EntryPoint: wrong-signer → `sigFailed=1`, right-signer → `sigFailed=0` + context ✅.

6. **Mathematical proof × 7.** `verify-crosschain` extended to all three new networks — **15/15 PASS on all seven chains**: proxy raw-tx math, factory + contract CREATE2 recomputation against live code, chain-independence, EIP-712 domain separation per chainId with the shared verifyingContract.

7. **Two permanent robustness fixes born from this deploy wave:**
   - **Paymaster-reuse ownership guard** — the artifact-reuse lane now requires the previous paymaster's owner == current factory; during a cutover it deploys fresh instead of attempting an adminCall rebind that would revert.
   - **L2-aware `hasCode`** — OP-Stack nodes (Ink, X Layer) can return stale-empty `eth_getCode` right after inclusion; the deployer now retries with backoff. First ink/xlayer runs had landed factories the old code reported as reverted.

---

### Canonical set — identical on all 7 chains

| Contract | Address | Notes |
|---|---|---|
| Universal proxy | `0x4e59b44847b379578588920cA78FbF26c0B4956C` | arachnid deterministic-deployment proxy (keyless one-time signer; pre-existing) |
| **SkiaFactory** | [`0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42`](https://sepolia.etherscan.io/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42) | owner = NEW deployer `0xc8B9…aA1F`; salt preimage `skia.factory.v1` |
| **SwapERC20** | `0xe5Ee89fA4b3Ea79937a69609EC93Cd3b83E24bAc` | feeWallet = NEW treasury `0x8463…558c` (constructor-wired); AirSwap v4-domain-compatible |
| **MockUSDC** | `0x23251ccD011337F659898FEc5357B4A0311e083B` | 6 decimals, open `faucet()` — testnet only |
| **MockDAI** | `0x5D5Fe290FA1Bd10a71aCbD103232F1755b3f851a` | 18 decimals, open `faucet()` — testnet only |
| **SkiaAccountFactory** | `0xfD4e462e972433135730584e69Dc4b933D4b4886` | v0.7.0 SimpleAccountFactory fork; EP-bound; salt preimage `skia.accountfactory.v3` |
| **SkiaPaymasterPolicy** | `0x42F0b663501E15809FB9bd224b62497890Ae346C` | on-chain sponsorship policy (settlement-ops-only) |
| **SkiaPaymaster** | `0xB38baA9212053B2a456aBCCde9f88a1cf10F1B48` | VerifyingPaymaster fork; verifyingSigner `0xE865…6737`; salt preimage `skia.paymaster.v2` |
| EntryPoint (not ours) | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | canonical eth-infinitism v0.7 singleton — pre-audited, same address on every chain; never deployed by Skia |

**Deployed per chain** (all 2026-11-10 UTC, registries in [`deployments/`](../deployments/)):

| Chain | chainId | Deployed at | Registry |
|---|---|---|---|
| Ethereum Sepolia | 11155111 | 10:33:16 | [`deployments/ethereum-sepolia.json`](../deployments/ethereum-sepolia.json) |
| Base Sepolia | 84532 | 10:35:38 | [`deployments/base-sepolia.json`](../deployments/base-sepolia.json) |
| Arbitrum Sepolia | 421614 | 10:36:28 | [`deployments/arbitrum-sepolia.json`](../deployments/arbitrum-sepolia.json) |
| Robinhood Testnet | 46630 | 10:36:56 | [`deployments/robinhood-testnet.json`](../deployments/robinhood-testnet.json) |
| Mantle Sepolia | 5003 | 10:38:37 | [`deployments/mantle-sepolia.json`](../deployments/mantle-sepolia.json) |
| Ink Sepolia | 763373 | 10:43:29 | [`deployments/ink-sepolia.json`](../deployments/ink-sepolia.json) |
| X Layer Testnet | 1952 | 10:46:59 | [`deployments/xlayer-testnet.json`](../deployments/xlayer-testnet.json) |

Per-contract deployment tx hashes are in each registry. Two known gaps, stated honestly: on **ink** the SkiaFactory + SwapERC20 creation txs and on **xlayer** the SkiaFactory creation tx are not captured (`preexisting: true` — the L2 `eth_getCode` race above; contracts are provably on-chain, code verified). Registry recovery from explorer "contract created at" history is queued.

---

### Funding map — measured, multi-asset (probed 2026-11-10, new addresses only)

Three native tokens in play: **ETH** (5 chains), **MNT** (Mantle), **OKB** (X Layer).

| Chain | Native gas (deployer / relayer / sponsor) | MockUSDC / MockDAI (faucet-minted) | Circle USDC (official contract, verified on-chain) |
|---|---|---|---|
| ethereum-sepolia | 0.015 / 0.008 / 0.005 ETH | 1M / 1M on deployer; ~2M each on relayer | **160 USDC** on 5/5 wallets (`0x1c7D…7238`) |
| base-sepolia | 0.0007 / 0.0001 / 0.00015 ETH | 1M / 1M on deployer | **80 USDC** on 3/5 wallets (`0x036C…CF7e`) |
| arbitrum-sepolia | 0.0009 / 0 / 0 ETH | 1M / 1M on deployer | **60 USDC** on 3/5 wallets (`0x75fa…AA4d`) |
| robinhood-testnet | 0.004 / 0.001 / 0.005 ETH | 1M / 1M on deployer | n/a — chain not Circle-supported; 5 stock tokens (TSLA/AMZN/PLTR/NFLX/AMD × 10) parked on the retired deployer |
| mantle-sepolia | 9.5746 MNT (deployer) | 1M / 1M on deployer | n/a — **Circle does not issue USDC on Mantle** (official docs, checked 2026-11-10) |
| ink-sepolia | 0.0015 / 0.0002 / 0 ETH | 1M / 1M on deployer | **60 USDC** on 3/5 wallets (`0xFaba…00Ac` — Circle-issued on Ink) |
| xlayer-testnet | 0.0999 / 0.1 / 0.2 OKB | 1M / 1M on deployer | contract `0xDec9…b9B3` verified live, **0 balances** (fundable, not yet dripped) |

Treasury fee accrual observed: `0.84 USDC` on ethereum-sepolia (7 bps × two live settlement tests). Circle addresses sourced from Circle's official contract-addresses registry and verified on-chain (`symbol() == "USDC"`, `decimals() == 6`) before any balance was trusted.

---

### ERC-4337 status — honest state of the sponsorship float

- New canonical paymaster `0xB38baA…1B48` is **deployed on all 7 chains** (code verified live on each).
- **EP deposits:** `0.005 ETH` on Ethereum Sepolia (the five-role test deposit). The other 6 chains are **zero — queued, not intentional**: `fund-paymaster` is idempotent and wired (deposit target 0.05 ETH + stake 0.002 ETH / 86400s) but its network map still covers only 2 chains; extending it to the 7-chain matrix is the next ops step. The sponsor lane is funded on 4/7 chains today.
- **Stake:** 0/7 chains staked (works unstaked under v0.7 caps; the anti-DoS stake is queued with the capitalization pass).

---

### What's real vs simulated on this milestone

**Real:** deterministic deployments + CREATE2 math proven live ×7 · five-role powers exercised with real txs · cutoff revert · EIP-712 settlement · fee rail to treasury · sponsorship policy enforced on-chain · Circle-USDC balances measured on official contracts.

**Simulated / pending (unchanged from v0.1.0):** mock tokens with open `faucet()` · custodial keys plaintext (item 2) · x402 payment proofs · non-backed app chains settle in DB · bearer identity. **Newly pending:** paymaster float on 6/7 chains + stake everywhere (queued), explorer source-verification (green checkmark) on 0/7 chains.

---

### Changed / shipped in this cycle

- **Full cutover redeploy** on the existing four chains under the new topology; **port wave** to Ink / X Layer / Mantle (config-only ports — zero contract changes; RPCs researched and curl-verified; X Layer's legacy chainId-195 pin is dead, live chain answers `1952`).
- **Registry discipline:** every registry carries `operationalWallets` (five roles), `erc4337` block (EP/accountFactory/paymaster/policy), and `history[]` supersession records. Old addresses remain on-chain but non-canonical.
- **Deployer-disappearance analysis** (from contract source, recorded in the worklog): what survives any admin key loss — settlement, account creation, `depositTo` top-ups, fee routing; what freezes — policy rebind, stake/unstake, fee-wallet changes. Mainnet implication: factory owner should be a Safe from day one (different owner arg = different deterministic set; mainnet is a new universe anyway).
- **Robustness:** paymaster-reuse ownership guard; L2-aware `hasCode` (retry/backoff); EP v0.7 address correction (canonical `0x0000…da032`).
- **Parked per operator sequencing:** OP Sepolia, Polygon Amoy, HyperEVM testnet (next wave); BNB/monad/tempo (bucket 2, docs-only).

---

### Known limitations & security notes

- **Old-topology keys (`0x08d8…` era) are retired**: they retain no admin power over the canonical set (proven by revert) and are excluded from all funding/ops maps. Their only recoverable value is the old arbitrum paymaster's 0.01 ETH EP deposit (documented `adminCall-withdrawTo` runbook — on the OLD universe, so effectively parked).
- **Robinhood registry `explorer` field is stale** (`null`) — the live explorer is `https://explorer.testnet.chain.robinhood.com`; registry update queued.
- **Explorer source-code verification** (Etherscan-style "Contract Verified") has not been run on any chain; on-chain math verification (15/15 × 7) is the current proof. Queue: `forge verify` pass for the CREATE2-factory-deployed set.
- Ink/XLayer creation-tx-hash registry gaps (above) — contracts verified live by code presence; hash backfill queued.
- Custodial keys at rest remain plaintext (item 2, carried over).
- X Layer explorer is bot-shielded to `curl` (browser-only); Mantle official RPC rate-limits — both affect scripting, not integrators.

---

### Runbook (operator)

```bash
# redeploy a chain under the canonical topology
export SKIA_DEPLOYER_KEY=0x…            # NEW deployer (0xc8B9…)
bun run contracts:deploy -- --network mantle-sepolia   # any of the 7

# paymaster capitalization (queued next — script network map 2 → 7 first)
bun run contracts:fund-paymaster -- --network ethereum-sepolia

# math proof
bun run verify-crosschain -- --network ink-sepolia      # any of the 7
```

Funding guidance, faucet table, and the five-role key ceremony live in [`docs/testnet-deployment.md`](testnet-deployment.md).

---

### Docs index

- [`docs/mvp-spec-v0.1.0.yaml`](mvp-spec-v0.1.0.yaml) — agent-facing contract (unchanged this release)
- [`docs/release-notes-v0.1.0.md`](release-notes-v0.1.0.md) — previous release (four-chain, single-key era)
- [`docs/testnet-deployment.md`](testnet-deployment.md) — deployment & funding runbook incl. §"CANONICAL SET — full cutover to the five-role topology (2026-11-10)"
- [`contracts/src/account/PROVENANCE.md`](../contracts/src/account/PROVENANCE.md) — audited-source fork provenance for the 4337 stack
- [`deployments/*.json`](../deployments/) — per-chain registries (address source of truth, with history[])

---

### What's next (post-release)

1. **Paymaster capitalization pass** — extend `fund-paymaster` to 7 chains, run deposit (0.05 ETH target) + stake (0.002 / 86400s) per chain; sponsor-lane top-ups where empty (Mantle, Ink, Arbitrum).
2. **Registry backfills** — Robinhood explorer field; ink/xlayer creation-tx hashes from explorer history.
3. **Explorer source verification** — `forge verify` pass, per chain.
4. **Frontend↔deployment parity** — chain list, token registry, and Layer Info derive from the 7-chain canonical registries (in progress this cycle).
5. Next port wave (operator sequencing): OP Sepolia · Polygon Amoy · HyperEVM testnet.

*Skia is non-profit infrastructure: free sovereign quotes, self-settleable orders, and an honest boundary between what's real and what's simulated — written into the contract itself. v0.2.0 adds the fifth column: no single key, including ours, is a single point of failure over the canonical set.*
