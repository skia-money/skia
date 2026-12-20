/**
 * registry/morpho-collateral/route.ts — GET /api/registry/morpho-collateral:
 * the Morpho collateral read path (Phase 0 credibility gate, PH0-1).
 *
 * Public, read-only, same posture as GET /api/registry: burst rate limit,
 * ETag = attestation.payloadHash, 304 revalidation, honest 429. Reads never
 * gate — there is no execution surface behind this route, so PHASE_GATED
 * does not apply anywhere on it.
 *
 * What this endpoint IS: three live-verified collateral records (wstETH,
 * WETH, USDC on Ethereum mainnet, chainIdNumeric 1) — each source-cited with
 * hash-pinned in-repo artifacts + retrievedAt, volatile venue usage on a 1h
 * SLO with degrade-to-null, payloadHash recomputable via RFC 8785 (JCS).
 * What it is NOT: a signed attestation (signer/signature null — RA-4 open;
 * trust = recompute, not identity), and NOT a settlement fact (Skia settles
 * on testnets in Phase 1; these are venue facts about Morpho mainnet).
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/server/auth";
import { checkRateLimit, rateLimitHeaders } from "@/lib/server/rate-limit";
import {
  MORPHO_COLLATERAL_VERSION,
  buildMorphoCollateralResponse,
} from "@/lib/server/morpho-collateral";

export const dynamic = "force-dynamic";

/** Burst tier mirrors the registry read path ("burst 100/min"). */
const MORPHO_BURST_LIMIT = 100;
const MORPHO_BURST_WINDOW_MS = 60_000;

const querySchema = z.object({
  symbol: z.string().trim().min(1).max(32).optional(),
  chainIdNumeric: z.coerce.number().int().positive().optional(),
});

function clientKey(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  const ip = fwd?.split(",")[0]?.trim();
  return `morpho-collateral:${ip && ip.length > 0 ? ip.toLowerCase() : "anon"}`;
}

export async function GET(req: NextRequest) {
  const rl = checkRateLimit(clientKey(req), MORPHO_BURST_LIMIT, MORPHO_BURST_WINDOW_MS);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Morpho collateral read rate limit exceeded (burst 100/min).", {
      retryable: true,
      headers: { "Retry-After": String(rl.retryAfter) },
    });
  }

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    symbol: url.searchParams.get("symbol") ?? undefined,
    chainIdNumeric: url.searchParams.get("chainIdNumeric") ?? undefined,
  });
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "Morpho collateral query parameters failed validation.", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }

  const response = buildMorphoCollateralResponse({
    symbol: parsed.data.symbol ?? null,
    chainIdNumeric: parsed.data.chainIdNumeric ?? null,
  });
  const etag = `"${response.attestation.payloadHash}"`;
  const headers = {
    ETag: etag,
    "Cache-Control": "public, max-age=60",
    ...rateLimitHeaders(rl),
  };

  const ifNoneMatch = req.headers.get("if-none-match");
  if (
    ifNoneMatch &&
    ifNoneMatch
      .split(",")
      .map((v) => v.trim())
      .some((v) => v === etag || v === "*" || v === `W/${etag}`)
  ) {
    return new NextResponse(null, { status: 304, headers });
  }

  return NextResponse.json(response, {
    status: 200,
    headers: {
      ...headers,
      "X-Morpho-Collateral-Version": MORPHO_COLLATERAL_VERSION,
    },
  });
}
