#!/usr/bin/env python3
"""Independent verification battery for SemaionAnchor on X Layer MAINNET (196).

Usage:
  python3 verify_semaion_196.py <anchor> <deployTxHash> <commitTxHash> [otherIdentityAddr ...]

Optional trailing addresses are the other role identities (paymaster-signer,
relayer, sponsor, treasury, ...). The battery asserts the batcher is distinct
from the deployer and from every provided address (SP-07 role separation).

Read-only: eth_chainId / eth_get* / eth_call / eth_getLogs only. No keys required.
"""
import json
import sys
import urllib.request
from Crypto.Hash import keccak as _K

RPCS = ["https://mainrpc.xlayer.tech", "https://xlayerrpc.okx.com"]
PRECOMPILE = "0x786C617965720000000000000000000000000100"
PREFIX = b"SKIA-SEMAION-ROOT-V1"
PK_LEN, SIG_LEN = 1952, 3309
UA = {"User-Agent": "curl/8.5.0", "Content-Type": "application/json"}

rid = 0


def kec(b: bytes) -> bytes:
    h = _K.new(digest_bits=256)
    h.update(b)
    return h.digest()


def rpc(method, params, tries=2):
    global rid
    last = None
    for _ in range(tries):
        for url in RPCS:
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


def h2i(s):
    return int(s, 16) if s else None


def addr(s):
    return (s or "").lower().replace("0x", "")


def short(h):
    h = h or ""
    return h[:14] + "..."


if len(sys.argv) < 4:
    print(__doc__)
    sys.exit(2)

ANCHOR = sys.argv[1]
DEPLOY_TX = sys.argv[2]
COMMIT_TX = sys.argv[3]
OTHERS = sys.argv[4:]

results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f" -- {detail}" if detail else ""))


print("=== chain ===")
cid = h2i(rpc("eth_chainId", []))
check("chainId is 196 (mainnet)", cid == 196, f"got {cid}")

print("=== deploy tx ===")
dt = rpc("eth_getTransactionByHash", [DEPLOY_TX])
check("deploy tx exists", dt is not None)
deployer = ""
if dt:
    check("deploy tx is contract creation (to=null)", dt.get("to") is None)
    deployer = addr(dt.get("from"))
    print(f"    info: deployer = {deployer}, block {h2i(dt.get('blockNumber'))}")
    inp = bytes.fromhex(dt["input"][2:])
    pk_deploy = inp[-PK_LEN:]

print("=== commit tx ===")
ct = rpc("eth_getTransactionByHash", [COMMIT_TX])
cr = rpc("eth_getTransactionReceipt", [COMMIT_TX])
check("commit tx + receipt exist", ct is not None and cr is not None)
root = None
sig = None
gasu = None
bc = None
if ct and cr:
    check("commit tx to == anchor", addr(ct.get("to")) == addr(ANCHOR))
    check("commit receipt status == success", h2i(cr.get("status")) == 1)
    gasu = h2i(cr.get("gasUsed"))
    bc = h2i(ct.get("blockNumber"))
    print(f"    info: commit block {bc}, gasUsed {gasu:,}")
    data = bytes.fromhex(ct["input"][2:])
    root = data[4:36]
    print(f"    info: root = 0x{root.hex()}")
    words = [data[4 + 32 * i:4 + 32 * (i + 1)] for i in range(6)]
    ts_w = h2i(words[1])
    print(f"    info: calldata ts word = {ts_w} (commit block ts {bc})")
    check("calldata ts within 10 min of block ts", ts_w is not None and bc is not None
          and abs(ts_w - bc) <= 600)
    sig_pos = None
    for i in range(4, max(4, len(data) - 32 - SIG_LEN)):
        if int.from_bytes(data[i:i + 32], "big") == SIG_LEN:
            sig_pos = i
            break
    if sig_pos is not None:
        sig = data[sig_pos + 32:sig_pos + 32 + SIG_LEN]
        print(f"    info: sig {len(sig)} B at input[{sig_pos}:], keccak = {short(kec(sig).hex())}")
    check("ML-DSA sig (3309 B) located in commit calldata", sig is not None)
    if sig is not None:
        check("sigRef word == keccak256(sig)", words[2] == kec(sig),
              "sigRef " + kec(sig).hex()[:18] + "...")
    pk_pos = None
    pkh_onchain = None  # filled after getter call below; scan deferred

print("=== on-chain state (eth_call) ===")
batcher_onchain = None
pkh_onchain = None
try:
    res = rpc("eth_call", [{"to": ANCHOR, "data": "0x" + kec(b"batcher()").hex()[:8]}, "latest"])
    batcher_onchain = addr("0x" + res[-40:])
    check("batcher() getter read", True, batcher_onchain)
except Exception as e:
    check("batcher() getter read", False, str(e)[:80])
