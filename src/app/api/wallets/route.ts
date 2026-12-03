import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/server/auth";
import { buildWalletSummary, createCustodialWallet, describeSettlementNetwork } from "@/lib/server/wallet-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  label: z.string().min(1).max(64).optional(),
});

/**
 * POST /wallets — create a TESTNET CUSTODIAL wallet.
 *
 * The server generates a REAL secp256k1 keypair and stores it on the Wallet
 * row (dev storage — never for mainnet value). The backed chain is funded
 * for real: the relayer sends gas + test USDC/DAI, and every subsequent
 * balance read comes from the chain (SQLite keeps the audit trail).
 */
export async function POST(req: NextRequest) {
  let body: unknown = {};
  try {
    const text = await req.text();
    if (text) body = JSON.parse(text);
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "label must be a short string if provided.");
  }

  const { wallet, bootstrapError } = await createCustodialWallet(parsed.data.label);
  const summary = await buildWalletSummary(wallet);
  return NextResponse.json(
    {
      ...summary,
      // Surfaced for observability; the wallet is still fully usable via DB
      // seeds + a later successful faucet tap.
      chainBootstrapError: bootstrapError,
      settlementNetworkDescription: describeSettlementNetwork(),
    },
    { status: 201 }
  );
}
