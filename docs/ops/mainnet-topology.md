# SKIA MAINNET TOPOLOGY — Unichain (chain 130) — INTERNAL desk record

> INTERNAL: address book for the Gate A mainnet deployment. Addresses are
> public identifiers (they become visible at broadcast); the KEYS are the
> secret and never enter this repo or any script. Do not paste this file into
> public-facing docs before Gate A.
>
> Keys were generated and stored offline (encrypted keystores; recovery-
> material specifics are held operator-side and are deliberately NOT
> recorded in committed docs) and checksum-verified at generation. Recorded
> here 2026-12-21 as the SP-01 simulation inputs — the exact strings below
> are the inputs, byte-for-byte.

## Address book

| Role | Address (EIP-55) | Enters initCode? | Where |
|---|---|---|---|
| deployer | `0x0227BC2DAE5dACf547BBa030496cD429c62fBED4` | YES | SkiaFactory ctor `owner` |
| treasury | `0xFa8f5669C624cC0A7fFBf8A00CE42B0166E132C4` | YES | SwapERC20 ctor `feeWallet` (fee wiring from block 1, baked into initCode) |
| relayer | `0xaab81ec8d5d965C3bBBfA9971851512F09a87174` | YES | SkiaAccountFactory ctor `defaultMaker` (boot-default session maker) |
| paymaster-signer | `0x0e8E1011fA2e8Fba521a733AAdb26732EF4a6DA2` | YES | SkiaPaymaster ctor `verifyingSigner` (off-chain sponsorship tickets) |
| sponsor | `0x954c2de1Bdd1810C7351D6f0976E51a937E34A5F` | NO | operational only — funds the paymaster deposit + stake post-deploy |
| EntryPoint (canonical) | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | arg only | eth-infinitism v0.7 singleton — not deployed by Skia |

Determinism consequences (why this address set differs from every prior chain):
the fresh deployer/treasury/relayer/paymaster-signer each enter some contract's
initCode, so the whole tree moves. Salts/preimages are unchanged. The predicted
set lives in `deployments/unichain-mainnet.predicted.json` (status: predicted —
NOT deployed), emitted by `scripts/predict-create2.ts` after its verification
gate (6/6 known-answer re-derivation vs the 1301 registry + proxy proof + v4
generation proof).

## UPDATE 2026-12-29 — F4-generation predicted set (supersedes the SP-01 table below) + the 1301 F4 redeploy registry

**(a) The predicted chain-130 set is now the F4 generation.** The SP-01 table below was
emitted 2026-12-21 from the pre-SPSEC generation. After the SPSEC wave and the 2026-12-28
F4 merge (PR #43) the manifest was re-emitted from the F4 artifacts (`4e07f04`; SP-01 legs
A/B/C passed in the same run). Current predicted set —
`deployments/unichain-mainnet.predicted.json`, inputCommitment `0x266782c6…d592d`,
salts/preimages unchanged:

| Contract | Predicted address (F4 generation) | Note |
|---|---|---|
| universal proxy | `0x4e59b44847b379578588920cA78FbF26c0B4956C` | unchanged (canonical) |
| SkiaFactory | `0x632ebdA5127247ee1d0889250Fc085A082dCEF0C` | unchanged |
| SwapERC20 | `0x465b405a678fF3604EddD012b13dDFb3eB181F86` | feeWallet = treasury; vendored audited SafeTransferLib transfers (F4) |
| SkiaAccountFactory | `0x5F4d51Ac76fB1542E642F8496bB7C38B5c918cDb` | defaultMaker = relayer; embedded SkiaAccount carries the F6 session-lane authority-row refusal |
| SkiaPaymasterPolicy | `0x7B6d85057732bC7b2d634fa3190652182b8b5b87` | SPSEC F3 v2 ctor (settlement, accountFactory) — ctor-arg cascade |
| SkiaPaymaster | `0x40B2B55462A287317AE0BFbD0FeA2CDD6518fCd6` | moved via ctor-arg cascade (bytecode unchanged) |
| EntryPoint v0.7 | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | canonical singleton, not ours |

