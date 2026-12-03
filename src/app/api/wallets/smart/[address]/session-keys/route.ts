import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { parseEther, parseUnits } from "viem";
import { db } from "@/lib/db";
import { errorResponse, unauthorized } from "@/lib/server/auth";
import { chainErrorResponse, requireSmartWallet, sponsoredOpRecorder } from "@/lib/server/smart-wallets";
import {
  SESSION_POLICY_SELECTORS,
  setSessionPolicyOnChain,
  type SessionTokenCap,
} from "@/lib/server/chain/smart-account";
import { getNetwork } from "@/lib/server/chain/network";
import { newId } from "@/lib/server/ids";

export const dynamic = "force-dynamic";

const issueSchema = z.object({
  label: z.string().min(1).max(64).optional(),
  expiryHours: z.number().int().min(1).max(24 * 30).optional(), // default 24h
  dailyLimitEth: z.string().regex(/^\d+(\.\d+)?$/, "dailyLimitEth must be a decimal ETH amount").optional(),
  // v4 (P0-3): per-token 24h outflow cap (HUMAN units, applied to EVERY
  // settlement token). The account fails closed without caps, so issuance
  // always binds them. Default: 250.0 per token per 24h.
  dailyTokenLimit: z.string().regex(/^\d+(\.\d+)?$/, "dailyTokenLimit must be a decimal token amount").optional(),
});

/**
 * Session keys: delegated AI-agent keys on the smart wallet.
 *
 * POST /wallets/smart/:address/session-keys — issue a session key:
 *   1. generate a secp256k1 key (returned to the agent — the agent holds it)
 *   2. register the policy ON-CHAIN via an owner-signed sponsored userOp →
 *      SkiaAccount.setSessionPolicy (expiry + 24h native cap + targets =
 *      [SwapERC20, USDC, DAI], selectors = [swap, swapAnySender]) BATCHED
 *      with the v4 P0-3 bounds: setSessionMakers([canonical relayer]) — WHO
 *      may sign orders this key settles — and setSessionTokenCaps(USDC/DAI,
 *      dailyTokenLimit) — HOW MUCH the key may give away per 24h. The key
 *      can TRADE, never drain; the bounds are enforced in
 *      SkiaAccount.validateUserOp (they hold even if a client filter broke).
 *   3. persist the DB row (audit + quota lane)
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ address: string }> }
) {
  const { address } = await ctx.params;
  let body: unknown = {};
  try {
    const text = await req.text();
    if (text) body = JSON.parse(text);
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = issueSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "Invalid session-key request.", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }

  try {
    const { wallet, salt, ownerPrivateKey } = await requireSmartWallet(req, address);
    const expiryHours = parsed.data.expiryHours ?? 24;
    const expiry = Math.floor(Date.now() / 1000) + expiryHours * 3600;
    const dailyLimitEth = parsed.data.dailyLimitEth ?? "0.001";
    const dailyLimitWei = parseEther(dailyLimitEth);
    const dailyTokenLimit = parsed.data.dailyTokenLimit ?? "250";

    // generate the agent-held key
    const { generatePrivateKey, privateKeyToAccount } = await import("viem/accounts");
    const keyPrivate = generatePrivateKey();
    const key = privateKeyToAccount(keyPrivate);

    const net = getNetwork();
    const targets = [net.swapErc20, ...Object.values(net.tokens).map((t) => t.address)];
    // v4 (P0-3): bind a 24h outflow cap for EVERY settlement token (raw units
    // per the token's decimals). The account rejects settlement for tokens
    // without a configured cap — caps here are the minimum viable bound set.
    const tokenCaps: SessionTokenCap[] = Object.values(net.tokens).map((t) => ({
      token: t.address,
      symbol: t.symbol,
      dailyLimitRaw: parseUnits(dailyTokenLimit, t.decimals),
    }));

    // register on-chain first — the chain decides (DB follows on success)
    await setSessionPolicyOnChain(
      {
        account: wallet.address,
        ownerPrivateKey,
        accountSalt: salt,
        keyAddress: key.address,
        expiry,
        dailyLimitWei,
        tokenCaps,
      },
      sponsoredOpRecorder(wallet.id, "session-policy")
    );

    const relayer = net.operationalWallets?.relayer;
    const row = await db.sessionKey.create({
      data: {
        id: newId("sk"),
        walletId: wallet.id,
        address: key.address,
        privateKey: keyPrivate,
        expiry: new Date(expiry * 1000),
        dailyLimit: dailyLimitEth,
        targets: JSON.stringify(targets),
        selectors: JSON.stringify(SESSION_POLICY_SELECTORS.map((s) => s.selector)),
        makers: JSON.stringify(relayer ? [relayer] : []),
        tokenCaps: JSON.stringify(tokenCaps.map((c) => ({ symbol: c.symbol, token: c.token, dailyLimit: dailyTokenLimit, dailyLimitRaw: c.dailyLimitRaw.toString() }))),
      },
    });

    return NextResponse.json(
      {
        id: row.id,
        address: row.address,
        // TESTNET CUSTODIAL: the key material is returned to the agent and
        // stored server-side (dev storage only).
        privateKey: keyPrivate,
        expiry: row.expiry.toISOString(),
        dailyLimit: row.dailyLimit,
        dailyTokenLimit,
        policy: {
          targets,
          selectors: SESSION_POLICY_SELECTORS,
          makers: relayer ? [relayer] : [],
          tokenCaps: tokenCaps.map((c) => ({ symbol: c.symbol, dailyLimit: dailyTokenLimit })),
          note: "Session keys may only trade via Skia's relayer-priced RFQ (swap + swapAnySender). Token/ETH transfers are NOT allowlisted; native value is capped by dailyLimitEth, token outflow by dailyTokenLimit per token, and orders may ONLY come from the allowlisted maker — bounds enforced in SkiaAccount.validateUserOp (v4 canonical pin: setSessionMakers + setSessionTokenCaps + native cap, on-chain). GENERATION CAVEAT (v0.4.5, honest): deployed fleet factories are v3-generation — v3 accounts enforce SHAPE-ONLY (target+selector, no maker/token-cap checks) until the REQUIRED v4 repin wave lands chain-by-chain; on v3 the relayer-only property holds via ops composition (ops built from server quotes), not on-chain. Known v1.5 limitations (docs/session-key-architecture.md): setSessionPolicy only ever sets rows true (re-grant with a tighter list silently retains old scope — revoke instead), and budget is charged at validation with no postOp refund (failed swaps burn cap).",
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return chainErrorResponse(err);
  }
}

/** GET /wallets/smart/:address/session-keys — list active session keys. */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ address: string }> }
) {
  const { address } = await ctx.params;
  try {
    const bearer = req.headers.get("authorization");
    if (!bearer) return unauthorized();
    const { wallet } = await requireSmartWallet(req, address);
    const rows = await db.sessionKey.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({
      sessionKeys: rows.map((r) => ({
        id: r.id,
        address: r.address,
        expiry: r.expiry.toISOString(),
        dailyLimit: r.dailyLimit,
        revoked: r.revoked,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return chainErrorResponse(err);
  }
}
