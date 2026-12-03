# Skia — Release Notes

## v0.1.0 "Sovereign Testnet" — MVP Core on Arbitrum Sepolia

- **Release date:** 2026-10-31 (UTC) · deployed per registry `deployedAt 2026-10-31T00:50:18.839Z`
- **Contract:** Skia Agentic Swap Relay — MVP Core (spec [`docs/mvp-spec-v0.1.0.yaml`](mvp-spec-v0.1.0.yaml), OpenAPI 3.1.0)
- **Settlement network:** Arbitrum Sepolia · chainId `421614` · RPC `https://sepolia-rollup.arbitrum.io/rpc` · Explorer `https://sepolia.arbiscan.io`
- **Status:** ✅ Live on public testnet · explorer-verified end-to-end settlement proven
- **North star:** Sovereignty — every order is self-settleable by its taker; the relay is convenience, not custody of truth.

---

### TL;DR

Skia's MVP Core is live on a **public chain**. The full MEV-safe commit-reveal pipeline — `GET /quote → POST /commit → POST /reveal` — now settles as a **real AirSwap `SwapERC20.swap()` transaction on Arbitrum Sepolia**, executed by the taker's key, with the txHash **receipt-verified before the API returns 200**. Every settlement carries a live Arbiscan link. One funded key serves all operational roles (deployer, relayer/maker, gas-grant source). The OpenAPI contract now documents the testnet deployment (`info.x-testnet`) and the auth posture (`info.x-auth-posture`) as first-class vendor blocks, generated from the deployment registry so spec, runtime, and UI cannot drift.

This release completes pre-testnet plan items **3, 4, 5, 6, 7**. Item **2** (key-management depth) remains open and is the only outstanding item before broader integrator testing.

---

### Highlights

1. **Public-chain settlement, zero code changes to the swap path.** The exact commit-reveal pipeline proven on local anvil works identically on Arbitrum Sepolia — the chain adapter (`src/lib/server/chain/`) abstracts the network, and `SKIA_EVM_NETWORK=arbitrum-sepolia` promotes the runtime.

2. **Real EIP-712 maker signatures against the deployed domain.** Quotes are signed with domain `{ name: "SwapERC20", version: "4", chainId: 421614, verifyingContract: <deployed> }`. Signatures are `ecrecover`-verifiable on-chain and **orders are self-settleable** by any taker holding the signed Order — the sovereignty escape hatch.

3. **Receipt-verified settlement.** `/reveal` executes `swap()` / `swapAnySender()` from the taker's custodial key, waits for the transaction receipt, requires `status == 0x1`, and only then returns 200 with `{ txHash, blockNumber, onChain: true }`. Revert reasons map to the API error contract: `409 NONCE_ALREADY_USED`, `410 COMMIT_EXPIRED`, `400 INSUFFICIENT_BALANCE`, `503 RELAYER_INVENTORY`.

4. **Chain is the source of truth; SQLite is the audit trail.** Balances are read from the EVM via viem multicall (Multicall3, with per-process fallback to parallel `balanceOf` — vanilla anvil lacks Multicall3; Arbitrum Sepolia has it). Chain-first pre-checks mean `INSUFFICIENT_BALANCE` is refused *before* gas is wasted.

5. **Zero-drift deployment registry.** `deployments/arbitrum-sepolia.json` (written by the deploy script) is the single address source of truth. One command — `bun run spec:sync-testnet -- --network arbitrum-sepolia` — regenerates the contract's `info.x-testnet` block; `/api/layer-info` serves the same facts at runtime; the UI renders explorer links from the same field. Spec, runtime, and UI cannot disagree.

6. **Honest real/simulated boundary, documented in the contract.** `info.x-testnet` enumerates exactly what is real vs simulated on this milestone, served live and rendered in the UI's Layer Info tab (amber "Testnet deployment" panel with copyable addresses).

---

### Deployed contracts (Arbitrum Sepolia, chainId 421614)

Deployer: `0x08d864ee93c9C98f00d935f80401e738dc39758A` · Compiler: `solc 0.8.28` (forge, optimizer 200 runs, evm_version paris)

