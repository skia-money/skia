#!/usr/bin/env python3
"""
compute_pkhash.py -- Canonical ML-DSA-65 pkHash derivation for the Semaion ceremony record.

Reads the PUBLIC key file only (never the secret key), validates the FIPS-204 ML-DSA-65
public-key length (1952 bytes), computes pkHash = keccak256(pk), and optionally asserts
equality with an expected value (e.g. a chat-quoted hash, a manifest entry, or a
ceremony-log value).

Usage:
    python3 compute_pkhash.py <path-to-public-key-file> [expected-pkHash]

Accepted pk file formats: raw 1952 bytes, or hex text (with/without 0x prefix,
whitespace tolerated). Exit code 0 = OK / match, 1 = mismatch, 2 = usage/validation error.

Why this exists: pkHash binds the quantum-safe identity into immutable anchor bytecode
(ROOT_KEY_MISMATCH gate) and into the manifest. Hex copied through chat is not
authoritative -- this session has already caught one dropped-character transcription
error in an address this morning. Derive from the artifact file; use the optional
expected-hash argument only to CONFIRM convergence, never to define the value.

Safety: this tool refuses nothing by design except reading what you pass it -- pass the
PUBLIC key path. The secret key file never needs to be touched for pkHash derivation.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

from Crypto.Hash import keccak as _keccak_mod

PK_LEN = 1952  # FIPS-204 ML-DSA-65 public key


def load_pk(path: str) -> tuple[bytes, str]:
    raw = Path(path).read_bytes()
    # Try hex-text first (with or without 0x, whitespace/newline tolerant).
    try:
        text = raw.decode("ascii")
        compact = re.sub(r"[\s]|0x", "", text)
        if compact and len(compact) % 2 == 0 and re.fullmatch(r"[0-9a-fA-F]+", compact):
            b = bytes.fromhex(compact)
            if len(b) == PK_LEN:
                return b, f"hex-text ({len(text)} bytes of text)"
    except (UnicodeDecodeError, ValueError):
        pass
    # Fall back to raw binary.
    if len(raw) == PK_LEN:
        return raw, "raw-binary"
    raise ValueError(
        f"{path}: not a {PK_LEN}-byte ML-DSA-65 public key (raw size {len(raw)} bytes). "
        "Refusing to hash a wrong-length blob."
    )


def keccak256(data: bytes) -> str:
    h = _keccak_mod.new(digest_bits=256)
    h.update(data)
    return "0x" + h.digest().hex()


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    try:
        pk, fmt = load_pk(sys.argv[1])
    except (OSError, ValueError) as e:
        print(f"ERROR: {e}")
        return 2

    digest = keccak256(pk)
    print(f"pk file      : {sys.argv[1]} [{fmt}]")
    print(f"pk length    : {len(pk)} bytes (FIPS-204 ML-DSA-65 expects {PK_LEN}) OK")
    print(f"pk head/tail : {pk[:4].hex()}..{pk[-4:].hex()}")
    print(f"pkHash       : {digest}")

    if len(sys.argv) > 2:
        exp = sys.argv[2].strip().lower()
        exp = exp if exp.startswith("0x") else "0x" + exp
        if not re.fullmatch(r"0x[0-9a-f]{64}", exp):
            print(f"expected     : {sys.argv[2]} -- malformed (need 0x + 64 hex chars)")
            return 2
        print(f"expected     : {exp}")
        if digest == exp:
            print("MATCH        : derived pkHash equals the expected value")
            return 0
        print("MISMATCH     : STOP -- do not write either value into the manifest; find the divergence")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
