import json, os, subprocess, time
from pathlib import Path

rpc = os.environ["XLAYER_TESTNET_RPC"]
deployer_pk = os.environ["DEPLOYER_PK"]
deployer_addr = subprocess.check_output(
    ["cast", "wallet", "address", "--private-key", deployer_pk], text=True
).strip()

artifact = json.loads(Path("contracts/out/SemaionAnchor.sol/SemaionAnchor.json").read_text())
bytecode = artifact["bytecode"]["object"]

pk_hex = "0x" + Path(".secrets/semaion/pk.hex").read_text().strip().removeprefix("0x")
sig_hex = "0x" + Path(".secrets/semaion/sig.hex").read_text().strip().removeprefix("0x")
pk_bytes = bytes.fromhex(pk_hex[2:])
sig_bytes = bytes.fromhex(sig_hex[2:])

# 1. Deploy SemaionAnchor(batcher_, chainId_, pk) on chain 1952
deploy_res = json.loads(
    subprocess.check_output(
        [
            "cast", "send", "--rpc-url", rpc, "--private-key", deployer_pk,
            "--create", bytecode,
            "constructor(address,uint256,bytes)",
            deployer_addr, "1952", pk_hex,
            "--json",
        ],
        text=True,
    )
)
anchor = deploy_res["contractAddress"]
print("Deployed SemaionAnchor:", anchor, "tx:", deploy_res["transactionHash"])

root_hex = "0x" + ("11" * 32)
wrong_root_hex = "0x" + ("22" * 32)
sig_ref_hex = subprocess.check_output(["cast", "keccak", sig_hex], text=True).strip()
ts = str(int(time.time()))

wrong_pk = bytearray(pk_bytes)
wrong_pk[-1] ^= 0x01
wrong_pk_hex = "0x" + bytes(wrong_pk).hex()

tampered_sig = bytearray(sig_bytes)
tampered_sig[-1] ^= 0x01
tampered_sig_hex = "0x" + bytes(tampered_sig).hex()

fn_sig = "commitRoot(bytes32,uint64,bytes32,uint64,bytes,bytes)"

def commit_call(root_h, ts_s, ref_h, seq_s, pk_h, sig_h, send=False):
    cmd = [
        "cast", "send" if send else "call",
        anchor, fn_sig, root_h, ts_s, ref_h, seq_s, pk_h, sig_h,
        "--rpc-url", rpc,
    ]
    if send:
        cmd += ["--private-key", deployer_pk, "--json"]
    try:
        out = subprocess.check_output(cmd, stderr=subprocess.STDOUT, text=True)
        return {"ok": True, "output": out.strip()}
    except subprocess.CalledProcessError as e:
        return {"ok": False, "output": e.output.strip()}

results = {
    "chainId": 1952,
    "anchor": anchor,
    "batcher": deployer_addr,
    "deployTx": deploy_res["transactionHash"],
    "neg_seq_mismatch_call": commit_call(root_hex, ts, sig_ref_hex, "0", pk_hex, sig_hex, send=False),
    "neg_key_mismatch_call": commit_call(root_hex, ts, sig_ref_hex, "1", wrong_pk_hex, sig_hex, send=False),
    "neg_tampered_sig_call": commit_call(root_hex, ts, sig_ref_hex, "1", pk_hex, tampered_sig_hex, send=False),
    "neg_wrong_root_call": commit_call(wrong_root_hex, ts, sig_ref_hex, "1", pk_hex, sig_hex, send=False),
    "pos_commit_seq1_send": commit_call(root_hex, ts, sig_ref_hex, "1", pk_hex, sig_hex, send=True),
}
results["neg_replay_seq1_call"] = commit_call(root_hex, ts, sig_ref_hex, "1", pk_hex, sig_hex, send=False)

out_path = Path("artifacts/xlayer-pqc-drafts/testnet-1952-smoke.json")
out_path.write_text(json.dumps(results, indent=2) + "\n")
print(json.dumps(results, indent=2))
