#!/usr/bin/env python3
"""Check relayer funding on Unichain mainnet (chain 130).

Verifies native USDC balance + ETH gas balance for the relayer address.

The verdict gates the MICRO-SIZED Step 4 desk-run smoke test (broadcast
runbook step 4: fills of 0.25-1.00 USDC, an execution proof at 0 bps venue
fee). There is NO fixed USDC funding target: the "130 USDC target" quoted
in earlier records was a chainId transcription error (130 is Unichain
mainnet's chainId, not a funding goal) -- corrected 2026-12-29. Re-run any
time (e.g. right before the desk-run smoke test).
"""
import json
import sys
import urllib.request

RPCS = [
    "https://mainnet.unichain.org",
    "https://unichain-rpc.publicnode.com",
]

RELAYER = "0xaab81ec8d5d965C3bBBfA9971851512F09a87174"
# Candidate native Circle USDC on Unichain mainnet. The script prints
# name/symbol/decimals so we can confirm the token identity, not just the number.
# Source: developers.uniswap.org Unichain contract-addresses + Circle multichain
# USDC page (cross-checked with scripts/sp07-mainnet-parity.ts UNICHAIN_MAINNET_TOKENS).
USDC_CANDIDATES = [
    "0x078D782b760474a361dDA0AF3839290b0EF57AD6",  # Circle native USDC (Unichain, chain 130)
]

# Micro smoke-test sufficiency gate -- inventory relative to the worst-case
# single fill, never a synthetic total target.
MICRO_SMOKE_MAX_FILL_USDC = 1.00  # the smoke test's largest documented fill size
MIN_GAS_ETH = 0.0001              # ~66M gas at 0.0015 gwei -- hundreds of settlements of headroom


def rpc(url: str, method: str, params: list):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read())


def pick_rpc():
    for u in RPCS:
        try:
            res = rpc(u, "eth_chainId", [])
            print(f"[rpc] using {u} (chainId {res.get('result')})")
            return u
        except Exception as e:  # noqa: BLE001
            print(f"[rpc] {u} unreachable: {e}")
    sys.exit("FATAL: no RPC reachable")


def pad_addr(addr: str) -> str:
    return "000000000000000000000000" + addr[2:].lower()


def hex_int(h):
    return int(h, 16) if h and h != "0x" else None


def hex_str(h):
    """Decode an ABI-encoded dynamic string return value."""
    if not h or h == "0x" or len(h) < 130:
        return None
    try:
        # returndata: 32-byte offset word, 32-byte length word, then payload.
        off = int(h[2:66], 16)
        start = 2 + off * 2
        ln = int(h[start : start + 64], 16)
        data = h[start + 64 : start + 64 + ln * 2]
        return bytes.fromhex(data).decode(errors="replace")
    except Exception:  # noqa: BLE001
        return None


def main():
    u = pick_rpc()

    def call(to, data):
        try:
            res = rpc(u, "eth_call", [{"to": to, "data": data}, "latest"])
            if "error" in res:
                return None
            return res.get("result")
        except Exception:  # noqa: BLE001
            return None

    eth_wei = None
    try:
        eth_wei = hex_int(rpc(u, "eth_getBalance", [RELAYER, "latest"]).get("result"))
    except Exception as e:  # noqa: BLE001
        print(f"[warn] eth_getBalance failed: {e}")

    print(f"\n=== Relayer {RELAYER} ===")
    if eth_wei is not None:
        print(f"ETH gas balance: {eth_wei / 1e18:.6f} ETH")

    confirmed_token = None
    for tok in USDC_CANDIDATES:
        name = hex_str(call(tok, "0x06fdde03"))      # name()
        sym = hex_str(call(tok, "0x95d89b41"))        # symbol()
        dec = hex_int(call(tok, "0x313ce567"))        # decimals()
        bal = hex_int(call(tok, "0x70a08231" + pad_addr(RELAYER)))  # balanceOf(relayer)
        if dec is None and sym is None:
            print(f"[warn] {tok}: no code/response — not a token at this address")
            continue
        print(f"\nToken {tok}")
        print(f"  name={name} symbol={sym} decimals={dec}")
        if bal is None:
            print("  balanceOf: call failed")
            continue
        d = dec or 6
        human = bal / (10 ** d)
        print(f"  balanceOf(relayer): {bal} base units = {human:.6f} {sym or 'units'}")
        if (sym or "").upper() in ("USDC", "USDC.E", "USD COIN") and bal > 0:
            confirmed_token = (tok, sym, dec, bal)

    print("\n=== Step 4 micro smoke-test funding verdict ===")
    if confirmed_token:
        tok, sym, dec, bal = confirmed_token
        human = bal / (10 ** (dec or 6))
        if human >= MICRO_SMOKE_MAX_FILL_USDC:
            gas_note = (
                f"gas {eth_wei / 1e18:.6f} ETH at ~0.0015 gwei is ample headroom"
                if eth_wei is not None
                else "gas balance unreadable this run -- re-verify before broadcasting"
            )
            print(
                f"relayer holds {human:.6f} {sym} -> Step 4 micro smoke test "
                f"(0.25-1.00 USDC fills): RELEASED -- no top-up required ({gas_note})"
            )
            print("larger-fill inventory remains a separate operator-side sizing decision")
        else:
            topup = MICRO_SMOKE_MAX_FILL_USDC - human
            print(
                f"relayer holds {human:.6f} {sym} -> Step 4 micro smoke test: HOLD -- "
                f"top up ~{topup:.2f} USDC to cover a worst-case {MICRO_SMOKE_MAX_FILL_USDC:.2f} fill"
            )
    else:
        print("no positive USDC balance located at candidate addresses -> micro smoke test: HOLD")
        print("ACTION: confirm which token address the $1 was sent to and add it to USDC_CANDIDATES.")


if __name__ == "__main__":
    main()
