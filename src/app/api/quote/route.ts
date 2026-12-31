import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  ChainId,
  QuoteError,
  SERVER_REVENUE_WALLET,
  SUPPORTED_TOKENS,
  X402PaymentRequest,
  X402_PRICES,
  tokenAddress,
} from "@/lib/wallet-types";
import { errorResponse, authenticateRequest, unauthorized } from "@/lib/server/auth";
import { checkRateLimit, rateLimitHeaders } from "@/lib/server/rate-limit";
import { isChainId, isValidDecimalAmount, resolveTokenInput } from "@/lib/server/quote-math";
import { porosSymbolsFor } from "@/lib/server/poros/router";
import {
  bumpTierAfterPaidQuote,
  issueQuote,
  resolveQuoteTier,
} from "@/lib/server/quote-service";
import { ChainError } from "@/lib/server/chain/errors";
import { newId } from "@/lib/server/ids";
import type { Payment } from "@prisma/client";

/** issueQuote throws ChainError for chain-side failures — map into the Error taxonomy. */
async function issueQuoteMapped(params: Parameters<typeof issueQuote>[0]) {
  try {
    return await issueQuote(params);
  } catch (err) {
    if (err instanceof ChainError) {
      throw Object.assign(new Error(err.message), { chainError: err });
    }
    throw err;
  }
}

export const dynamic = "force-dynamic";

const QUOTE_WINDOW_MS = 60_000;
const QUOTE_BURST_LIMIT = 100;
const PAYMENT_TTL_MS = 10 * 60_000;

const quoteRequestSchema = z.object({
  chainId: z.string().refine(isChainId, "Unsupported chainId"),
  tokenIn: z.string().min(1),
  tokenOut: z.string().min(1),
  amountIn: z.string().min(1),
  expiry: z.string().optional(),
});

interface ParsedQuoteInput {
  chainId: ChainId;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  expiry?: string;
}

/** Resolve a quote-plane token: the stable set first, then the Poros venue
 *  tokens for the chain (e.g. WETH on unichain). Null = not quotable here. */
function resolveQuoteToken(input: string, chainId: ChainId): string | null {
  const stable = resolveTokenInput(input);
  if (stable) return stable;
  const upper = input.toUpperCase();
  if (porosSymbolsFor(chainId).includes(upper)) return upper;
  return null;
}

function validateQuoteInput(
  raw: z.infer<typeof quoteRequestSchema>
): { ok: true; value: ParsedQuoteInput } | { ok: false; response: NextResponse<QuoteError> } {
  const chainId = raw.chainId as ChainId;
  const tokenIn = resolveQuoteToken(raw.tokenIn, chainId);
  const tokenOut = resolveQuoteToken(raw.tokenOut, chainId);
  if (!tokenIn) {
    return {
      ok: false,
      response: errorResponse(400, "UNSUPPORTED_TOKEN", `tokenIn "${raw.tokenIn}" is not quotable on ${chainId}.`, {
        details: {
          supportedTokens: [...SUPPORTED_TOKENS],
          ...(porosSymbolsFor(chainId).length > 0
            ? { porosVenueTokens: porosSymbolsFor(chainId) }
            : {}),
        },
      }),
    };
  }
  if (!tokenOut) {
    return {
      ok: false,
      response: errorResponse(400, "UNSUPPORTED_TOKEN", `tokenOut "${raw.tokenOut}" is not quotable on ${chainId}.`, {
        details: {
          supportedTokens: [...SUPPORTED_TOKENS],
          ...(porosSymbolsFor(chainId).length > 0
            ? { porosVenueTokens: porosSymbolsFor(chainId) }
            : {}),
        },
      }),
    };
  }
  if (tokenIn === tokenOut) {
    return {
      ok: false,
      response: errorResponse(400, "SAME_TOKEN", "tokenIn and tokenOut must differ."),
    };
  }
  // SP-05 (notional hygiene): the caller's amount string is validated against
  // the shared integer-law predicate (quote-math.isValidDecimalAmount — the
  // SAME predicate the SDK and both MCP surfaces run) and forwarded TRIMMED
  // but BYTE-EXACT. The Number() float round-trip that used to live here
  // silently rewrote amounts ("1e5" → "100000", "100.500" → "100.5") and
  // normalized values ≥ 1e21 to SCIENTIFIC NOTATION ("1e+21"), which
  // toBaseUnits then mangled by stripping non-digits — a 1e21 quote priced as
  // 121 atomic units; "1e-7" became 17 USDC. Precise decimals were truncated
  // ("10.000000000000000001" → "10") before the quote row, the signed order
  // or the venue execution ever saw them. No float touches the wire.
  const amountIn = raw.amountIn.trim();
  if (!isValidDecimalAmount(amountIn)) {
    return {
      ok: false,
      response: errorResponse(400, "INVALID_AMOUNT", 'amountIn must be a positive decimal string (digits, optional fraction — e.g. "100", "0.0001").'),
    };
  }
  return {
    ok: true,
    value: {
      chainId,
      tokenIn,
      tokenOut,
      amountIn,
      expiry: raw.expiry,
    },
  };
}

function clientKey(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-tor-circuit-id") ||
    "local"
  );
}

