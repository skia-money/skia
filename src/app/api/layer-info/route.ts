import { NextResponse } from "next/server";
import {
  API_VERSION_EDGE,
  API_VERSION_SOVEREIGN,
  CHAINS,
  CHAIN_IDS,
  LayerInfo,
  SUPPORTED_TOKENS,
} from "@/lib/wallet-types";
import { sha256Hex } from "@/lib/server/ids";
import { relayerAccount } from "@/lib/server/order-crypto";
import { getNetwork } from "@/lib/server/chain/network";
import { buildXTestnet } from "@/lib/server/chain/testnet-info";

export const dynamic = "force-dynamic";

/* ------------------------------------------------------------------ */
/* Builder attestation — REAL cryptographic posture                     */
/*                                                                      */
/* The message is signed with the relayer OPERATIONAL key (env:         */
/* SKIA_RELAYER_KEY | SKIA_RELAYER_PRIVATE_KEY | RELAYER_PRIVATE_KEY)   */
/* via EIP-191 personal_sign: a REAL secp256k1 ECDSA signature, 65      */
/* bytes r||s||v. Verification recipe for integrators:                  */
/*                                                                      */
/*   recovered = ecrecover(                                             */
/*     keccak256("\x19Ethereum Signed Message:\n" + len(msg) + msg),    */
/*     signature)                                                       */
/*   recovered === verificationHint.builderWallet                       */
/*                                                                      */
/* The dev-key-on-public-net refusal in order-crypto.ts propagates —    */
/* the endpoint fails CLOSED rather than attesting under a key that is  */
/* not the operator's (a public network never sees the Anvil dev key).  */
/*                                                                      */
/* nostrPubkey is the NIP-19 npub of the SAME key (BIP-340 x-only       */
/* public key, bech32-encoded): the Nostr identity and the EVM          */
/* builderWallet are ONE key. An integrator can recover the full        */
/* public key from the ECDSA signature and match the X coordinate       */
/* against the npub payload — the two identities are cryptographically  */
/* linked, not asserted.                                                */
/* ------------------------------------------------------------------ */

const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/** BIP-173 checksum polymod (the bech32 reference algorithm). */
function bech32Polymod(values: number[]): number {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const value of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= GEN[i];
  }
  return chk;
}

function bech32HrpExpand(hrp: string): number[] {
  const ret: number[] = [];
  for (const c of hrp) ret.push(c.charCodeAt(0) >> 5);
  ret.push(0);
  for (const c of hrp) ret.push(c.charCodeAt(0) & 31);
  return ret;
}

/** bech32 (NOT bech32m — NIP-19 predates it): hrp + data + 6-char checksum. */
function bech32Encode(hrp: string, data: number[]): string {
  const values = bech32HrpExpand(hrp).concat(data, [0, 0, 0, 0, 0, 0]);
  const mod = bech32Polymod(values) ^ 1;
  const checksum: number[] = [];
  for (let i = 0; i < 6; i++) checksum.push((mod >> (5 * (5 - i))) & 31);
  let out = `${hrp}1`;
  for (const d of data.concat(checksum)) out += BECH32_CHARSET[d];
  return out;
}

/** 8-bit bytes → 5-bit groups (leftover bits left-padded, per BIP-173). */
function convertBits8To5(data: number[]): number[] {
  let acc = 0;
  let bits = 0;
  const ret: number[] = [];
  for (const value of data) {
    acc = (acc << 8) | value;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      ret.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) ret.push((acc << (5 - bits)) & 31);
  return ret;
}

/** NIP-19 npub from a 64-hex-char BIP-340 x-only public key. */
function npubEncode(xOnlyHex: string): string {
  const bare = xOnlyHex.startsWith("0x") ? xOnlyHex.slice(2) : xOnlyHex;
  const bytes: number[] = [];
  for (let i = 0; i < bare.length; i += 2) bytes.push(parseInt(bare.slice(i, i + 2), 16));
  return bech32Encode("npub", convertBits8To5(bytes));
}

