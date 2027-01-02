# Semaion v1.3 draft — status and integration notes (2027-01-02)

Status: **DESIGN-INTENT — NOT COMPILED.** The sandbox has no forge; the first `forge build`
on the project toolchain is the gate before anything here is labeled verified. Nothing in
this directory touches the repo, `main`, or the frozen `xlayer-hackathon-submission` tag.

## Files

| File | Purpose |
| --- | --- |
| `SemaionAnchor.sol` | v1.3 contract draft: pkHash binding + native-precompile verification + versioned digest + sorted-pair Merkle verifier |
| `SemaionAnchor.t.sol` | 11-case forge test matrix (unit tier: precompile mocked via `vm.etch`) |
| `xlayer-mainnet-probe-2027-01-02.json` (one level up) | Read-only probe evidence: precompile + deterministic proxy verified live on BOTH 1952 and 196 |

## MUST-MATCH spec points (silent-breakage surface — each side must be byte-identical)

1. **Digest**: `keccak256( utf8("SKIA-SEMAION-ROOT-V1") || root )` — raw ASCII prefix, 21 bytes,
   packed with the 32-byte root. Never precompute `keccak(prefix)` as a domain constant.
   Batcher side (ethers v6):
   ```ts
   const digest = keccak256(concat([toUtf8Bytes("SKIA-SEMAION-ROOT-V1"), rootBytes32]));
   const sig = mlDsa.sign(sk, getBytes(digest)); // sign(secretKey, msg) — xlayer-pqc arg order
   ```
2. **Precompile input order**: `pk || sig || msg` (F-0.1 spike convention; 1952 + 3309 + 32 = 5293 B
   for a 32-byte msg).
3. **Precompile address**: `0x786c617965720000000000000000000000000100` — pinned from the spike,
   now verified on testnet 1952 AND mainnet 196. Cross-check against the SDK
   `precompileAddress()` at integration; never hand-type.
4. **Merkle convention**: leaves sorted by payloadHash; every internal node =
   `keccak256(packed(min(h1,h2), max(h1,h2)))`. Batcher, contract, and verify CLI must agree;
   mismatch fails closed.
5. **pk binding**: constructor takes the 1952-byte pk (published via creation calldata), stores
   `pkHash`; commit path re-submits pk and binds by hash. `bytes immutable` does NOT compile;
   storage-pk is dominated by 61 cold SLOADs (~128k/commit) — this design wins on both axes.

## Honest-limits rows to land with v1.3 (supersede the v1.2 row)

- Classical adversary: forgery requires BOTH keys (ECDSA batcher + ML-DSA sk).
- Quantum adversary: ECDSA gate gives ZERO protection (Shor); forgery requires breaking
  ML-DSA-65. Quantum security rests entirely on ML-DSA-65 via the native precompile.
- Residual: quantum capability + ML-DSA sk theft = forgeable → key ceremony (local generation,
  never chat/CI) + offline sk are the mitigations.
- Batcher ML-DSA pk is immutable in v1 — no rotation.
- `committedAt` (chain truth) is the maxAge staleness source; durable fallback is the receipt's
  blockTimestamp, since RPC providers may prune logs.

## Evidence strength note (use in the video, claims stay gated)

Three independent ML-DSA implementations now agree with the chain: dilithium-py (Python,
2027-01-02 probe) → xlayer-pqc/libcrux (F-0.1 spike) → X Layer native precompile — GOOD/TAMPERED
identical on both 1952 and 196. The libcrux pre-release concern downgrades to a liveness risk
(off-chain signer bugs revert at commitRoot; the chain is the arbiter). "Quantum-secured anchor
via X Layer's PQC precompile" remains CLAIM-ONLY-IF-VERIFIED until the wrapper's valid+tampered
testnet receipts exist.

## Expected gas (scaffold — the measured number replaces this)

~175–180k/commit (21k base + ~84.2k calldata pk+sig + ~1k hashing/input build + ~9k precompile
+ ~60k SSTOREs + ~2.5k event) ≈ 0.0000036 OKB at 0.02 gwei. Measure the real commit and publish
that number; do not ship the estimate.

## Still to build (the off-chain half the drop-gate requires)

1. ML-DSA-65 key ceremony (local generation; sk never touches chat/CI; pk + pkHash recorded in
   the artifact).
2. `src/lib/server/semaion/batcher.ts` — piggyback registry attestation events → RFC 8785
   payloadHash leaves → sorted-pair tree → sign digest → `commitRoot`; RPC-down queue+retry,
   never silently drop an `attestationRef`.
3. `scripts/semaion-verify.ts` — recompute digest → walk proof → `eth_call` on-chain root.
4. Integration-tier fork tests (etch lines removed) for the Jan 3 receipts.