/** GET /quote — Sovereign layer, free (Tor recommended). */
export async function GET(req: NextRequest) {
  const rl = checkRateLimit(`sovereign-quote:${clientKey(req)}`, QUOTE_BURST_LIMIT, QUOTE_WINDOW_MS);
  const headers = rateLimitHeaders(rl);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Sovereign-layer throttle exceeded (per-Tor-circuit). Retry after the window resets.", {
      retryable: true,
      headers: { ...headers, "Retry-After": String(rl.retryAfter) },
    });
  }

  const raw = {
    chainId: req.nextUrl.searchParams.get("chainId") ?? "",
    tokenIn: req.nextUrl.searchParams.get("tokenIn") ?? "",
    tokenOut: req.nextUrl.searchParams.get("tokenOut") ?? "",
    amountIn: req.nextUrl.searchParams.get("amountIn") ?? "",
  };
  const missing = (Object.keys(raw) as (keyof typeof raw)[]).filter((k) => !raw[k]);
  if (missing.length > 0) {
    return errorResponse(400, "MISSING_PARAM", `Missing required query parameter(s): ${missing.join(", ")}.`, {
      headers,
    });
  }
  const parsed = quoteRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", parsed.error.issues[0]?.message ?? "Invalid query parameters.", {
      headers,
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }
  const checked = validateQuoteInput(parsed.data);
  if (!checked.ok) return checked.response;

  const bearer = authenticateRequest(req)?.address ?? null;
  const tier = await resolveQuoteTier(bearer);
  try {
    const { response } = await issueQuoteMapped({
      chainId: checked.value.chainId,
      tokenIn: checked.value.tokenIn,
      tokenOut: checked.value.tokenOut,
      amountIn: checked.value.amountIn,
      layer: "sovereign",
      tier,
      walletAddress: bearer ?? undefined,
      requestedExpiry: checked.value.expiry,
    });
    return NextResponse.json(response, { headers });
  } catch (err) {
    const chain = (err as { chainError?: ChainError }).chainError;
    if (chain) return errorResponse(chain.status, chain.code, chain.message, { retryable: chain.retryable, headers });
    throw err;
  }
}

/** POST /quote — Edge layer, x402 paid, correlated to the authenticated signer. */
export async function POST(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`edge-quote:${bearer.toLowerCase()}`, QUOTE_BURST_LIMIT, QUOTE_WINDOW_MS);
  const headers = rateLimitHeaders(rl);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Edge-layer burst limit exceeded (100/min).", {
      retryable: true,
      headers: { ...headers, "Retry-After": String(rl.retryAfter) },
    });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.", { headers });
  }
  const parsed = quoteRequestSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", parsed.error.issues[0]?.message ?? "Invalid QuoteRequest.", {
      headers,
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }
  const checked = validateQuoteInput(parsed.data);
  if (!checked.ok) return checked.response;

  const payment = await findConsumablePayment(bearer);
  if (!payment) {
    const created = await createPendingQuotePayment(bearer);
    const request: X402PaymentRequest = {
      x402Version: 1,
      scheme: "erc20",
      network: "base",
      payTo: SERVER_REVENUE_WALLET,
      asset: { tokenAddress: created.tokenAddress, symbol: created.symbol, decimals: 6 },
      amount: created.amount,
      paymentId: created.id,
      purpose: "quote",
      memo: `Edge-layer quote ${checked.value.amountIn} ${checked.value.tokenIn} → ${checked.value.tokenOut} on ${checked.value.chainId}`,
    };
    const encoded = Buffer.from(JSON.stringify(request), "utf8").toString("base64");
    return errorResponse(
      402,
      "PAYMENT_REQUIRED",
      "x402 payment required for edge-layer quotes. Settle the X-Payment-Request, then resubmit the identical request under the same signer (payment is correlated server-side, not attached to the retry).",
      {
        retryable: true,
        headers: { ...headers, "X-Payment-Request": encoded },
        details: { x402: request },
      }
    );
  }

  await db.payment.update({ where: { id: payment.id }, data: { consumedAt: new Date() } });
  const tier = await resolveQuoteTier(bearer);
  let issued;
  try {
    issued = await issueQuoteMapped({
      chainId: checked.value.chainId,
      tokenIn: checked.value.tokenIn,
      tokenOut: checked.value.tokenOut,
      amountIn: checked.value.amountIn,
      layer: "edge",
      tier,
      walletAddress: bearer,
      paymentId: payment.id,
      requestedExpiry: checked.value.expiry,
    });
  } catch (err) {
    const chain = (err as { chainError?: ChainError }).chainError;
    if (chain) return errorResponse(chain.status, chain.code, chain.message, { retryable: chain.retryable, headers });
    throw err;
  }
  const { response, usdIn } = issued;
  await bumpTierAfterPaidQuote(bearer, usdIn);

  const paymentVerification = {
    paymentId: payment.id,
    payer: payment.payer,
    amount: payment.amount,
    currency: { tokenAddress: payment.tokenAddress, symbol: payment.symbol },
    status: "confirmed" as const,
    timestamp: (payment.confirmedAt ?? payment.createdAt).toISOString(),
    validatedAgainstSupportedTokens: (SUPPORTED_TOKENS as readonly string[]).includes(payment.symbol),
  };
  return NextResponse.json({ quote: response, payment: paymentVerification }, { headers });
}

function findConsumablePayment(payer: string): Promise<Payment | null> {
  return db.payment.findFirst({
    where: {
      payer,
      purpose: "quote",
      status: "confirmed",
      consumedAt: null,
      createdAt: { gt: new Date(Date.now() - PAYMENT_TTL_MS) },
    },
    orderBy: { createdAt: "asc" },
  });
}

function createPendingQuotePayment(payer: string) {
  const usdc = tokenAddress("base", "USDC");
  return db.payment.create({
    data: {
      id: newId("pay"),
      payer,
      amount: X402_PRICES.quote,
      tokenAddress: usdc,
      symbol: "USDC",
      status: "pending",
      purpose: "quote",
    },
  });
}
