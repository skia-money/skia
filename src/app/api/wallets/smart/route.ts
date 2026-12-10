import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/server/auth";
import { ChainError } from "@/lib/server/chain/errors";
import { buildWalletSummary, createSmartWallet, describeSettlementNetwork } from "@/lib/server/wallet-service";
import { erc4337Info } from "@/lib/server/chain/network";

export const dynamic = "force-dynamic";

const schema = z.object({
  label: z.string().min(1).max(64).optional(),
});

/**
 * POST /wallets/smart — create a server-custodial ERC-4337 SMART WALLET (Step 3).
 *
 * The owner key is a real secp256k1 keypair (testnet custodial; it remains the
 * permanent EOA sovereignty escape hatch). The account ADDRESS is computed
 * COUNTERFACTUALLY from SkiaAccountFactory — CREATE2 over (owner, salt,
 * canonical EntryPoint) — identical on every chain, zero gas, before any
 * deployment. Test funds land at the counterfactual address immediately; the
 * account contract deploys lazily with the first sponsored UserOperation.
 *
 * Gas: ops are sponsored by SkiaPaymaster (Skia-owned sponsorship policy).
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

  try {
    const { wallet, bootstrapError, counterfactualAddress } = await createSmartWallet(parsed.data.label);
    const summary = await buildWalletSummary(wallet);
    const info = erc4337Info();
    return NextResponse.json(
      {
        ...summary,
        counterfactualAddress,
        accountSalt: wallet.accountSalt,
        erc4337: {
          entryPoint: info.entryPoint.address,
          entryPointKind: info.entryPoint.kind,
          accountFactory: info.accountFactory.address,
          paymaster: info.paymaster.address,
          addressFormula: info.accountFactory.accountAddressFormula,
        },
        chainBootstrapError: bootstrapError,
        settlementNetworkDescription: describeSettlementNetwork(),
      },
      { status: 201 }
    );
  } catch (err) {
    // Typed failures keep their registry-declared code (the loader's
    // DEPLOYMENT_REGISTRY_MISSING used to be collapsed into a generic 503
    // with the raw ENOENT as the message — loud, but code-less). Only
    // untyped faults fall through to the SMART_* mapping.
    if (err instanceof ChainError) {
      return errorResponse(err.status, err.code, err.message, { retryable: err.retryable });
    }
    const message = (err as Error).message ?? "smart wallet creation failed";
    const code = String(message).includes("erc4337") ? "SMART_STACK_NOT_DEPLOYED" : "SMART_WALLET_CREATE_FAILED";
    return errorResponse(503, code, message, { retryable: true });
  }
}
