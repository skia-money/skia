import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/server/auth";
import { ChainError } from "@/lib/server/chain/errors";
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

  // The unguarded version of this block was the production bare-500: the
  // wallet row WAS created (createCustodialWallet captures its own bootstrap
  // failures into bootstrapError), but buildWalletSummary /
  // describeSettlementNetwork read the deployment registry and threw raw
  // (fs ENOENT when deployments/ missed the standalone bundle) — the client
  // got an empty 500 and could not tell whether the wallet existed. Every
  // refusal is now a registry-declared code: typed ChainErrors pass through
  // (DEPLOYMENT_REGISTRY_MISSING 503 when the address source of truth is
  // absent), anything else is the INTERNAL catch-all.
  try {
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
  } catch (err) {
    if (err instanceof ChainError) {
      return errorResponse(err.status, err.code, err.message, { retryable: err.retryable });
    }
    return errorResponse(
      500,
      "INTERNAL",
      `Custodial wallet creation failed: ${(err as Error).message ?? "unknown error"}. The wallet row may have been created — GET the wallets list before retrying.`,
      { retryable: false }
    );
  }
}