export async function GET() {
  const validUntil = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  const onion = "4a2f7b6c9e1d3f5a8b0c2e4d6f8a1b3c5e7d9f1a3b5c7e9d.skia.tor.onion";
  // Live testnet deployment facts from the active registry; omitted (never a
  // hard failure) when the registry is unavailable.
  let xTestnet: LayerInfo["xTestnet"];
  try {
    xTestnet = buildXTestnet();
  } catch (err) {
    console.error("[layer-info] x-testnet unavailable:", err);
  }

  // The attestation signer IS the relayer operational key holder —
  // builderWallet and the signature recover to the same address by
  // construction (no attested identity that the signature doesn't back).
  const signer = relayerAccount();
  const message = `Skia Agentic Quote API v${API_VERSION_EDGE} — Skia builder attestation. Cleartext Edge live on https://api.skia.money/v1; Sovereign Tor Core v${API_VERSION_SOVEREIGN} distributed out-of-band via NOSTR/IPFS. The .onion address MUST NOT be published in cleartext.`;
  // REAL secp256k1 ECDSA (EIP-191 personal_sign) — 65-byte r||s||v, 0x-prefixed.
  const signature = await signer.signMessage({ message });
  // npub of the SAME key: viem exposes the uncompressed public key
  // ("0x04" + X + Y); the 32-byte X coordinate is the BIP-340 x-only key.
  const nostrPubkey = npubEncode(signer.publicKey.slice(4, 68));

  // Registry cross-check (never fatal): the deployment registry's RELAYER row
  // is the address source of truth for the DEPLOYED maker. When the
  // attestation signer is not that address, surface the ops action loudly —
  // the response still ships (the signature remains self-verifiable against
  // the key the operator actually configured).
  try {
    const registryRelayer = getNetwork().operationalWallets?.relayer;
    if (registryRelayer && registryRelayer.toLowerCase() !== signer.address.toLowerCase()) {
      console.error(
        `[layer-info] attestation signer ${signer.address} != registry relayer ${registryRelayer} — set SKIA_RELAYER_KEY to the deployed relayer key so the attestation carries the deployed wallet.`,
      );
    }
  } catch {
    /* registry unavailable (e.g. SKIA_EVM_NETWORK unset) — xTestnet already reports it */
  }

  const info: LayerInfo = {
    layers: [
      {
        name: `Skia Cleartext Edge (v${API_VERSION_EDGE})`,
        "x-deployment-layer": "edge",
        "x-monetization-model": "x402+settlement-spread",
        rateLimitPolicy: "1000/day, burst 100/min",
      },
      {
        name: `Skia Sovereign Tor Core (v${API_VERSION_SOVEREIGN})`,
        "x-deployment-layer": "sovereign",
        "x-monetization-model": "settlement-spread",
        rateLimitPolicy:
          "per-Tor-circuit throttle; max 100 concurrent circuits; optional PoW (4 leading zeros) for burst",
      },
    ],
    supportedChains: CHAIN_IDS.map((id) => ({
      name: CHAINS[id].name,
      chainIdNumeric: CHAINS[id].chainIdNumeric,
      // CONTRACT-5 + C10: status + REAL settlement id exposed in-band.
      status: CHAINS[id].status,
      settlementChainIdNumeric: CHAINS[id].settlementChainIdNumeric,
    })),
    supportedTokens: [...SUPPORTED_TOKENS],
    xTestnet,
    signedBuilderMessage: {
      message,
      signature,
      verificationHint: {
        builderWallet: signer.address,
        nostrPubkey,
        ipfsCid: "QmT9qk3cryUpUGS7BXCpS12WuFjUYrpeD7f5FBBRvxvs2P",
        torOnionHash: sha256Hex(onion),
        validUntil,
      },
    },
  };
  return NextResponse.json(info);
}
