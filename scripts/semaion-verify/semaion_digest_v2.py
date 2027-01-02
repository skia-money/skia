#!/usr/bin/env python3
"""
semaion_digest_v2.py -- Reference implementation + test vectors for the Semaion v1.4
versioned, domain-separated attestation digest. Single source of truth for the
three-implementation agreement test (Python / TypeScript / Solidity).

Frozen spec (2027-01-02; proposed by z.ai, length corrected by Copilot, approved by Pete):

    digest = keccak256(
        UTF8("SKIA-SEMAION-ROOT-V2")          # 20 bytes
        || uint256be(chainId)                 # 32 bytes
        || uint256be(uint160(anchorAddress))  # 32 bytes (address widened, NOT raw 20)
        || uint256be(seq)                     # 32 bytes
        || root                               # 32 bytes (bytes32)
    )                                         # preimage = 20 + 32*4 = 148 bytes

Solidity mirror (must produce identical bytes):

    keccak256(abi.encodePacked(
        bytes("SKIA-SEMAION-ROOT-V2"),
        uint256(block.chainid),
        uint256(uint160(address(this))),
        uint256(seq),
        root
    ))

TypeScript mirror (ethers v6):

    ethers.solidityPackedKeccak256(
        ["string", "uint256", "uint256", "uint256", "bytes32"],
        ["SKIA-SEMAION-ROOT-V2", chainId, anchorAddress, seq, root]
    )
    // "string" encodes as raw UTF-8 bytes; uint256 left-pads to 32 bytes.

Status labels:
  vec-v1-1  : VERIFIED -- recomputed digest matched semaion-verify.ts live output and the
              on-chain 1952 commit accepted a signature over it (behavioral evidence; the
              Solidity source line still needs Copilot's one-glance source confirmation).
  vec-v2-*  : DESIGN-INTENT -- ground truth for the three-way agreement test. Do not sign
              production batches until Python / TS / Solidity all emit these exact bytes.

Acceptance gate (per Copilot): all three implementations must produce identical digest
bytes for this vector set BEFORE the Sunday rehearsal signs anything.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from Crypto.Hash import keccak as _keccak_mod

TAG_V1 = b"SKIA-SEMAION-ROOT-V1"  # 20 bytes
TAG_V2 = b"SKIA-SEMAION-ROOT-V2"  # 20 bytes
assert len(TAG_V1) == 20 and len(TAG_V2) == 20, "tag length drifted; re-freeze the spec"

PREIMAGE_LEN_V2 = 148  # 20 + 32*4


def _keccak256(data: bytes) -> bytes:
    h = _keccak_mod.new(digest_bits=256)
    h.update(data)
    return h.digest()


def _u256be(value: int) -> bytes:
    if value < 0 or value >= 2 ** 256:
        raise ValueError(f"uint256 overflow: {value}")
    return value.to_bytes(32, "big")


def semaion_digest_v1(root: bytes) -> bytes:
    """v1.3 construction (existing 1952 regression anchor). Preimage = tag || root (52 B)."""
    if len(root) != 32:
        raise ValueError("root must be exactly 32 bytes")
    return _keccak256(TAG_V1 + root)


def semaion_digest_v2(chain_id: int, anchor: int | str, seq: int, root: bytes) -> bytes:
    """v1.4 construction: version || attestationChainId || anchorAddress || seq || root.

    All numeric fields are fixed-width uint256 big-endian words; the anchor address is
    uint160-widened to uint256 (left-padded), per the frozen spec above.
    """
    if isinstance(anchor, str):
        anchor = int(anchor, 16)
    if len(root) != 32:
        raise ValueError("root must be exactly 32 bytes")
    preimage = TAG_V2 + _u256be(chain_id) + _u256be(anchor) + _u256be(seq) + root
    if len(preimage) != PREIMAGE_LEN_V2:
        raise AssertionError(f"preimage length drift: {len(preimage)} != {PREIMAGE_LEN_V2}")
    return _keccak256(preimage)


# ---------------------------------------------------------------------------
# Test vectors
# ---------------------------------------------------------------------------

ROOT_A = bytes([0x11] * 32)
ROOT_B = bytes([0x22] * 32)
ANCHOR_DEAD = int("0x000000000000000000000000000000000000dEaD", 16)
ANCHOR_BEEF = int("0x000000000000000000000000000000000000bEeF", 16)

# On-chain-confirmed v1 digest for root = 0x11..11 (from the 1952 regression anchor,
# cross-checked against semaion-verify.ts live output).
KNOWN_V1 = "0xdafc3d71bf8b7276bd831e694fc654a6a32b3522dd7372b2239ba980fbb5c961"


def build_vectors() -> dict:
    v1_digest = semaion_digest_v1(ROOT_A)
    vectors = [
        {
            "id": "vec-v1-1",
            "status": "VERIFIED",
            "note": "regression anchor construction tag||root; must equal the 1952 on-chain-confirmed digest",
            "preimage": "UTF8(\"SKIA-SEMAION-ROOT-V1\") || root",
            "inputs": {"root": "0x" + ROOT_A.hex()},
            "expected": KNOWN_V1,
            "actual": "0x" + v1_digest.hex(),
            "pass": "0x" + v1_digest.hex() == KNOWN_V1,
        }
    ]

    combos = [
        ("vec-v2-1", 196, ANCHOR_DEAD, 1, ROOT_A,
         "attestation domain: X Layer mainnet baseline vector (anchor placeholder)"),
        ("vec-v2-2", 1952, ANCHOR_DEAD, 1, ROOT_A,
         "same root/seq/anchor, different chainId -> digest MUST differ (cross-chain separation)"),
        ("vec-v2-3", 196, ANCHOR_DEAD, 2, ROOT_A,
         "same chain/anchor/root, different seq -> digest MUST differ (cross-seq separation)"),
        ("vec-v2-4", 196, ANCHOR_BEEF, 1, ROOT_A,
         "same chain/seq/root, different anchor -> digest MUST differ (cross-contract separation)"),
        ("vec-v2-5", 196, ANCHOR_DEAD, 1, ROOT_B,
         "same domain, different root -> digest MUST differ (root separation)"),
    ]

    digests = {}
    for vid, cid, anchor, seq, root, note in combos:
        d = semaion_digest_v2(cid, anchor, seq, root)
        digests[vid] = d
        vectors.append(
            {
                "id": vid,
                "status": "DESIGN-INTENT",
                "note": note,
                "preimage": "UTF8(\"SKIA-SEMAION-ROOT-V2\") || uint256be(chainId) || uint256be(anchor) || uint256be(seq) || root",
                "inputs": {
                    "chainId": cid,
                    "anchor": hex(anchor),
                    "seq": seq,
                    "root": "0x" + root.hex(),
                },
                "digest": "0x" + d.hex(),
            }
        )

    pairwise_distinct = len({d.hex() for d in digests.values()}) == len(digests)

    return {
        "artifact": "semaion-digest-v2-test-vectors",
        "generatedAtUtc": datetime_utcnow_iso(),
        "spec": {
            "tag": TAG_V2.decode(),
            "tagLengthBytes": len(TAG_V2),
            "fields": ["tag(20B)", "uint256be(chainId)", "uint256be(uint160(anchor))", "uint256be(seq)", "bytes32 root"],
            "preimageLengthBytes": PREIMAGE_LEN_V2,
            "solidityMirror": 'keccak256(abi.encodePacked(bytes("SKIA-SEMAION-ROOT-V2"), uint256(block.chainid), uint256(uint160(address(this))), uint256(seq), root))',
            "tsMirror": 'ethers.solidityPackedKeccak256(["string","uint256","uint256","uint256","bytes32"], ["SKIA-SEMAION-ROOT-V2", chainId, anchorAddress, seq, root])',
        },
        "v1Regression": {
            "construction": "keccak256(UTF8(\"SKIA-SEMAION-ROOT-V1\") || root)",
            "preimageLengthBytes": len(TAG_V1) + 32,
            "onChainConfirmedDigest": KNOWN_V1,
        },
        "pairwiseDistinctV2": pairwise_distinct,
        "vectors": vectors,
    }


def datetime_utcnow_iso() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def main() -> int:
    data = build_vectors()

    print("Semaion digest reference -- vector run")
    print("-" * 78)
    for v in data["vectors"]:
        line = f"{v['id']:<9} [{v['status']:<13}]"
        if "pass" in v:
            line += f" pass={v['pass']}"
        print(line)
        print(f"          digest/actual: {v.get('digest') or v.get('actual')}")
    print("-" * 78)
    print(f"v1 preimage length   : {len(TAG_V1) + 32} bytes (tag {len(TAG_V1)} + root 32)")
    print(f"v2 preimage length   : {PREIMAGE_LEN_V2} bytes")
    print(f"v2 pairwise distinct : {data['pairwiseDistinctV2']}")

    out = Path(__file__).with_name("digest-v2-test-vectors.json")
    out.write_text(json.dumps(data, indent=2) + "\n")
    print(f"vectors written      : {out}")

    v1_pass = data["vectors"][0]["pass"]
    if not v1_pass:
        print("ERROR: v1 regression vector MISMATCH -- do not proceed; re-confirm the tag literal against the contract source.")
    if not data["pairwiseDistinctV2"]:
        print("ERROR: v2 vectors collide -- spec is broken.")
    ok = v1_pass and data["pairwiseDistinctV2"]
    print("RESULT:", "ALL CHECKS PASS" if ok else "CHECKS FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
