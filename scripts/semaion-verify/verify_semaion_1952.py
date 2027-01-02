#!/usr/bin/env python3
"""Independent re-verification of SemaionAnchor claims on X Layer testnet 1952.
Read-only JSON-RPC only (eth_chainId, eth_get*, eth_call, eth_getCode).
Run: python3 scripts/verify_semaion_1952.py
"""
import json
import urllib.request

RPC = "https://testrpc.xlayer.tech/terigon"
HEADERS = {"User-Agent": "curl/8.5.0", "Content-Type": "application/json"}

DEPLOY_TX = "0xcd0b0fcc84657ee0413a84e629dce47e09f04c7c5338f55e144c86633ec8866a"
COMMIT_TX = "0x43eb6f5492e22190f44f3d5d5139f8e0245c6fa1477f9f5ad5b4923cbce2ca06"
ANCHOR = "0xe34ef3bd3c448164df9cc723fa61be760ce0717c"
BATCHER = "0x0227bc2dae5dacf547bba030496cd429c62fbed4"
PKHASH = "7a4cbd8cedb5b54499dc71cd1d14ec909f88ae57c67751d3379320a860b00123"
DIGEST = "dafc3d71bf8b7276bd831e694fc654a6a32b3522dd7372b2239ba980fbb5c961"
DEPLOY_BLOCK = 50431585
COMMIT_BLOCK = 50431595
COMMIT_GAS = 235760
PK_LEN = 1952
SIG_LEN = 3309
SEQ_EXPECTED = 1

from Crypto.Hash import keccak as _K


def keccak256(b: bytes) -> bytes:
    h = _K.new(digest_bits=256)
    h.update(b)
    return h.digest()


_req_id = 0


def rpc(method, params, tries=2):
    global _req_id
    last = None
    for _ in range(tries):
        _req_id += 1
        payload = {"jsonrpc": "2.0", "id": _req_id, "method": method, "params": params}
        req = urllib.request.Request(
            RPC, data=json.dumps(payload).encode(), headers=HEADERS, method="POST"
        )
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


results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f" -- {detail}" if detail else ""))


def h2i(s):
    return int(s, 16) if s else None


def addr(s):
    return (s or "").lower().replace("0x", "")


def short(h):
    h = h or ""
    return h[:14] + "..."


print("=== chain ===")
cid = h2i(rpc("eth_chainId", []))
check("chainId is 1952 (0x7a0)", cid == 1952, f"got {cid}")

print("=== deploy tx ===")
dt = rpc("eth_getTransactionByHash", [DEPLOY_TX])
check("deploy tx exists", dt is not None)
if dt:
    check("deploy tx is contract creation (to=null)", dt.get("to") is None)
    check(
        "deploy tx from == batcher (deployer==batcher, testnet-only)",
        addr(dt.get("from")) == addr(BATCHER),
        addr(dt.get("from")),
    )
    check("deploy block == 50431585", h2i(dt.get("blockNumber")) == DEPLOY_BLOCK,
          f"got {h2i(dt.get('blockNumber'))}")
    inp = bytes.fromhex(dt["input"][2:])
    pk_deploy = inp[-PK_LEN:]
    pk_deploy_hash = keccak256(pk_deploy).hex()
    check("pk from DEPLOY calldata tail (1952 B) hashes to pkHash",
          pk_deploy_hash == PKHASH, "keccak(pk) = " + short(pk_deploy_hash))
    print(f"    info: deploy input = {len(inp)} bytes (bytecode + ABI args incl. 1952 B pk)")

print("=== commit tx ===")
ct = rpc("eth_getTransactionByHash", [COMMIT_TX])
cr = rpc("eth_getTransactionReceipt", [COMMIT_TX])
check("commit tx + receipt exist", ct is not None and cr is not None)
if ct and cr:
    check("commit tx to == SemaionAnchor", addr(ct.get("to")) == addr(ANCHOR))
    check("commit tx from == batcher", addr(ct.get("from")) == addr(BATCHER),
          addr(ct.get("from")))
    check("commit receipt status == success", h2i(cr.get("status")) == 1)
    check("commit block == 50431595", h2i(ct.get("blockNumber")) == COMMIT_BLOCK,
          f"got {h2i(ct.get('blockNumber'))}")
    gasu = h2i(cr.get("gasUsed"))
    check("commit gasUsed == 235,760", gasu == COMMIT_GAS, f"measured {gasu}")
    data = bytes.fromhex(ct["input"][2:])
    root = data[4:36]
    check("commit root word == 0x1111...11 (32 B)", root == b"\x11" * 32, short(root.hex()))
    for w in range(5):
        word = data[4 + 32 * w:8 + 32 * w]
        print(f"    info: head word {w}: 0x{word.hex()}  (dec {int.from_bytes(word, 'big')})")
    # locate pk empirically: a 32-byte word == 1952 followed by 1952 B whose keccak == pkHash
    target = bytes.fromhex(PKHASH)
    pk_pos = None
    for i in range(4, max(4, len(data) - 32 - PK_LEN)):
        if int.from_bytes(data[i:i + 32], "big") == PK_LEN \
                and keccak256(data[i + 32:i + 32 + PK_LEN]) == target:
            pk_pos = i
            break
    check("commit calldata: pk (1952 B) located + hashes to pkHash", pk_pos is not None,
          f"length word at input[{pk_pos}:]" if pk_pos is not None
          else "no (len=1952, keccak==pkHash) position found")
    if pk_pos is not None:
        pk2 = data[pk_pos + 32:pk_pos + 32 + PK_LEN]
        try:
            check("commit pk bytes == deploy pk bytes", pk2 == pk_deploy,
                  f"first bytes {pk2[:6].hex()}...")
        except NameError:
            pass
    sig_pos = None
    for i in range(4, max(4, len(data) - 32 - SIG_LEN)):
        if int.from_bytes(data[i:i + 32], "big") == SIG_LEN:
            sig_pos = i
            break
    if sig_pos is not None:
        sig = data[sig_pos + 32:sig_pos + 32 + SIG_LEN]
        print(f"    info: sig (3309 B) at input[{sig_pos}:], keccak(sig) = "
              f"{short(keccak256(sig).hex())} (diff against artifacts sigRef)")
    else:
        print("    info: no 3309-length word found in commit calldata")
    nz = sum(1 for b in data if b)
    z = len(data) - nz
    cd = 16 * nz + 4 * z
    print(f"    info: commit calldata {len(data)} B ({nz} nonzero / {z} zero)")
    print(f"    info: calldata gas = 16*{nz} + 4*{z} = {cd:,}")
    print(f"    info: decomposition ~ 21,000 base + {cd:,} calldata + "
          f"{COMMIT_GAS - 21000 - cd:,} execution (incl. ~9,006 precompile)")