The four addresses in the SP-01 table below (`0x01bc91ee…`, `0x2B9fA445…`,
`0xb8A0e046…`, `0xD14558D0…`) are DEAD predictions from dead artifact generations —
never broadcast; do not use them anywhere.

**(b) 1301 F4 redeploy — registry repinned.** The operator runner redeployed the F4
generation on Unichain Sepolia (reported against main @ `6cf7b185`; keys cleared post-run):

| Contract (1301, live) | Address | Note |
|---|---|---|
| SwapERC20 | `0x022b70Cf074c20B414Fb5456cEE414Ac7fBbCFFA` | F4-generation settlement; feeWallet = deployer (env fallback — see (c)) |
| SkiaAccountFactory | `0xffF46930C15Ad929a8da3aeE36bC2D146e493781` | F6-generation SkiaAccount bytecode; defaultMaker = deployer (env fallback) |
| SkiaPaymasterPolicy | `0xff872c25A5BdfA9B7106520a790CDc7F17494dB6` | v2 ctor pinned to the new SwapERC20 + AccountFactory |
| SkiaPaymaster | `0xBAdf1cca5B8A2A58Ff7D414360647f0AC456A0Ce` | RETAINED — bytecode unchanged by F4; runtime policy rebound via `factory.adminCall(setSponsorPolicy)` |
| SkiaFactory / universal proxy / MockUSDC / MockDAI | unchanged | untouched by the redeploy |

SP-07 re-verified after the redeploy: VERIFIED, `venueIdentityVerified=true`, anchor block
67730169, sha256 `65badd99…03d` (truncated as reported). Reported txs (truncated):
SwapERC20 `0x25ea…7232`, SkiaAccountFactory `0xbb81…780e`, SkiaPaymasterPolicy
`0x3489…b929`, policy rebind `0x48e6…36e8`. `deployments/unichain-sepolia.json`
contracts.* now carries the F4 addresses (this commit); `initCodeHash` / full tx hashes /
block numbers are marked PENDING and backfill via an idempotent deploy-script re-run on
1301 (the script rewrites the registry at artifact level).

**(c) Env wiring for the 130 broadcast (Gemini catch, confirmed in
`scripts/deploy-contracts.ts`).** `treasuryAddress()` resolves
`SKIA_TREASURY_KEY || SKIA_TREASURY_PRIVATE_KEY` → `SKIA_TREASURY_ADDRESS` →
**deployer fallback**; relayer resolves `SKIA_RELAYER_KEY / SKIA_RELAYER_PRIVATE_KEY /
SKIA_RELAYER_ADDRESS` → **deployer fallback**; sponsor → relayer fallback; paymaster
signer requires `SKIA_PAYMASTER_SIGNER_KEY` or `SKIA_PAYMASTER_SIGNER_ADDRESS`. The 1301
redeploy ran with the address lanes unset → feeWallet and boot-default maker = deployer
`0x0227…BED4` (testnet-acceptable). The chain-130 broadcast MUST export the SP-08 block
verbatim with the approved topology:

```
export SKIA_DEPLOYER_KEY=0x…                                  # funded deployer key (offline keystore)
export SKIA_TREASURY_ADDRESS=0xFa8f5669C624cC0A7fFBf8A00CE42B0166E132C4
export SKIA_RELAYER_ADDRESS=0xaab81ec8d5d965C3bBBfA9971851512F09a87174
export SKIA_SPONSOR_ADDRESS=0x954c2de1Bdd1810C7351D6f0976E51a937E34A5F
export SKIA_PAYMASTER_SIGNER_ADDRESS=0x0e8E1011fA2e8Fba521a733AAdb26732EF4a6DA2
```

Structural backstop: SP-07 gate (c) pre-broadcast half asserts the offline plan AND the
operational wallets against `unichain-mainnet.predicted.json` topology BEFORE the first
transaction — a deployer fallback on 130 aborts with ZERO txs sent
(`topology.treasury: manifest pins 0xFa8f…, this run resolves 0x0227…`). Known stale
string: the deploy script's generated registry `notes` still carries the pre-#43
"AirSwap-SwapERC20-v4-domain-compatible" wording — cosmetic follow-up code commit to
align with the corrected claim (the registry repin in this commit already uses the
corrected wording).

