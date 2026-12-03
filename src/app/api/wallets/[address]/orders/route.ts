import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ChainId, TradeRecord } from "@/lib/wallet-types";
import { errorResponse } from "@/lib/server/auth";
import { fromBaseUnits, resolveTokenRef } from "@/lib/server/quote-math";
import { TOKEN_DECIMALS } from "@/lib/wallet-types";
import { explorerUrl } from "@/lib/server/chain/tokens";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ address: string }> }
) {
  const { address } = await ctx.params;
  const wallet = await db.wallet.findUnique({ where: { address } });
  if (!wallet) {
    return errorResponse(404, "WALLET_NOT_FOUND", `No wallet found for address "${address}".`);
  }

  const orders = await db.order.findMany({
    where: { senderWallet: address },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  const trades: TradeRecord[] = orders.map((o) => {
    const chainId = o.chainId as ChainId;
    const sold = resolveTokenRef(o.senderToken, chainId);
    const bought = resolveTokenRef(o.signerToken, chainId);
    return {
      id: o.id,
      txHash: o.txHash,
      chainId,
      soldToken: sold?.symbol ?? o.senderToken,
      soldAmount: fromBaseUnits(o.senderAmount, TOKEN_DECIMALS[sold?.symbol ?? "USDC"]),
      boughtToken: bought?.symbol ?? o.signerToken,
      boughtAmount: fromBaseUnits(o.signerAmount, TOKEN_DECIMALS[bought?.symbol ?? "USDC"]),
      layer: o.layer as "sovereign" | "edge",
      status: "executed",
      timestamp: o.createdAt.toISOString(),
      onChain: o.onChain,
      explorerUrl: o.onChain ? explorerUrl("tx", o.txHash) : null,
    };
  });

  return NextResponse.json({ trades });
}