| Contract | Address | Block | Deploy tx | Notes |
|---|---|---|---|---|
| **SwapERC20** | [`0xf16d73add002777e480c737a12d5f3e5692d3bcd`](https://sepolia.arbiscan.io/address/0xf16d73add002777e480c737a12d5f3e5692d3bcd) | 324,504,814 | [`0xa187807d…88e7b37995`](https://sepolia.arbiscan.io/tx/0xa187807dc7c6ff68701a8e416119894f12a097afc3c65c7de9096888e7b37995) | AirSwap SwapERC20 v4-domain-compatible (`swap` / `swapAnySender`, sender-keyed nonces, fee-on-signer); feeWallet originally deployer — **re-pointed to TREASURY** via owner `setFeeWallet` on 2026-10-31 (tx [`0x2ef336b7…bf160d`](https://sepolia.arbiscan.io/tx/0x2ef336b7a9fc70f40a65fe3074d3318fd08856c8cec67f3326e05c2fa1bf160d); see [`economics-audit.md`](economics-audit.md)) |
| **MockUSDC** | [`0xcb618ee0acb3349b60c0e0b64f465a712c3a6440`](https://sepolia.arbiscan.io/address/0xcb618ee0acb3349b60c0e0b64f465a712c3a6440) | 324,504,822 | [`0xcc3a2ea6…868f641d`](https://sepolia.arbiscan.io/tx/0xcc3a2ea6008c8e6ae3bde80912b47f3946a8dc24cd5e3704ad859c4c868f641d) | 6 decimals, open `faucet()`, zero value |
| **MockDAI** | [`0x13f161f43c3a604f0d0886854e4e4c6f7708bf85`](https://sepolia.arbiscan.io/address/0x13f161f43c3a604f0d0886854e4e4c6f7708bf85) | 324,504,830 | [`0xd769e88a…d56a98a3f0`](https://sepolia.arbiscan.io/tx/0xd769e88a6d16df5e34f610f2ea54a3b552effbe17311d1b372b4a5d56a98a3f0) | 18 decimals, open `faucet()`, zero value |

**On-chain verification (5/5 PASS):** chainId match · `domainSeparator()` equals the keccak of the EIP-712 domain the app signs with · `ORDER_TYPEHASH` match · both mock tokens' metadata check.

---

### First explorer-verified E2E settlement (release proof)

Fresh browser session, golden path: onboarding → custodial wallet → quote → commit → reveal.

| Step | Fact |
|---|---|
| Taker wallet (custodial) | `0xfEe8b8CeEA6ed1EEE8ee46C2467D87f61Da83cc6` |
| Relayer provisioning | Exactly `0.01 ETH` gas grant (on-chain); faucet sent 1,250 USDC + 1,000 DAI |
| Trade | 100.000000 USDC → 99.860936910824 DAI (sovereign layer, spread = only revenue path) |
| Commitment | `cm_e5b45…0d647d` · commitmentHash `0xbb1c39…a351c2` (keccak256 preimage re-verified at reveal) |
| **Settlement tx** | [`0x72be152c65f8c525aa0b9c4981c21a95f759b43025c81a9ffe5b4f60ee14726a`](https://sepolia.arbiscan.io/tx/0x72be152c65f8c525aa0b9c4981c21a95f759b43025c81a9ffe5b4f60ee14726a) |
| Receipt (independent RPC read) | status `0x1` · to = SwapERC20 · block 324,511,905 · from = taker's key · 4 logs: 1 Swap + 2 DAI Transfers (settlement + fee) + 1 USDC Transfer · gas 104,078 |
| Balance reconciliation | taker −100.000000 USDC, +99.860936910824 DAI — **exact to the wei** vs the signed order |

The UI showed the full `Quote locked → Commit → Reveal & Settle` stepper, the ON-CHAIN settlement badge, block number, and an emerald Arbiscan link on the trade row.

---

### What's real vs simulated on this milestone

**Real:**
- keccak256 commitment preimage verified server-side at `/reveal` before any state change
- Real EIP-712 Order signature with the deployed verifyingContract — ecrecover-verifiable, self-settleable
- Real `SwapERC20` settlement; txHash receipt-verified (status `0x1`) before HTTP 200
- Balances read from chain (Multicall3 multicall); DB rows are audit snapshots
- Relayer gas grants + maker inventory as real token/ETH transfers

**Simulated (documented in `info.x-testnet`):**
- Mock tokens with open `faucet()` (zero value) · relayer self-faucet stands in for maker inventory
- Custodial keys stored server-side in plaintext (item 2 will encrypt at rest)
- x402 payment proofs (Edge layer is payment-simulated; Sovereign layer is fully free)
- Non-backed app chains settle in DB by design (only the backed chain settles on-chain)
- Bearer `0x<address>` identity — see auth posture below

---

### API surface (spec v0.1.0)

- `GET /quote` — anonymous, free. QuoteResponse echoes the request and carries exact uint256 settlement fields, so an agent can build `CommitRequest` from the response alone.
- `POST /commit` / `POST /reveal` — **Idempotency-Key supported** (a retried reveal cannot double-settle); commits expire deterministically with `410 COMMIT_EXPIRED`.
- 9-field `CommitRequest` with a well-defined `commitmentHash` preimage (`keccak256(abi.encodePacked(signerWallet, signerToken, signerAmount, senderWallet, senderToken, senderAmount, commitNonce, commitmentExpiry))`) the server recomputes at reveal.
- Minimal `Error` schema with `retryable` flag.
- Auth posture (`info.x-auth-posture`, decision record in [`docs/auth-posture-testnet.md`](auth-posture-testnet.md)): keep simulated bearer for testnet — agents are non-interactive and x402 is the economic gate; **zero settlement security rests on the bearer** (the boundary is the on-chain EIP-712 signature via `ecrecover`). SIWE (EIP-4361) + signature-verified bearers → **v1.7.0**. 401/403 shapes are frozen now to survive that upgrade unchanged.
- `GET /api/layer-info` serves the live `xTestnet` block (deployment, contracts, real/simulated lists, explorer verification mode).

---

### Changed / shipped in this cycle

- **Chain adapter** (`src/lib/server/chain/`): network registry, viem clients, token resolution, multicall balances, provisioning (gas grants, inventory, bootstrap), `settleOnChain()` with revert mapping.
- **Quote/commit/reveal canonicalization** now resolves deployed token addresses — commit-time and reveal-time preimages match exactly (a real bug the E2E caught and fixed: synthetic-vs-deployed address drift).
- **Quote integrity on the backed chain:** quotes refuse non-deployed tokens (`400 UNSUPPORTED_TOKEN`) and relayer inventory is ensured *before* signing — every issued order is fillable.
- **Registry-generated contract blocks:** `scripts/sync-x-testnet.ts` (`spec:sync-testnet`), idempotent, re-parses before writing; promotion dry-run proven before the real deploy.
- **UI:** ON-CHAIN badges (swap hint, portfolio, activity, stepper), block number + Arbiscan links on settled trades (stepper **and** activity rows), TESTNET CUSTODIAL warning at onboarding, Layer Info "Testnet deployment" panel, mode-aware faucet toasts.
- **Ops:** one-key architecture (single funded key = deployer + relayer + gas-grant source), secrets in gitignored `.env` with staged flip-order, persistent dev-server launch recipe, tsconfig ES2020 for BigInt settlement math.

---

### Known limitations & security notes

- **Custodial keys at rest are plaintext** in SQLite — acceptable for testnet, unacceptable for mainnet. Item 2 (encryption at rest + custody UX) is next.
- **The deployer key passed through a chat session.** Treat `0x08d8…758A` as testnet-only gas money, permanently. Mainnet keys must be born in a dedicated secret store.
- **All deployed tokens are mocks with an open `faucet()`** — zero value. Anyone can mint; nothing here is scarce.
- **Arbiscan returns 403 to `curl`** (bot protection); browsers resolve fine. The RPC receipt (`eth_getTransactionReceipt`) is the authoritative verification — same discipline as `/reveal`.
- **Pre-promotion (anvil-era) activity rows** are address-scoped and won't surface for the new testnet wallet; chain-scoped explorer links for historical rows ride with a future schema touch.
- x402 (Edge) is payment-simulated in this milestone; the spread on settlement is the only revenue path.

---

### Runbook (operator)

```bash
# redeploy / redeploy after code change
bun run contracts:deploy  -- --network arbitrum-sepolia
bun run contracts:verify  -- --network arbitrum-sepolia
bun run spec:sync-testnet -- --network arbitrum-sepolia   # regenerates info.x-testnet
# runtime selection (already flipped for this release, in gitignored .env):
#   SKIA_EVM_NETWORK=arbitrum-sepolia
#   SKIA_DEPLOYER_PRIVATE_KEY=0x…   (deployer)
#   RELAYER_PRIVATE_KEY=0x…         (maker + gas grants — same funded key)
```

Funding guidance, faucet gate table, and the full promotion story live in [`docs/testnet-deployment.md`](testnet-deployment.md).

---

### Docs index

- [`docs/mvp-spec-v0.1.0.yaml`](mvp-spec-v0.1.0.yaml) — agent-facing contract (OpenAPI 3.1.0) with `x-auth-posture` + `x-testnet`
- [`docs/auth-posture-testnet.md`](auth-posture-testnet.md) — auth decision record (bearer now, SIWE → v1.7.0)
- [`docs/testnet-deployment.md`](testnet-deployment.md) — deployment & funding runbook
- [`docs/extensions/skia-mcp-tools-v0.1.0.yaml`](extensions/skia-mcp-tools-v0.1.0.yaml) — MCP tools extension
- [`docs/extensions/integrator-attribution-v1.7.0.yaml`](extensions/integrator-attribution-v1.7.0.yaml) — attribution extension

---

### What's next (post-release)

1. **Item 2 — key-management depth:** encrypt custodial keys at rest, custody UX polish (the TESTNET CUSTODIAL warning already ships).
2. Integrator onboarding against the live spec (agents can quote anonymously today).
3. v1.7.0 horizon: SIWE sessions, real signature-verified bearers, x402 Edge activation, attribution extension.

*Skia is non-profit infrastructure: free sovereign quotes, self-settleable orders, and an honest boundary between what's real and what's simulated — written into the contract itself.*
