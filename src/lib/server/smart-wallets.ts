/**
 * smart-wallets.ts — shared helpers for the /api/wallets/smart/** routes.
 *
 * Auth model is unchanged (bearer = the wallet address, the agentic identity);
 * the smart routes additionally require the row to BE a smart wallet with a
 * custodial owner key (testnet). Sponsorship quota enforcement lives here so
 * every sponsored route shares the exact same policy lane.
 */
import { NextRequest } from "next/server";
import { getAddress } from "viem";
import { db } from "@/lib/db";
import type { Wallet } from "@prisma/client";
import { ChainError } from "@/lib/server/chain/errors";
import { sponsorDailyCapWei } from "@/lib/server/chain/smart-account";
import { forbidden, getBearerAddress, sameAddress, unauthorized } from "@/lib/server/auth";

export interface SmartWalletContext {
  wallet: Wallet;
  salt: bigint;
  ownerPrivateKey: string;
}

/** Bearer-auth + smart-wallet-only guard. Throws ChainError (API-mapped). */
export async function requireSmartWallet(req: NextRequest, address: string): Promise<SmartWalletContext> {
  const bearer = getBearerAddress(req);
  if (!bearer) {
    throw new ChainError(401, "UNAUTHORIZED", "Missing Authorization: Bearer 0x<accountAddress> header.", false);
  }
  if (!sameAddress(bearer, address)) {
    throw new ChainError(403, "FORBIDDEN", "Authenticated agent must equal the smart-wallet address.", false);
  }
  const wallet = await db.wallet.findUnique({ where: { address: getAddress(address) } });
  if (!wallet) {
    throw new ChainError(404, "WALLET_NOT_FOUND", `No wallet found for address "${address}".`, false);
  }
  if (wallet.walletType !== "smart") {
    throw new ChainError(400, "NOT_A_SMART_WALLET", `Wallet ${address} is an EOA wallet — the ERC-4337 routes apply to smart wallets only.`, false);
  }
  if (!wallet.privateKey) {
    throw new ChainError(400, "SMART_WALLET_NOT_CUSTODIAL", "This smart wallet has no server-custodial owner key (testnet-only routes).", false);
  }
  return { wallet, salt: BigInt(wallet.accountSalt ?? "0"), ownerPrivateKey: wallet.privateKey };
}

/** True when the wallet's sponsorship spend today is still under the cap. */
export async function sponsorQuotaOk(walletId: string): Promise<{ ok: boolean; spentWei: bigint; capWei: bigint }> {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const rows = await db.sponsoredOp.findMany({
    where: { walletId, createdAt: { gte: startOfDay }, status: { in: ["executed", "reverted"] } },
    select: { ethSponsored: true },
  });
  const spentWei = rows.reduce((acc, r) => acc + ethToWei(r.ethSponsored), 0n);
  const capWei = sponsorDailyCapWei();
  return { ok: spentWei <= capWei, spentWei, capWei };
}

/** Decimal-ETH string → wei (no float loss). */
export function ethToWei(decimal: string): bigint {
  const [int, frac = ""] = decimal.split(".");
  return BigInt(`${int || "0"}${(frac + "0".repeat(18)).slice(0, 18)}`);
}

/** Build the SponsoredOp recorder bound to a wallet id + purpose. */
export function sponsoredOpRecorder(walletId: string, purpose: string) {
  return async (row: { userOpHash: string; txHash: string; ethSponsored: string; status: string }) => {
    try {
      await db.sponsoredOp.create({
        data: {
          id: `uo_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
          walletId,
          userOpHash: row.userOpHash,
          txHash: row.txHash,
          ethSponsored: row.ethSponsored,
          status: row.status,
          purpose,
        },
      });
    } catch (err) {
      console.error("[smart-wallets] SponsoredOp audit write failed:", (err as Error).message);
    }
  };
}

/** ChainError-aware route wrapper: maps to the API error taxonomy. */
export function chainErrorResponse(err: unknown) {
  if (err instanceof ChainError) {
    return Response.json(
      { code: err.code, message: err.message, retryable: err.retryable },
      { status: err.status }
    );
  }
  console.error("[smart-wallets] unexpected error:", err);
  return Response.json(
    { code: "INTERNAL", message: (err as Error).message ?? "unexpected error", retryable: false },
    { status: 500 }
  );
}
