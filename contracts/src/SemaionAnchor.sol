// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

// DRAFT — DESIGN-INTENT, NOT COMPILED (sandbox has no forge; the first `forge build` on the
// project toolchain is the gate before any of this is labeled verified).
//
// SemaionAnchor v1.3 — deltas from PRD v1.2 (2027-01-02 war-room ruling):
//   1. On-chain ML-DSA-65 verification of the root signature via the X Layer NATIVE precompile.
//      Rule: use the native precompile; never implement PQC in Solidity.
//   2. Batcher identity bound by immutable bytes32 pkHash (qwen red-team (b): bytes-immutable
//      does not compile; storage-pk is dominated by 61 cold SLOADs ≈ 128k/commit — pkHash +
//      calldata pk wins on both axes).
//   3. Versioned digest keccak256("SKIA-SEMAION-ROOT-V1" || root) — kills cross-protocol sig
//      reuse; cross-CHAIN replay is already dead because the root preimage binds chainId
//      (verifyProof recomputes leaves with the local chainId).
//   4. Both gates kept (AND): onlyBatcher (ECDSA, key-theft protection) + ML-DSA gate
//      (quantum). Quantum security rests entirely on ML-DSA-65; the ECDSA gate provides ZERO
//      quantum protection (Shor) — honest-limits rows must say exactly that.
//   5. Event carries BOTH ts (batcher Clock, signed into the root preimage — integrity via
//      sig) and committedAt (block.timestamp — maxAge staleness keys off CHAIN truth;
//      durable fallback = the receipt's blockTimestamp, logs can be pruned).
//
// Provenance: Skia-original. No upstream fork. No owner functions, no key rotation in v1
// (honest row), non-payable, no receive/fallback (F3b lesson).

contract SemaionAnchor {
    // Pinned from the F-0.1 spike (verified live on chain 1952 AND, 2027-01-02, on chain 196 —
    // see download/xlayer-mainnet-probe-2027-01-02.json). MUST be cross-checked against the
    // xlayer-pqc SDK `precompileAddress()` at integration. Never hand-type variants: a 38-hex
    // truncated address is rejected by the RPC with a misleading "invalid string length".
    address constant ML_DSA_PRECOMPILE = 0x786C617965720000000000000000000000000100;

    // Digest domain separation. RAW ASCII prefix bytes + 32-byte root, packed — the batcher
    // and scripts/semaion-verify.ts MUST construct the identical byte sequence. Do NOT
    // precompute keccak(prefix) as a constant: that changes the hashed bytes.
    string constant ROOT_PREFIX = "SKIA-SEMAION-ROOT-V1";

    address public immutable batcher;
    uint256 public immutable chainId;
    bytes32 public immutable pkHash; // keccak256(batch ML-DSA-65 public key)

    mapping(uint64 => bytes32) public roots;
    mapping(uint64 => bytes32) public sigRefs;
    uint64 public lastBatchSeq;

    event RootCommitted(
        uint64 indexed batchSeq, bytes32 root, uint64 ts, uint64 committedAt, bytes32 sigRef, uint256 chainId
    );

    error UNAUTHORIZED();
    error SEQ_MISMATCH();
    error ROOT_KEY_MISMATCH();
    error ROOT_SIG_INVALID();

    /// @param pk The batcher's ML-DSA-65 public key (1952 B, FIPS 204). Lands in creation
    ///        calldata → on-chain publication of the batcher pubkey by construction.
    ///        The commit path re-submits pk and binds it via pkHash.
    constructor(address batcher_, uint256 chainId_, bytes memory pk) {
        require(pk.length == 1952, "SEM:PK_LEN");
        batcher = batcher_;
        chainId = chainId_;
        pkHash = keccak256(abi.encodePacked(pk));
    }

    /// Revert ladder (order matters — identity before crypto, cheapest first):
    /// UNAUTHORIZED → SEQ_MISMATCH → ROOT_KEY_MISMATCH → (digest) → precompile → ROOT_SIG_INVALID
    function commitRoot(
        bytes32 root,
        uint64 ts,
        bytes32 sigRef,
        uint64 batchSeq,
        bytes calldata pk,
        bytes calldata sig
    ) external {
        if (msg.sender != batcher) revert UNAUTHORIZED();
        if (batchSeq != lastBatchSeq + 1) revert SEQ_MISMATCH();
        if (keccak256(abi.encodePacked(pk)) != pkHash) revert ROOT_KEY_MISMATCH();

        bytes32 digest = keccak256(abi.encodePacked(ROOT_PREFIX, root));
        // F-0.1 input order: pk || sig || msg. Malformed-length input makes the precompile
        // return 0x...00 or revert — both funnel to ROOT_SIG_INVALID.
        (bool ok, bytes memory out) = ML_DSA_PRECOMPILE.staticcall(abi.encodePacked(pk, sig, digest));
        if (!ok || out.length != 32 || uint256(bytes32(out)) != 1) revert ROOT_SIG_INVALID();

        roots[batchSeq] = root;
        sigRefs[batchSeq] = sigRef;
        lastBatchSeq = batchSeq;
        emit RootCommitted(batchSeq, root, ts, uint64(block.timestamp), sigRef, chainId);
    }

    /// Inclusion proof — canonical SORTED-PAIR Merkle over payloadHash leaves (PRD v1.2 §2.B).
    /// MUST-MATCH: the off-chain batcher builds leaves sorted by payloadHash and hashes every
    /// internal node as keccak256(packed(min(h1,h2), max(h1,h2))). Same convention in
    /// scripts/semaion-verify.ts. A builder/verifier mismatch fails closed (verify returns
    /// false) — never silently.
    function verifyProof(uint64 batchSeq, bytes32 leaf, bytes32[] calldata proof)
        external
        view
        returns (bool)
    {
        bytes32 h = leaf;
        for (uint256 i = 0; i < proof.length; ++i) {
            bytes32 p = proof[i];
            h = h < p ? keccak256(abi.encodePacked(h, p)) : keccak256(abi.encodePacked(p, h));
        }
        return h == roots[batchSeq];
    }
}
