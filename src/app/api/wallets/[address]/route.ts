import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/server/auth";
import { buildWalletSummary, findWalletByAddress } from "@/lib/server/wallet-service";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ address: string }> }
) {
  const { address } = await ctx.params;
  const wallet = await findWalletByAddress(address);
  if (!wallet) {
    return errorResponse(404, "WALLET_NOT_FOUND", `No wallet found for address "${address}".`);
  }
  return NextResponse.json(await buildWalletSummary(wallet));
}