**(d) The 130 broadcast CROSSED — the F4 set is LIVE at the predicted addresses
(2026-12-28).** The pre-broadcast preflight passed (5 planned addresses == the
predicted manifest: salts, initCodeHashes, ctor args, operational wallets), and the
post-deploy gate (c) confirmed **5 addresses, 0 mismatches**. The CREATE2 math held
on-chain — the F4 bytecode (vendored SafeTransferLib transfers + F6 authority-row
refusal) is what deployed:

| Contract (130, LIVE) | Address | Block | On-chain reads (independent receipt) |
|---|---|---|---|
| SwapERC20 | `0x465b405a678fF3604EddD012b13dDFb3eB181F86` | 67733543 | `feeWallet()` = treasury `0xFa8f…32C4` from block 1; `owner()` = SkiaFactory; `domainSeparator()` == EIP-712 `{SwapERC20, "4", 130, verifyingContract}` |
| SkiaAccountFactory | `0x5F4d51Ac76fB1542E642F8496bB7C38B5c918cDb` | 67733575 | `entryPoint()` = EP v0.7; `defaultMaker()` = relayer `0xaab8…7174` |
| SkiaPaymasterPolicy | `0x7B6d85057732bC7b2d634fa3190652182b8b5b87` | 67733610 | v2 ctor (settlement, accountFactory) |
| SkiaPaymaster | `0x40B2B55462A287317AE0BFbD0FeA2CDD6518fCd6` | 67733644 | `verifyingSigner()` = `0x0e8E…6DA2`; `sponsorPolicy()` = `0x7B6d…5b87` |
| SkiaFactory | `0x632ebdA5127247ee1d0889250Fc085A082dCEF0C` | (pre-broadcast stage) | universal proxy + EP v0.7 present at canonical pins |

Independent sandbox verify receipt (read-only, no keys): **25/25 core gates, VERIFIED**,
sha256 `e9f661e8…7b88`, committed at `docs/workstreams/receipts/sp08-mainnet-verify-2026-12-29.json`
— every address re-derived from the manifest (salt, initCodeHash) with the derivation
model FIRST validated against the recorded 1301 pins (MockUSDC / MockDAI / SkiaPaymaster),
live bytecode + runtime keccaks pinned for all five, venue USDC `0x078D…57AD6` / WETH
`0x4200…0006` identity re-read from the contracts. Cross-chain corroboration: the
paymaster runtime keccak matches 1301 (`0xbe3aad95…`) — same bytecode on both chains,
exactly the F4 "retained" expectation. The env lane worked as documented in (c): a
deployer fallback would have aborted with zero txs at gate (c)-pre; instead
feeWallet/defaultMaker are the approved topology addresses from construction.

**Wording discipline (now load-bearing):** the contracts are deployed but **not
independently audited** — the public line is exactly: "contracts deployed, unaudited,
caps in force, no user funds." Never "service live", never "audited". Gate B stays OFF
until SP-02 durable state, SP-04, MG1-8, SP-08, and real signature auth pass; the
Step-4 desk run is the PROOF, not the enablement. Queued in the verification pass:
uniscan explorer cross-check of the four txs (bytecode vs manifest),
`deployments/unichain-mainnet.json` + run receipts committed from the operator machine
(durable state — the deployment is not durable until the registry and evidence are in
the repo), and the F3 drain PoC re-run against the DEPLOYED policy as post-deploy
confirmation (it should revert — close it even though no user funds are at risk and
Gate B is off). The SP-07 cutover (ChainId + `CHAIN_CONFIGS` + `listingStatus` guard +
measured anchor re-pin 80/45) rides the same commit set — docs/ops/unichain-mainnet-config.md §11.

## SP-01 result — predicted mainnet (130) address set

