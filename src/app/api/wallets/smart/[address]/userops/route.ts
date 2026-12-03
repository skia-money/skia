import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { formatEther, getAddress } from "viem";
import { errorResponse } from "@/lib/server/auth";
import {
  chainErrorResponse,
  requireSmartWallet,
  sponsorQuotaOk,
  sponsoredOpRecorder,
} from "@/lib/server/smart-wallets";
import { ChainError } from "@/lib/server/chain/errors";
import { executeCalls, type RawCall } from "@/lib/server/chain/smart-account";

export const dynamic = "force-dynamic";

const callSchema = z.object({
  to: z.string().regex(/^0x[a-fA-F0-9]{40}$/, "to must be an address"),
  value: z.string().regex(/^\d+$/, "value must be a wei string").optional(),
  data: z.string().regex(/^0x[a-fA-F0-9]*$/, "data must be hex").optional(),
});

const userOpSchema = z.object({
  calls: z.array(callSchema).min(1).max(8),
  purpose: z.enum(["raw", "approve", "transfer", "contract"]).optional(),
});

/**
 * POST /wallets/smart/:address/userops — the GENERIC AGENTIC PRIMITIVE (Step 3):
 * submit arbitrary calls as ONE gasless (SkiaPaymaster-sponsored) UserOperation
 * batched through the canonical EntryPoint v0.7.
 *
 * Two hard lanes bound the risk:
 *   - GAS: the daily sponsor quota (SponsoredOp ledger) — Skia pays, capped.
 *   - VALUE: native value flows through the owner's account policy; agents
 *     holding only session keys cannot call this endpoint's arbitrary calls —
 *     the on-chain allowlist rejects anything off-policy.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ address: string }> }
) {
  const { address } = await ctx.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = userOpSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "UserOpRequest requires `calls` (1..8 of {to, value?, data?}).", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }

  try {
    const { wallet, salt, ownerPrivateKey } = await requireSmartWallet(req, address);

    // Sponsorship quota gate — Skia pays the gas, up to the daily cap.
    const quota = await sponsorQuotaOk(wallet.id);
    if (!quota.ok) {
      throw new ChainError(
        429,
        "SPONSOR_QUOTA_EXCEEDED",
        `Daily gas sponsorship quota exceeded (spent ${formatEther(quota.spentWei)} of ${formatEther(quota.capWei)} ETH). Resets at 00:00 UTC.`,
        false
      );
    }

    const calls: RawCall[] = parsed.data.calls.map((c) => ({
      to: getAddress(c.to),
      value: c.value,
      data: (c.data ?? "0x") as `0x${string}`,
    }));

    const result = await executeCalls(
      { account: wallet.address, ownerPrivateKey, accountSalt: salt, calls },
      sponsoredOpRecorder(wallet.id, parsed.data.purpose ?? "raw")
    );

    return NextResponse.json({
      userOpHash: result.userOpHash,
      txHash: result.txHash,
      blockNumber: result.blockNumber,
      success: result.success,
      gasSponsoredEth: formatEther(result.actualGasCost),
      calls,
    });
  } catch (err) {
    return chainErrorResponse(err);
  }
}
