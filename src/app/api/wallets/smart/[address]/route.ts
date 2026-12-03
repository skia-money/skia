import { NextRequest, NextResponse } from "next/server";
import { formatEther } from "viem";
import { db } from "@/lib/db";
import { buildWalletSummary, findWalletByAddress } from "@/lib/server/wallet-service";
import { errorResponse } from "@/lib/server/auth";
import { chainErrorResponse, sponsorQuotaOk } from "@/lib/server/smart-wallets";
import {
  isAccountDeployed,
  paymasterDepositWei,
  totalSponsoredOnChain,
  sponsorDailyCapWei,
} from "@/lib/server/chain/smart-account";
import { erc4337Info } from "@/lib/server/chain/network";

export const dynamic = "force-dynamic";

/**
 * GET /wallets/smart/:address — live ERC-4337 status for a smart wallet:
 * deployment state, session keys, and the wallet's sponsorship ledger
 * (off-chain quota + on-chain SkiaPaymaster telemetry).
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ address: string }> }
) {
  const { address } = await ctx.params;
  const walletRow = await findWalletByAddress(address);
  if (!walletRow) {
    return errorResponse(404, "WALLET_NOT_FOUND", `No wallet found for address "${address}".`);
  }
  if (walletRow.walletType !== "smart") {
    return errorResponse(400, "NOT_A_SMART_WALLET", `Wallet ${address} is not a smart wallet.`);
  }

  try {
    const info = erc4337Info();
    const [deployed, sponsoredOnChain, pmDeposit, quota] = await Promise.all([
      isAccountDeployed(walletRow.address).catch(() => false),
      totalSponsoredOnChain(walletRow.address).catch(() => 0n),
      paymasterDepositWei().catch(() => 0n),
      sponsorQuotaOk(walletRow.id),
    ]);
    const [sessionKeys, sponsoredOps] = await Promise.all([
      db.sessionKey.findMany({
        where: { walletId: walletRow.id, revoked: false },
        orderBy: { createdAt: "desc" },
      }),
      db.sponsoredOp.findMany({
        where: { walletId: walletRow.id },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
    ]);

    const summary = await buildWalletSummary(walletRow);
    return NextResponse.json({
      ...summary,
      smartAccount: {
        ...summary.smartAccount,
        kind: "erc-4337" as const,
        deployed,
        entryPoint: info.entryPoint.address,
        entryPointKind: info.entryPoint.kind,
        accountFactory: info.accountFactory.address,
        paymaster: info.paymaster.address,
        accountSalt: walletRow.accountSalt ?? "0",
        sessionKeys: sessionKeys.map((k) => ({
          id: k.id,
          address: k.address,
          expiry: k.expiry.toISOString(),
          dailyLimit: k.dailyLimit,
          revoked: k.revoked,
        })),
      },
      sponsorship: {
        paymasterDepositEth: formatEther(pmDeposit),
        walletSponsoredOnChainEth: formatEther(sponsoredOnChain),
        walletSponsoredTodayEth: formatEther(quota.spentWei),
        dailyCapEth: formatEther(quota.capWei),
        recentOps: sponsoredOps.map((o) => ({
          id: o.id,
          purpose: o.purpose,
          status: o.status,
          ethSponsored: o.ethSponsored,
          txHash: o.txHash,
          createdAt: o.createdAt.toISOString(),
        })),
      },
    });
  } catch (err) {
    return chainErrorResponse(err);
  }
}
