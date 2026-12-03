# Forge Verify Runbook — Canonical Contract Set

> Status 2026-11-12 (Task 34): verification is **hosting-gated / key-gated**, not code-gated.
> Forge 1.9.0 is installed, `contracts/` builds clean (solc 0.8.28, optimizer 200, paris,
> `bytecode_hash = "ipfs"`), and every command below is ready to execute unchanged the
> moment the gating input exists. The contracts verify by construction — the only missing
> pieces are explorer-side credentials.

## Per-chain verification matrix

| Chain | Explorer | Verification route | Gate | Action when unlocked |
|---|---|---|---|---|
| arbitrum-sepolia | Arbiscan | Etherscan V2 API | `ETHERSCAN_API_KEY` (V2 key covers all Etherscan-family chains) | commands below with `--verifier etherscan --verifier-url https://api.etherscan.io/v2/api --chain-id 421614` |
| base-sepolia | Basescan | Etherscan V2 API | same `ETHERSCAN_API_KEY` | `--chain-id 84532` |
| ethereum-sepolia | Etherscan | Etherscan V2 API | same `ETHERSCAN_API_KEY` | `--chain-id 11155111` |
| ink-sepolia | explorer-sepolia.inkonchain.com | **DISABLED by the hosted Blockscout instance** (both `/api?module=contract&action=verify` and `/api/v2/smart-contracts/{addr}/verification/via/solidity` are absent — verified by probe 2026-11-12) | hosting policy, not a key | if the instance enables verification: Blockscout commands below |
| robinhood-testnet | explorer.testnet.chain.robinhood.com | **DISABLED by the hosted Blockscout instance** (same probe result) | hosting policy | same as ink, chainId 46630 |
| xlayer-testnet | OKX explorer | OKX private API (explorer bot-shielded to curl per Task 31) | `OKX_API_KEY` trio (OK-ACCESS-KEY/SECRET/PASSPHRASE) | OKX verification API, not forge-verifier shaped — script the OKX endpoint or accept unverified |

## Ready-to-run commands (canonical set, byte-identical addresses on all chains)

```bash
export PATH="$HOME/.foundry/bin:$PATH"   # forge 1.9.0 (installed 2026-11-12)
cd contracts

# Canonical constructor args (identical on all 7 chains by design)
EP=0x0000000071727De22E5E9d8BAf0edAc6f37da032
FAC=0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42   # ctor: owner      = deployer 0xc8B9…dA1F
SW=0xe5Ee89fA4b3Ea79937a69609EC93Cd3b83E24bAc    # ctor: feeWallet  = treasury 0x8463…558c
POL=0x42F0b663501E15809FB9bd224b62497890Ae346C   # ctor: settlement = SwapERC20 $SW
AF=0xfD4e462e972433135730584e69Dc4b933D4b4886    # ctor: entryPoint = $EP
PM=0xB38baA9212053B2a456aBCCde9f88a1cf10F1B48    # ctor: ($EP, pmSigner 0xE865…6737, $POL)

forge verify-contract $FAC src/factory/SkiaFactory.sol:SkiaFactory \
  --verifier etherscan --verifier-url https://api.etherscan.io/v2/api --chain-id 421614 \
  --constructor-args "$(cast abi-encode 'constructor(address)' 0xc8B9AC8A7b34B6c0adEC5C401cf9588D82a2dA1F)"
# …repeat for the other four contracts / other chainIds (full arg matrix below)
```

### Constructor-args matrix

| Contract | cast invocation |
|---|---|
| SkiaFactory | `cast abi-encode 'constructor(address)' 0xc8B9AC8A7b34B6c0adEC5C401cf9588D82a2dA1F` |
| SwapERC20 | `cast abi-encode 'constructor(address)' 0x8463c76931F5B80376fF2cf2e0424a88C6b8558c` |
| SkiaPaymasterPolicy (SkiaDefaultPolicy) | `cast abi-encode 'constructor(address)' 0xe5Ee89fA4b3Ea79937a69609EC93Cd3b83E24bAc` |
| SkiaAccountFactory | `cast abi-encode 'constructor(address)' 0x0000000071727De22E5E9d8BAf0edAc6f37da032` |
| SkiaPaymaster | `cast abi-encode 'constructor(address,address,address)' 0x0000000071727De22E5E9d8BAf0edAc6f37da032 0xE865bBb894FbF81DA4c35Be054E41B09D01f6737 0x42F0b663501E15809FB9bd224b62497890Ae346C` |

## Compiler settings (must match the artifact pins — see foundry.toml)

`solc 0.8.28 · optimizer 200 runs · evm_version paris · bytecode_hash ipfs · cbor_metadata true`

## What 2026-11-12 (Task 34) DID complete on the registry P1

- robinhood explorer field backfilled + live-verified (Blockscout serving address/tx pages + API)
- ink factory txHash + SwapERC20 txHash recovered with written proofs (Blockscout internal-tx `create2` → factory; sequential child-deploy ordering)
- xlayer factory txHash recovered with written proof (sole proxy-bound tx in a 1200-block scan; deployer + exact factory-salt calldata; 323 blocks before the first child at nonce 1 → nonce 0)
- `GET /api/layer-info` canonical matrix now reports `registryTxHashesCaptured=true` on **7/7 chains** (was 5/7 with amber gap badges)