| Contract | Predicted address | Note |
|---|---|---|
| universal proxy | `0x4e59b44847b379578588920cA78FbF26c0B4956C` | canonical, chain-invariant |
| SkiaFactory | `0x632ebdA5127247ee1d0889250Fc085A082dCEF0C` | owner = new deployer |
| SwapERC20 | `0x01bc91eea2Db757C1fE8838A32E8067d1DB7D86C` | feeWallet = new treasury |
| SkiaAccountFactory | `0x2B9fA4452E67Fc8bF2D82c7A6192e4631300662D` | FIRST v4-generation deployment (defaultMaker = relayer) |
| SkiaPaymasterPolicy | `0xb8A0e04692815a659051f12551b51dAFa926c933` | settlement = predicted SwapERC20 |
| SkiaPaymaster | `0xD14558D083F8Df1aFaa3C974F7BE8e7d7AAfFacd` | verifyingSigner = new pm-signer, policy = predicted |
| EntryPoint v0.7 | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | canonical singleton, not ours |

Mocks (MockUSDC / MockDAI) are deliberately NOT in the mainnet set. The deploy
script's `contractSpecs()` is network-scoped since the SP-07 deploy-script
gates (b)–(d): on a mainnet-classified network (name carries "mainnet" or
chainId 130) mock-only specs are filtered out of the deployment set and the
faucet loop skips them (gate b); the deployed set is asserted against
`deployments/unichain-mainnet.predicted.json` BEFORE any faucet or registry
write (gate c — the legC v4 backstop); and an absent universal proxy on a
mainnet network additionally requires explicit broadcast confirmation
(gate d).

## SP-06 custody status + the relayer float cap (plain language)

Keys: DONE — offline generation, encrypted keystores; recovery-material
specifics are held operator-side, not in committed docs.
What remains in SP-06 is hardening/ceremony, plus one control worth spelling
out, the **relayer float cap**:

The relayer is the highest-traffic hot key (gas payer / broadcast lane), so it
is the first key a compromise would hit. The float cap is the control that
bounds that blast radius:

1. **Cap** — the relayer wallet never holds more than a fixed ceiling (roughly
   one week of gas at observed burn + buffer). It pays gas; it never custodies
   user funds.
2. **Refill, not hoard** — a small periodic top-up brings the balance back UP
   TO the cap, never past it.
3. **Blast radius** — if the relayer key leaks, the maximum loss is the float
   under the cap (plus in-flight sponsorable ops, which the on-chain
   SkiaDefaultPolicy backstops by rejecting anything that is not a settlement
   op or an approval TO SwapERC20 — even with a compromised ticket signer).
4. **Treasury stays out of the hot path** — treasury is the fee wallet and the
   reserve; moves out of treasury are manual/cold. Multisig/hardware wrapping
   of treasury is the SP-06 ceremony item, locked until Phase 2 planning
   finalizes (per the runbook).
5. **Deployment secrets scoped** — `.env.secrets` gitignored; address-only
   lanes (`SKIA_*_ADDRESS`) used anywhere keys are not strictly needed. SP-01
   is the model: a full deployment simulation run with zero keys read.

## Status + wording discipline

- **Gate A (deploy)**: SP-01 done (this file + the predicted set) → SP-07
  chain-130 config probe (RPC choice Pocket vs native, proxy-presence probe,
  real USDC/WETH pins, parity) → ceremony/custody → broadcast + explorer
  verify + publish `deployments/unichain-mainnet.json`. The mock-spec filter
  (gate b), the predicted-set assertion (gate c) and the universal-proxy
  broadcast confirmation (gate d) have LANDED in the deploy script — no
  longer open items.
- **Gate B (execution)**: stays OFF. SP-03 slippage landed; SP-02 durable
  state, SP-04 ceiling/exposure limits, MG1-8 evidence, SP-08 independent
  review + real signature auth remain.
- Wording: "contracts deployed", never "service live"; caps in force; no user
  funds. Audit disclosure (canonical home: docs/workstreams/contract-semantics-
  decisions.md §4; used verbatim across the repo, the reference portal and
  grant documentation): Skia derives components from previously audited
  upstream implementations of AirSwap and eth-infinitism account abstraction.
  Skia-specific modifications, their integration and the resulting deployed
  system have not yet received an independent security audit.
