import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { errorResponse } from "@/lib/server/auth";
import { chainErrorResponse, requireSmartWallet, sponsoredOpRecorder } from "@/lib/server/smart-wallets";
import { ChainError } from "@/lib/server/chain/errors";
import { revokeSessionKeyOnChain } from "@/lib/server/chain/smart-account";

export const dynamic = "force-dynamic";

/**
 * DELETE /wallets/smart/:address/session-keys/:id — revoke an AI-agent
 * session key. The on-chain policy (SkiaAccount.sessionPolicies[key].expiry)
 * is zeroed via an owner-signed sponsored userOp — revocation takes effect at
 * the EntryPoint itself, not just in our DB — then the row is marked revoked.
 */
export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ address: string; id: string }> }
) {
  const { address, id } = await ctx.params;
  try {
    const { wallet, salt, ownerPrivateKey } = await requireSmartWallet(req, address);
    const row = await db.sessionKey.findUnique({ where: { id } });
    if (!row || row.walletId !== wallet.id) {
      return errorResponse(404, "SESSION_KEY_NOT_FOUND", `No session key "${id}" on this wallet.`);
    }
    if (row.revoked) {
      return NextResponse.json({ revoked: true, note: "already revoked" });
    }

    const deployed = await (await import("@/lib/server/chain/smart-account")).isAccountDeployed(wallet.address);
    if (deployed) {
      await revokeSessionKeyOnChain(
        { account: wallet.address, ownerPrivateKey, accountSalt: salt, keyAddress: row.address },
        sponsoredOpRecorder(wallet.id, "session-policy")
      );
    }

    await db.sessionKey.update({ where: { id: row.id }, data: { revoked: true } });
    return NextResponse.json({ revoked: true, id: row.id, address: row.address });
  } catch (err) {
    if (err instanceof ChainError) {
      return Response.json({ code: err.code, message: err.message, retryable: err.retryable }, { status: err.status });
    }
    return chainErrorResponse(err);
  }
}
