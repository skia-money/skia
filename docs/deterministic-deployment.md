# Deterministic Multi-Chain Deployment — Universal Proxy → SkiaFactory → CREATE2

**Step 2 of the sovereignty sequence (Task 18).** Skia's settlement stack now
resolves to the **exact same addresses on every EVM chain** — provable before
deployment, no nonce dependence, no gas-price dependence, no trust.

---

## Why

A factory deployed the "normal" way (`CREATE` by an EOA) sits at
`keccak256(rlp([deployer, nonce]))` — and the deployer's nonce differs per
chain, so the factory address differs per chain, and everything downstream of
it inherits that variance. Integrators would need a per-chain address map, and
cross-chain routing would need per-chain configuration forever.

The fix is two levels of determinism:

1. **Universal keyless proxy** (Arachnid's `deterministic-deployment-proxy`)
   at `0x4e59b44847b379578588920cA78FbF26c0B4956C` — deployed by a one-time
   keyless account (fixed `v=27, r=s=0x2222…22`, nonce 0, 100 gwei, 100k gas),
   so its address is a **pure constant across all chains**.
2. **SkiaFactory + fixed salts** — everything Skia deploys is a CREATE2 by the
   factory, so its address is a pure function of `(factory, salt,
   initCodeHash)` — no chain input anywhere.

```
0x4e59b44847b379578588920cA78FbF26c0B4956C   ← universal proxy (keyless, every chain)
  └─ CREATE2 salt = keccak("skia.factory.v1")
     SkiaFactory 0xb915f6D77BD412a52dfcc37FFF6EdDc6D349a388
       ├─ CREATE2 salt = keccak("skia.swaperc20.v4.v1") → SwapERC20  0xfc1729b4b17D4630059B216c994b7a178EceA42B
       ├─ CREATE2 salt = keccak("skia.mockusdc.v1")      → MockUSDC   0x4a9Fc3762b1b547BeA349aEFFd2E775D70d554a6
       └─ CREATE2 salt = keccak("skia.mockdai.v1")       → MockDAI    0xc342D820BA62B382381f2a6A0c995F4c58c19d6E
```

These addresses are identical on **Arbitrum Sepolia (421614), Base Sepolia
(84532), OP Sepolia, and every other EVM chain** — see the proof below.

---

## Canonical artifacts (all math-verified, never trusted)

- **Proxy address** `0x4e59b44847b379578588920cA78FbF26c0B4956C`
- **One-time signer** `0x3fAB184622Dc19b6109349B94811493BF2a45362` — *recovered*
  from the fixed signature, not asserted on faith
- **Raw deployment tx** — embedded in `scripts/lib/deterministic.ts`
  (source: Arachnid README "Latest Outputs"). `verifyProxyRawTx()` re-parses
  it, rebuilds the pre-EIP-155 unsigned RLP, recovers the signer, and derives
  `CREATE(signer, 0)` — any mismatch aborts the pipeline.
- **Runtime code sha3** `0x2fa86add0aed31f3…` — the deploy step byte-compares
  the live proxy code against the canonical runtime before deploying anything
  through it (catches squatters/anomalies at the canonical address).

Salts are keccak of human-readable preimages (recorded in the registry for
audit; changing a preimage changes the address — that is versioning, not a bug).

## Constraint compliance

**TREASURY fee wallet, wired from birth.** `SwapERC20`'s constructor takes
`feeWallet` and it is passed as a **constructor arg baked into the initCode** —
so `feeWallet == TREASURY (0xD7F4…5Ee9)` from the first block of existence on
every chain. There is no setFeeWallet window and no governance dependency for
the fee lane. Note: because the TREASURY *address* is part of the initCode,
the same TREASURY key must be used on all chains (it is — Task 17 keys).

**EIP-712 domain stays dynamic.** `SwapERC20.domainSeparator()` computes
`keccak256(abi.encode(typehash, name, version, block.chainid, address(this)))`
at **call time** — never a deploy-time snapshot. Verified in the proof:
chainId 421614 and 84532 produce *different* domain separators against the
*same* verifyingContract, both correct. App signatures (order-crypto.ts) bind
to whichever chain settles.

**Ownership topology (a CREATE2 consequence, handled explicitly).**
Contracts created via CREATE2 see `msg.sender == SkiaFactory`, so
`SwapERC20.owner == SkiaFactory` — and the factory itself, deployed through
the keyless proxy, sees `msg.sender ==` the keyless proxy (unusable as an
owner). Hence `SkiaFactory` takes an explicit `owner` constructor arg = the
DEPLOYER EOA (same key ⇒ same address on all chains) and exposes a minimal
`adminCall(target, data)` relay (owner-only, no delegatecall) for the rare
owner-gated call (e.g. treasury rotation via `setFeeWallet`).
`deploy()` itself is **permissionless by design**: a CREATE2 address binds
`keccak256(initCode)`, so "front-running" our (salt, initCode) deploys the
identical contract with identical constructor args — the attacker gains
nothing.

**Artifact pinning.** `initCodeHash` per contract is recorded in the registry;
it is the artifact's fingerprint. Recompiling with a different solc version or
metadata settings changes the hash and therefore the address — treat the
recorded hash as the version pin when replaying on new chains.

---

## Proof (runnable, zero new deployments)

```bash
bun run contracts:verify-crosschain            # --network arbitrum-sepolia default
```

Output (abridged): **15 passed, 0 failed**

- canonical raw tx recovers the one-time signer — `0x3fAB…5362`
- `CREATE(signer, nonce 0) == 0x4e59b448…56C`
- proxy runtime on arbitrum-sepolia matches canonical runtime — 69 bytes
- factory + all 3 contracts: `initCodeHash == registry pin` AND
  `CREATE2(...) == LIVE address`
- identical address table printed for **421614 and 84532**
- domain separators **differ** per chain (dynamic chainId ✓)
- Base Sepolia read-only check: universal proxy present (69 bytes)

## Verification (the 14-point settlement smoke)

```bash
bun run contracts:verify -- --network arbitrum-sepolia
```

**14 passed, 0 failed** against the deterministic set — including real
`swap()` (tx `0x1b90136571eb…`) and `swapAnySender()` (tx `0x9aa702efcda4…`)
settlements with the protocol fee landing cross-wallet in TREASURY, nonce
burn, replay/tamper/expiry reverts, and the EIP-712 domain cross-check.

## Registry (source of truth)

`deployments/<network>.json` now carries:

- `deploymentPath` — human-readable topology
- `deterministic.proxy` — address, kind, preexisting flag, runtime sha3, signer, funding/broadcast txs
- `deterministic.factory` — address, salt, saltPreimage, initCodeHash, computedAddress, owner, constructorArgs
- `contracts.<Name>.{salt, saltPreimage, initCodeHash, computedAddress, deployer: "SkiaFactory@…"}`
- `operationalWallets.feeWiring` — "constructor (deterministic deployment)"
- `history[]` — the superseded v0.1.0 direct-CREATE address set (release notes keep their historical hashes valid)

The spec (`info.x-testnet`) and `GET /api/layer-info` snapshot the
`deterministicDeployment` block from the same registry — one source, three consumers.

## Replaying on a new chain (e.g. Base Sepolia)

```bash
export SKIA_DEPLOYER_KEY=<same funded key on that chain>
export SKIA_TESTNET_RPC_URL=https://sepolia.base.org   # + add the chain to NETWORKS
bun run contracts:deploy -- --network base-sepolia
bun run contracts:verify-crosschain -- --network base-sepolia
bun run spec:sync-testnet -- --network base-sepolia
```

The script will: verify the raw tx → find the proxy already there (or fund
`0x3fAB…5362` and broadcast the canonical tx) → compute the factory address
(it must equal `0xb915…a388`) → deploy through it → compute each contract
address (they must equal the table above) → write the registry. Any deviation
from the predicted addresses fails loudly.

## Reproduction PROVEN live (Monad, chain 10143 — 2026-11-19)

The replay procedure above is no longer theory. With **no Skia code on
Monad**, the deployment chain of custody was recovered from the Robinhood
explorer creation transactions and replayed end-to-end:

- **Mechanism, as observed on-chain:** `SkiaFactory` deploys through the
  Arachnid universal proxy (`salt ++ initcode` calldata); the six children
  deploy through `SkiaFactory.deploy(bytes32,bytes)` (selector `0xcdcb760a`,
  permissionless). Exactly the two-level design this document describes.
- **Pre-verification before spend:** original salts + initcodes pulled from
  the creation txs; CREATE2 recompute matched **all seven** known addresses
  exactly before a single wei was spent.
- **Key-independence proven:** execution ran from **w0
  `0x6B50d0B663d88Af60a977b03Ef00f02c43D2bE35`** — a wallet that never held
  the original deployer key. All seven contracts landed at the program
  addresses (factory `0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42` and
  children) with **byte-identical runtime code**. "Same address everywhere"
  is a reproducible property, not a custody artifact of the original
  deployer.
- **Cost:** ≈9.2M gas ≈ 0.94 MON under Monad's own gas schedule (27,300
  transfers, ~+48% storage ops, `createAccount` 2.27M). Full record +
  rehearsal battery: `docs/ops/monad-deployment-and-hyperevm-staging-2026-11-19.md`.
  HyperEVM (998) staged on the same protocol: factory simulation predicts
  the canonical address, total 7,075,525 gas fits the 3M block limit.

