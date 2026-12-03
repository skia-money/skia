import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { ChainId, CHAIN_IDS, CHAINS } from "@/lib/wallet-types";
import { errorResponse } from "@/lib/server/auth";
import { cooldownOk } from "@/lib/server/rate-limit";
import { formatDecimal, isChainId } from "@/lib/server/quote-math";
import { buildWalletSummary, findWalletByAddress } from "@/lib/server/wallet-service";
import { BACKED_CHAIN, isChainBacked } from "@/lib/server/chain/network";
import { onChainFaucet, ensureUserGas } from "@/lib/server/chain/provisioning";
import { ChainError } from "@/lib/server/chain/errors";

export const dynamic = "force-dynamic";

const FAUCET_AMOUNTS = { USDC: 250, USDT: 250 } as const;
const FAUCET_COOLDOWN_MS = 30_000;

const schema = z.object({
  chain: z.string().refine(isChainId, "Unsupported chainId").optional(),
});

/**
 * POST /wallets/[address]/faucet — dual mode:
 *   - custodial wallet on the BACKED chain: REAL on-chain funds. The relayer
 *     ensures its own inventory (self-faucet on the mocks) and transfers test
 *     USDC + DAI to the wallet. Balances are then read back from the chain.
 *   - everything else (legacy wallets, non-backed chains): the DB faucet
 *     (simulated), clearly labeled in the response.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ address: string }> }
) {
  const { address } = await ctx.params;
  const wallet = await findWalletByAddress(address);
  if (!wallet) {
    return errorResponse(404, "WALLET_NOT_FOUND", `No wallet found for address "${address}".`);
  }

  const cooldown = cooldownOk(`faucet:${wallet.id}`, FAUCET_COOLDOWN_MS);
  if (!cooldown.ok) {
    return errorResponse(
      429,
      "FAUCET_COOLDOWN",
      `Faucet is limited to once per 30s per wallet. Try again in ${cooldown.retryAfter}s.`,
      { retryable: true, headers: { "Retry-After": String(cooldown.retryAfter) } }
    );
  }

  let body: unknown = {};
  try {
    const text = await req.text();
    if (text) body = JSON.parse(text);
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    // Derived from the live map, never a hardcoded list (the old one silently
    // missing polygon). Dormant keys are named-and-shamed in the same message.
    const live = CHAIN_IDS.filter((c) => CHAINS[c].status === "live").join(" | ");
    const dormant = CHAIN_IDS.filter((c) => CHAINS[c].status === "dormant").join(" | ");
    return errorResponse(
      400,
      "INVALID_PARAM",
      `chain must be one of: ${live}. (${dormant} are DORMANT in Phase 1 — no deployment, not tested.)`,
      { details: { liveChains: CHAIN_IDS.filter((c) => CHAINS[c].status === "live"), dormantChains: CHAIN_IDS.filter((c) => CHAINS[c].status === "dormant") } }
    );
  }
  const chain = (parsed.data.chain ?? "base") as ChainId;

  // ---- ON-CHAIN MODE: custodial wallet on the backed chain ----
  if (wallet.custody === "server-custodial" && isChainBacked(chain)) {
    try {
      // Gas self-heal FIRST: a wallet created during a sponsor-dry window
      // holds tokens it can never spend on settlement without native gas.
      let gasTopUp: { toppedUp: boolean; txHash?: string; grantWei: string } | null = null;
      try {
        gasTopUp = await ensureUserGas(wallet.address);
      } catch (gasErr) {
        if (gasErr instanceof ChainError) throw gasErr;
        // gas leg failure must not block the token grants — same best-effort
        // posture as bootstrapOnChainWallet (faucet button can retry later)
        gasTopUp = null;
      }
      const { grants } = await onChainFaucet(wallet.address);
      const refreshed = await db.wallet.findUnique({
        where: { id: wallet.id },
        include: { balances: true },
      });
      const summary = await buildWalletSummary(refreshed!);
      return NextResponse.json({
        address: wallet.address,
        chain,
        mode: "on-chain" as const,
        network: BACKED_CHAIN,
        gasTopUp,
        fauceted: grants.map((g) => g.symbol),
        amounts: Object.fromEntries(grants.map((g) => [g.symbol, g.amount])),
        transactions: grants.map((g) => ({ symbol: g.symbol, txHash: g.txHash })),
        balances: summary.balances,
        totalUsd: summary.totalUsd,
      });
    } catch (err) {
      if (err instanceof ChainError) {
        return errorResponse(err.status, err.code, err.message, { retryable: err.retryable });
      }
      // DEV-MODE GRACEFUL DEGRADATION: when the ACTIVE network is the local
      // dev chain (local-anvil) and it is UNREACHABLE (node not running),
      // fall through to the simulated DB faucet instead of a bare 500 — the
      // UI already shows the honest "CHAIN OFFLINE — settles on local-anvil"
      // banner, so simulated funds carry the same honesty as the swap lane.
      // NEVER degrade on real public networks: relayer/chain failures there
      // must fail loudly, not mint fake money.
      const activeNetwork = process.env.SKIA_EVM_NETWORK ?? "local-anvil";
      const chainUnreachable =
        err instanceof Error &&
        /fetch failed|ECONNREFUSED|ENOTFOUND|etimedout|timeout|HTTP request failed|Invalid URL/i.test(
          `${err.message} ${(err as { cause?: Error }).cause?.message ?? ""}`
        );
      if (activeNetwork === "local-anvil" && chainUnreachable) {
        // fall through to the simulated lane below
      } else {
        throw err;
      }
    }
  }

  // ---- SIMULATED MODE (legacy wallets / non-backed chains) ----
  for (const [token, amount] of Object.entries(FAUCET_AMOUNTS)) {
    const row = await db.balance.findUnique({
      where: { walletId_chain_token: { walletId: wallet.id, chain, token } },
    });
    if (row) {
      await db.balance.update({
        where: { id: row.id },
        data: { amount: formatDecimal(parseFloat(row.amount) + amount) },
      });
    } else {
      await db.balance.create({
        data: { walletId: wallet.id, chain, token, amount: String(amount) },
      });
    }
  }

  const refreshed = await db.wallet.findUnique({
    where: { id: wallet.id },
    include: { balances: true },
  });
  const summary = await buildWalletSummary(refreshed!);
  return NextResponse.json({
    address: wallet.address,
    chain,
    mode: "simulated" as const,
    fauceted: Object.keys(FAUCET_AMOUNTS),
    amounts: FAUCET_AMOUNTS,
    balances: summary.balances,
    totalUsd: summary.totalUsd,
  });
}
