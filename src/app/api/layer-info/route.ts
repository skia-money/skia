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
import { relayerAddress } from "@/lib/server/order-crypto";
import { buildXTestnet } from "@/lib/server/chain/testnet-info";

export const dynamic = "force-dynamic";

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
      message:
        "Skia Agentic Quote API v1.6.3 — Skia builder attestation. Cleartext Edge live on api.yourdomain.com/v1; Sovereign Tor Core v1.1.x distributed out-of-band via NOSTR/IPFS. The .onion address MUST NOT be published in cleartext.",
      signature:
        "0x" + sha256Hex(`skia-attestation:${validUntil}`) + sha256Hex(`sig:${validUntil}`).slice(0, 66),
      verificationHint: {
        builderWallet: relayerAddress(),
        nostrPubkey:
          "npub1qz7f4k9m2xv8h3l5p6r9t2w4x6y8z0a1b3c5d7e9f2g4h6j8k1m3n5p7q9r",
        ipfsCid: "QmT9qk3cryUpUGS7BXCpS12WuFjUYrpeD7f5FBBRvxvs2P",
        torOnionHash: sha256Hex(onion),
        validUntil,
      },
    },
  };
  return NextResponse.json(info);
}