print("=== blocks ===")
bt = h2i((rpc("eth_getBlockByNumber", [hex(COMMIT_BLOCK), False]) or {}).get("timestamp"))
bd = h2i((rpc("eth_getBlockByNumber", [hex(DEPLOY_BLOCK), False]) or {}).get("timestamp"))
print(f"    info: deploy block ts={bd}  commit block ts={bt}")
import datetime as _dtm
for _lbl, _ts in (("deploy", bd), ("commit", bt)):
    if _ts:
        _u = _dtm.datetime.fromtimestamp(_ts, _dtm.timezone.utc)
        _e = _u.astimezone(_dtm.timezone(_dtm.timedelta(hours=-5)))
        print(f"    info: {_lbl} block = {_u:%Y-%m-%d %H:%M:%S} UTC = {_e:%Y-%m-%d %H:%M:%S} ET")

print("=== on-chain state (eth_call) ===")


def try_getter(names):
    for n in names:
        try:
            sel = keccak256(n.encode()).hex()[:8]
            res = rpc("eth_call", [{"to": ANCHOR, "data": "0x" + sel}, "latest"]) or "0x"
            return n, sel, res
        except Exception:
            continue
    return None, None, None


n, sel, res = try_getter(["seq()", "lastSeq()", "currentSeq()", "headSeq()",
                          "batchSeq()", "sequence()"])
if n:
    check(f"getter {n} == 1 (smoke seq)", h2i(res) == SEQ_EXPECTED,
          f"selector 0x{sel}, raw {short(res)}")
else:
    print("    info: no public seq getter found (tried seq/lastSeq/currentSeq/headSeq/"
          "batchSeq/sequence); seq=1 rests on event logs in captured artifacts")

n, sel, res = try_getter(["batcher()"])
if n:
    check("batcher() == 0x0227...BED4", addr("0x" + res[-40:]) == addr(BATCHER),
          f"selector 0x{sel}, on-chain tail {res[-40:]}")
else:
    print("    info: batcher() getter not found")

n, sel, res = try_getter(["pkHash()"])
if n:
    check("pkHash() on-chain == 0x7a4c...0123", res.lower().replace("0x", "") == PKHASH,
          f"selector 0x{sel}, raw {short(res)}")
else:
    print("    info: pkHash() getter not found")

n, sel, res = try_getter(["committedAt()", "lastCommittedAt()", "lastCommitAt()",
                          "commitAt()"])
if n:
    check(f"getter {n} == commit block timestamp", h2i(res) == bt,
          f"selector 0x{sel}, raw {short(res)}")
else:
    print("    info: no committedAt getter found (event-only); commit block ts is the "
          "staleness anchor")

print("=== runtime bytecode ===")
try:
    code = rpc("eth_getCode", [ANCHOR, "latest"]) or "0x"
    check("pkHash embedded in runtime bytecode (immutable)",
          PKHASH in code.lower().replace("0x", ""), f"runtime size {len(code) // 2} B")
except Exception as e:
    check("runtime bytecode fetch", False, str(e)[:100])

print("=== error-selector table vs report ===")
reported = {
    "UNAUTHORIZED()": "075fd2b1",
    "SEQ_MISMATCH()": "c33f7eef",
    "ROOT_KEY_MISMATCH()": "f39b2590",
    "ROOT_SIG_INVALID()": "6c21c632",
}
for name, want in reported.items():
    got = keccak256(name.encode()).hex()[:8]
    check(f"selector {name} == 0x{want}", got == want, f"computed 0x{got}")

print("=== versioned digest parity ===")
d = keccak256(b"SKIA-SEMAION-ROOT-V1" + b"\x11" * 32).hex()
check("keccak('SKIA-SEMAION-ROOT-V1' || 0x1111...11) == semaion-verify digest",
      d == DIGEST, "computed " + short(d))

fails = [n for n, ok, _ in results if not ok]
print(f"\n{len(results) - len(fails)}/{len(results)} checks passed"
      + (" -- ALL GREEN" if not fails else f" -- FAILURES: {fails}"))
