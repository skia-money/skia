#!/usr/bin/env python3
"""Replay Semaion's real (pk || sig || digest) tuple against the PQC precompile on
X Layer mainnet 196 and testnet 1952 — pre-deployment verification with tamper controls.
Material is extracted live from the seq=1 smoke commit calldata on 1952 (public chain data).
"""
import json
import urllib.request
from Crypto.Hash import keccak as _K

UA = {"User-Agent": "curl/8.5.0", "Content-Type": "application/json"}
TESTNET = "https://testrpc.xlayer.tech/terigon"
MAINNETS = ["https://mainrpc.xlayer.tech", "https://xlayerrpc.okx.com"]
PRECOMPILE = "0x786C617965720000000000000000000000000100"
COMMIT_TX = "0x43eb6f5492e22190f44f3d5d5139f8e0245c6fa1477f9f5ad5b4923cbce2ca06"
PKHASH = "7a4cbd8cedb5b54499dc71cd1d14ec909f88ae57c67751d3379320a860b00123"
PK_LEN, SIG_LEN = 1952, 3309
PREFIX = b"SKIA-SEMAION-ROOT-V1"

rid = 0


def kec(b: bytes) -> bytes:
    h = _K.new(digest_bits=256)
    h.update(b)
    return h.digest()


def rpc(url, method, params, tries=2):
    global rid
    last = None
    for _ in range(tries):
        rid += 1
        payload = {"jsonrpc": "2.0", "id": rid, "method": method, "params": params}
        req = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                     headers=UA, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=25) as r:
                out = json.loads(r.read().decode())
            if "error" in out:
                last = RuntimeError(f"{method}: {out['error'].get('message', '?')}")
                continue
            return out["result"]
        except Exception as e:
            last = e
    raise last


def mainnet(method, params):
    last = None
    for url in MAINNETS:
        try:
            return rpc(url, method, params)
        except Exception as e:
            last = e
    raise last


# --- extract real material from the seq=1 commit calldata on 1952 ---
tx = rpc(TESTNET, "eth_getTransactionByHash", [COMMIT_TX])
data = bytes.fromhex(tx["input"][2:])
root = data[4:36]
pk = data[228:228 + PK_LEN]          # pk length word at input[196:228]
sig = data[2212:2212 + SIG_LEN]      # sig length word at input[2180:2212]
digest = kec(PREFIX + root)

assert kec(pk).hex() == PKHASH, "pk sanity failed"
assert len(sig) == SIG_LEN
print(f"material: pk {len(pk)} B (hash ok), sig {len(sig)} B, digest {digest.hex()[:18]}...")
print()

# --- replay against precompile on both chains ---
cases = [
    ("valid   (pk||sig||digest)", pk + sig + digest, "01"),
    ("tampered msg", pk + sig + bytes([digest[0] ^ 0x01]) + digest[1:], "00"),
    ("tampered sig", pk + sig[:1654] + bytes([sig[1654] ^ 0x01]) + sig[1655:] + digest, "00"),
]

fails = []
for chain_name, fn in (("1952 testnet", lambda m, p: rpc(TESTNET, m, p)),
                       ("196 mainnet", mainnet)):
    cid = int(fn("eth_chainId", []), 16)
    print(f"=== {chain_name} (chainId {cid}) ===")
    for name, call_data, want in cases:
        res = fn("eth_call", [{"to": PRECOMPILE, "data": "0x" + call_data.hex()}, "latest"])
        got = (res or "0x").lower().replace("0x", "")
        ok = got.endswith(want) and len(got) in (2, 64)
        status = "PASS" if ok else "FAIL"
        if not ok:
            fails.append(f"{chain_name} {name}")
        print(f"[{status}] {name}: want ..{want}, got 0x{(got[-16:] if got else '(empty)')}")
    print()

print("ALL GREEN" if not fails else f"FAILURES: {fails}")