try:
    res = rpc("eth_call", [{"to": ANCHOR, "data": "0x" + kec(b"pkHash()").hex()[:8]}, "latest"])
    pkh_onchain = res.lower().replace("0x", "")
    check("pkHash() getter read", len(pkh_onchain) == 64, "0x" + pkh_onchain[:18] + "...")
except Exception as e:
    check("pkHash() getter read", False, str(e)[:80])

print("=== SP-07 role separation ===")
if batcher_onchain and deployer:
    check("batcher != deployer", batcher_onchain != deployer)
for i, other in enumerate(OTHERS):
    if batcher_onchain:
        check(f"batcher != identity #{i + 1} ({addr(other)[:10]}...)",
              batcher_onchain != addr(other))
if ct and cr and batcher_onchain:
    check("commit tx from == batcher()", addr(ct.get("from")) == batcher_onchain)

print("=== pk binding ===")
if dt and pkh_onchain:
    check("pk from DEPLOY calldata hashes to on-chain pkHash",
          kec(pk_deploy).hex() == pkh_onchain, kec(pk_deploy).hex()[:18] + "...")
if ct and cr and pkh_onchain:
    data = bytes.fromhex(ct["input"][2:])
    target = bytes.fromhex(pkh_onchain)
    pk_pos = None
    for i in range(4, max(4, len(data) - 32 - PK_LEN)):
        if int.from_bytes(data[i:i + 32], "big") == PK_LEN \
                and kec(data[i + 32:i + 32 + PK_LEN]) == target:
            pk_pos = i
            break
    check("pk from COMMIT calldata hashes to on-chain pkHash", pk_pos is not None,
          f"length word at input[{pk_pos}:]" if pk_pos is not None else "no match")
    if pk_pos is not None:
        check("commit pk bytes == deploy pk bytes",
              data[pk_pos + 32:pk_pos + 32 + PK_LEN] == pk_deploy)

print("=== precompile replay from raw chain data ===")
if root is not None and sig is not None and pk_pos is not None:
    digest = kec(PREFIX + root)
    pk_commit = bytes.fromhex(ct["input"][2:])[pk_pos + 32:pk_pos + 32 + PK_LEN]
    cases = [("valid (pk||sig||digest)", pk_commit + sig + digest, "01"),
             ("tampered digest", pk_commit + sig + bytes([digest[0] ^ 0x01]) + digest[1:], "00")]
    for name, cd, want in cases:
        try:
            res = rpc("eth_call", [{"to": PRECOMPILE, "data": "0x" + cd.hex()}, "latest"])
            got = (res or "0x").lower().replace("0x", "")
            check(f"precompile {name}", got.endswith(want) and len(got) in (2, 64),
                  f"got 0x{got[-16:]}")
        except Exception as e:
            check(f"precompile {name}", False, str(e)[:80])

print("=== event log ===")
if bc is not None and root is not None and sig is not None:
    logs = rpc("eth_getLogs", [{"fromBlock": hex(bc), "toBlock": hex(bc),
                                "address": ANCHOR}])
    check("event log captured", len(logs) >= 1)
    for lg in logs:
        d = bytes.fromhex(lg["data"][2:])
        w = [h2i("0x" + d[i:i + 32].hex()) for i in range(0, len(d), 32)]
        seq_w = h2i(bytes.fromhex(ct["input"][2:])[100:132])
        check("event data[0] == root", d[0:32] == root)
        check("event data[2] (committedAt) == block ts", len(w) > 2 and w[2] == bc,
              f"{w[2] if len(w) > 2 else None} vs {bc}")
        check("event data[3] == sigRef", d[96:128] == kec(sig) if sig is not None else False)
        check("event data[4] == pkLen 1952", len(w) > 4 and w[4] == PK_LEN)
        check("event indexed seq == calldata seq word",
              len(lg.get("topics", [])) > 1 and h2i(lg["topics"][1]) == seq_w,
              f"topic1 {h2i(lg['topics'][1]) if len(lg.get('topics', [])) > 1 else None}, "
              f"calldata {seq_w}")

print("=== runtime bytecode ===")
try:
    code = rpc("eth_getCode", [ANCHOR, "latest"]) or "0x"
    check("pkHash embedded in runtime bytecode (immutable)",
          pkh_onchain is not None and pkh_onchain in code.lower().replace("0x", ""),
          f"runtime {len(code) // 2} B")
except Exception as e:
    check("runtime bytecode fetch", False, str(e)[:80])

print("=== error selectors ===")
reported = {"UNAUTHORIZED()": "075fd2b1", "SEQ_MISMATCH()": "c33f7eef",
            "ROOT_KEY_MISMATCH()": "f39b2590", "ROOT_SIG_INVALID()": "6c21c632"}
for name, want in reported.items():
    got = kec(name.encode()).hex()[:8]
    check(f"selector {name} == 0x{want}", got == want, f"computed 0x{got}")

fails = [n for n, ok, _ in results if not ok]
print(f"\n{len(results) - len(fails)}/{len(results)} checks passed"
      + (" -- ALL GREEN" if not fails else f" -- FAILURES: {fails}"))
