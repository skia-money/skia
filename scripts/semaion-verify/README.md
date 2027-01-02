# Skia Semaion — Independent Verification Suite

> **Read-only verification test suite. Runs from a clean clone against public X Layer RPCs. No private keys required.**

**Skia Semaion** is post-quantum settlement proof infrastructure for X Layer. Every settlement batch is anchored on-chain and verified through X Layer's native post-quantum precompile (`0x786c617965720000000000000000000000000100`) using **ML-DSA-65 (FIPS 204)** — zero post-quantum cryptography in Solidity; the chain itself is the verifier.

## Preflight Check (Python + `pycryptodome`)

```bash
python3 -c "import Crypto.Hash.keccak; print('pycryptodome OK')" || python3 -m pip install -q pycryptodome
```

## Quick Verification (No Keys Needed)

### 1. Testnet (`1952`) Full Smoke Verification
```bash
python3 scripts/semaion-verify/verify_semaion_1952.py
python3 scripts/semaion-verify/verify_semaion_head.py
```

### 2. Mainnet (`196`) Precompile Replay Probe
```bash
python3 scripts/semaion-verify/probe_mainnet_precompile.py
```

### 3. Mainnet (`196`) Full Anchor Verification
```bash
python3 scripts/semaion-verify/verify_semaion_196.py "<anchor>" "<deployTx>" "<commitTx>"
```

### 4. Off-Chain TypeScript Verifier (`viem`)
```bash
bun run scripts/semaion-verify.ts 1
bun run scripts/semaion-dryrun.ts
```

## Live Testnet Reference (`1952`)

| Item | Value |
|---|---|
| `SemaionAnchor` | `0xe34ef3bd3c448164df9cc723fa61be760ce0717c` |
| Deploy tx | `0xcd0b0fcc84657ee0413a84e629dce47e09f04c7c5338f55e144c86633ec8866a` |
| `seq=1` Smoke commit tx | `0x43eb6f5492e22190f44f3d5d5139f8e0245c6fa1477f9f5ad5b4923cbce2ca06` |
| Measured gas | `235,760` (21,000 base + 85,904 calldata + 128,856 exec incl. ~9,006 precompile) |
| PQC Precompile | `0x786c617965720000000000000000000000000100` |
| ML-DSA-65 `pkHash` | `0x7a4cbd8cedb5b54499dc71cd1d14ec909f88ae57c67751d3379320a860b00123` |
| Negative matrix | 4/4 exact revert selectors (`UNAUTHORIZED()`, `SEQ_MISMATCH()`, `ROOT_KEY_MISMATCH()`, `ROOT_SIG_INVALID()`) |

## Honest Scope & Limits
- **Digest binding (v1.3):** ML-DSA-65 signs `keccak256(utf8("SKIA-SEMAION-ROOT-V1") || root)` — `ts` and `seq` are unbound batcher metadata; `committedAt` (`block.timestamp`) is the staleness anchor.
- **Role separation:** `deployer == batcher` on testnet (`1952`) only; mainnet (`196`) enforces `batcher != deployer` (SP-07 gate).
- **Security status:** No independent third-party security audit has been performed. Verification is AI-assisted via the reproducible, read-only scripts in this directory.