**Payload custody.** The recovered salts + initcodes are persisted as
`skia-deployment-payloads.json` (desk copy; repo destination
`deployments/skia-deployment-payloads.json`). They are **public data**
(re-derivable from creation txs) — integrity-critical canonical config, not
secrets. Validation protocol: `keccak256(initCode) == initCodeHash` registry
pin → CREATE2 recompute == program address (7/7 before spend) → live
`extcodehash` == recorded runtime hash.

## ERC-4337 funding rule (measured on Monad — AA21 + PVG)

- **PVG is charged in full, never refunded.** A generous 1M
  `preVerificationGas` cost the account 0.163 MON of 0.35 funded on a
  102-gwei chain. Size PVG against the chain's own schedule, or route
  through the paymaster (one deposit, sized once, absorbs prefund variance).
- **Fund accounts against the MAX prefund, never the expected burn:**
  `maxFee × (PVG + verificationGasLimit + callGasLimit)`. The first Monad
  `handleOps` reverted `AA21 didn't pay prefund` because 0.163 MON max
  prefund exceeded the 0.05 MON parked in the account.

## Historical note

The v0.1.0 release set (`0xf16d73…` / `0xcb618e…` / `0x13f161f…`) was deployed
by direct CREATE and remains on-chain (zero funds on it; treasury earnings
from that era were swept in Task 17). It is preserved in the registry's
`history[]` and in the release notes. The deterministic set above is the
canonical set from Task 18 onward.
