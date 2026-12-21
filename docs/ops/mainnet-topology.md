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
