import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isChainId, resolveTokenRef } from "@/lib/server/quote-math";
import { resolveTokenAddress } from "@/lib/server/chain/tokens";
import { ChainError } from "@/lib/server/chain/errors";
import {
  computeCommitmentHash,
  expiryToUint256,
  normalizeCommitNonce,
  OrderCryptoError,
} from "@/lib/server/order-crypto";
import type { ChainId } from "@/lib/wallet-types";

export const dynamic = "force-dynamic";

const schema = z.object({
  signerWallet: z.string().min(1),
  signerToken: z.string().min(1),
  signerAmount: z.string().min(1),
  senderWallet: z.string().min(1),
  senderToken: z.string().min(1),
  senderAmount: z.string().min(1),
  commitmentExpiry: z.string().min(1),
  commitNonce: z.string().min(1).optional(),
  chainId: z.string().refine(isChainId, "Unsupported chainId").optional(),
});

/**
 * POST /commitment-hash — derive the commitment hash over EVM-real semantics:
 * keccak256(abi.encodePacked(address,address,uint256,address,address,uint256,bytes32,uint256)).
 * Token inputs may be symbols (resolved on the given chain) or addresses.
 * Amounts are uint256 base-unit integer strings; expiry is ISO or unix seconds.
 */
export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { code: "INVALID_JSON", message: "Request body must be valid JSON.", retryable: false },
      { status: 400 }
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        code: "INVALID_PARAM",
        message:
          "signerWallet, signerToken, signerAmount, senderWallet, senderToken, senderAmount and commitmentExpiry are required.",
        details: { issues: parsed.error.issues.map((i) => i.message) },
        retryable: false,
      },
      { status: 400 }
    );
  }

  try {
    const data = parsed.data;
    const chainId = (data.chainId ?? resolveTokenRef(data.senderToken)?.chain ?? "base") as ChainId;

    const signerRef = resolveTokenRef(data.signerToken, chainId);
    const senderRef = resolveTokenRef(data.senderToken, chainId);
    if (!signerRef || !senderRef) {
      return NextResponse.json(
        { code: "UNSUPPORTED_TOKEN", message: "signerToken/senderToken do not resolve to supported tokens.", retryable: false },
        { status: 400 }
      );
    }

    const commitNonce = normalizeCommitNonce(data.commitNonce);
    // Validate expiry parseability early (also done inside computeCommitmentHash).
    expiryToUint256(data.commitmentExpiry);

    const commitmentHash = computeCommitmentHash({
      signerWallet: data.signerWallet,
      signerToken: resolveTokenAddress(chainId, signerRef.symbol),
      signerAmount: data.signerAmount,
      senderWallet: data.senderWallet,
      senderToken: resolveTokenAddress(chainId, senderRef.symbol),
      senderAmount: data.senderAmount,
      commitNonce,
      commitmentExpiry: data.commitmentExpiry,
    });

    return NextResponse.json({
      commitmentHash,
      commitNonce,
      algorithm: "keccak256(abi.encodePacked(address,address,uint256,address,address,uint256,bytes32,uint256)) [EVM]",
    });
  } catch (err) {
    if (err instanceof OrderCryptoError) {
      return NextResponse.json({ code: err.code, message: err.message, retryable: false }, { status: 400 });
    }
    if (err instanceof ChainError) {
      return NextResponse.json({ code: err.code, message: err.message, retryable: err.retryable }, { status: err.status });
    }
    throw err;
  }
}
