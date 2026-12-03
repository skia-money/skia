import { NextRequest, NextResponse } from "next/server";
import { formatEther } from "viem";
import { chainErrorResponse, requireSmartWallet, sponsoredOpRecorder } from "@/lib/server/smart-wallets";
import { deploySmartWallet, isAccountDeployed } from "@/lib/server/chain/smart-account";

export const dynamic = "force-dynamic";

/**
 * POST /wallets/smart/:address/deploy — deploy the account contract NOW.
 *
 * Normally unnecessary: the first sponsored op carries the initCode and the
 * account deploys itself. This endpoint exists for integrators that want the
 * contract visible on-chain before any token activity (and for the UI's
 * "Deploy" affordance). Gas is sponsored by SkiaPaymaster.
 */
export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ address: string }> }
) {
  const { address } = await ctx.params;
  try {
    const { wallet, salt, ownerPrivateKey } = await requireSmartWallet(_req, address);
    if (await isAccountDeployed(wallet.address)) {
      return NextResponse.json({ deployed: true, note: "already deployed (idempotent no-op)" });
    }
    const result = await deploySmartWallet(
      { account: wallet.address, ownerPrivateKey, accountSalt: salt },
      sponsoredOpRecorder(wallet.id, "deploy")
    );
    return NextResponse.json({
      deployed: true,
      userOpHash: result.userOpHash,
      txHash: result.txHash,
      blockNumber: result.blockNumber,
      gasSponsoredEth: formatEther(result.actualGasCost),
    });
  } catch (err) {
    return chainErrorResponse(err);
  }
}
