#!/usr/bin/env python3
"""Follow-up: decode SemaionAnchor commit-calldata head words + event log (block 50431595)."""
import json
import datetime as dtm
import urllib.request
from Crypto.Hash import keccak as _K

RPC = "https://testrpc.xlayer.tech/terigon"
H = {"User-Agent": "curl/8.5.0", "Content-Type": "application/json"}
COMMIT_TX = "0x43eb6f5492e22190f44f3d5d5139f8e0245c6fa1477f9f5ad5b4923cbce2ca06"
ANCHOR = "0xe34ef3bd3c448164df9cc723fa61be760ce0717c"
BLOCK = 50431595
PK_LEN, SIG_LEN = 1952, 3309

rid = 0


def kec(b):
    h = _K.new(digest_bits=256)
    h.update(b)
    return h.digest()


def rpc(method, params):
    global rid
    rid += 1
    req = urllib.request.Request(
        RPC,
        data=json.dumps({"jsonrpc": "2.0", "id": rid, "method": method,
                         "params": params}).encode(),
        headers=H, method="POST")
    with urllib.request.urlopen(req, timeout=25) as r:
        out = json.loads(r.read().decode())
    if "error" in out:
        raise RuntimeError(out["error"])
    return out["result"]


def w2i(w):
    return int.from_bytes(w, "big")


tx = rpc("eth_getTransactionByHash", [COMMIT_TX])
data = bytes.fromhex(tx["input"][2:])
words = [data[4 + 32 * i:4 + 32 * (i + 1)] for i in range(6)]

# sig blob located by the battery: length word at input[2180:2212], data [2212:5540]
sig = data[2212:2212 + SIG_LEN]
sig_ref = kec(sig)
bt = w2i(bytes.fromhex(rpc("eth_getBlockByNumber", [hex(BLOCK), False])["timestamp"].replace("0x", "")))

checks = []


def chk(name, ok, detail=""):
    checks.append(bool(ok))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f" -- {detail}" if detail else ""))


print("commit calldata head (6 words after selector):")
for nm, w in zip(["root", "ts?", "sigRef?", "seq?", "pkOff?", "sigOff?"], words):
    print(f"  {nm}: 0x{w.hex()}")

ts = w2i(words[1])
chk("head word 1 (ts) within 10 min of block ts", abs(ts - bt) <= 600,
    f"ts={ts} block={bt}")
chk("head word 2 (sigRef) == keccak256(sig)", words[2] == sig_ref,
    "sigRef " + sig_ref.hex()[:18] + "...")
chk("head word 3 (seq) == 1", w2i(words[3]) == 1, f"dec {w2i(words[3])}")
chk("head word 4 == pk offset 192", w2i(words[4]) == 192, f"dec {w2i(words[4])}")
chk("head word 5 == sig offset 2176", w2i(words[5]) == 2176, f"dec {w2i(words[5])}")

print(f"\nevent logs in block {BLOCK} from anchor:")
logs = rpc("eth_getLogs", [{"fromBlock": hex(BLOCK), "toBlock": hex(BLOCK),
                            "address": ANCHOR}])
vals = []
for lg in logs:
    for t in lg.get("topics", []):
        print(f"  topic: {t}")
        vals.append(w2i(bytes.fromhex(t.replace("0x", ""))))
    d = bytes.fromhex(lg["data"][2:])
    for i in range(0, len(d), 32):
        w = w2i(d[i:i + 32])
        vals.append(w)
        print(f"  data word {i // 32}: 0x{d[i:i + 32].hex()} (dec {w})")
chk("event log captured for the commit", len(logs) >= 1)
chk("event values include seq == 1", 1 in vals)
chk("event values include committedAt == block ts", bt in vals,
    f"block ts {bt} = {dtm.datetime.fromtimestamp(bt, dtm.timezone.utc):%Y-%m-%d %H:%M:%S} UTC")

print(f"\n{sum(checks)}/{len(checks)} follow-up checks passed")
