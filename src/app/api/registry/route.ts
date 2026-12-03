/**
 * registry/route.ts — GET /api/registry: the Capital State Registry READ PATH.
 *
 * The launch product (operator sequencing decision 2026-11-19: registry
 * read-path FIRST, then Ink, then Robinhood). This route closes the v0.3.0
 * forward contract exactly as specced (R4-20): read-only, public (same
 * posture as layer-info), 200 + attestation envelope, ETag =
 * attestation.payloadHash, X-RateLimit-* headers.
 *
 * Invariants honored here (RFC §6.6 + RA amendments):
 *   - REGISTRY READS NEVER GATE: a gated route appears with
 *     executableNow:false, never as an error. PHASE_GATED (501) lives on
 *     execution paths only — this route NEVER emits it.
 *   - Dormant-chain queries return an empty result with a friendly note —
 *     reads are friendlier than throws. An UNKNOWN chain key is a malformed
 *     INPUT (not a gate) and returns 400 INVALID_PARAM.
 *   - Facts, not advice: the registry carries no recommendation surface;
 *     quotes remain the only executable numbers.
 *
 * Implementation is a thin adapter over src/lib/server/capital-registry.ts
 * (schema v0.1.0, first-test green 29/29 — tool-results/registry-first-test).
 * No DB: the registry is config-as-code; deprecated rows are marked, never
 * removed; (chainId, symbol) keying.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CHAINS } from "@/lib/wallet-types";
import { errorResponse } from "@/lib/server/auth";
import { checkRateLimit, rateLimitHeaders } from "@/lib/server/rate-limit";
import {
  buildRegistryResponse,
  REGISTRY_PHASE_NOW,
  REGISTRY_VERSION,
  type RegistryQuery,
} from "@/lib/server/capital-registry";

export const dynamic = "force-dynamic";

/** Burst tier mirrors the layer-info advertised policy ("burst 100/min"). */
const REGISTRY_BURST_LIMIT = 100;
const REGISTRY_BURST_WINDOW_MS = 60_000;

const querySchema = z.object({
  chainId: z
    .string()
    .optional()
    .refine((v) => v === undefined || v in CHAINS, {
      message: `chainId must be an app-chain key (${Object.keys(CHAINS).join(", ")}). Numeric EIP-155 aliases are an MCP-layer convenience, never a REST contract (R4-26).`,
    }),
  symbol: z.string().trim().min(1).max(32).optional(),
  exposure: z.enum(["USD", "EUR", "BTC", "ETH", "OTHER"]).optional(),
  capitalState: z.enum(["IDLE", "YIELD_ACCRUING", "STAKED", "WRAPPED"]).optional(),
  includeGated: z.enum(["true", "false"]).optional(),
  includeDeprecated: z.enum(["true", "false"]).optional(),
});

function clientKey(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  const ip = fwd?.split(",")[0]?.trim();
  return `registry:${ip && ip.length > 0 ? ip.toLowerCase() : "anon"}`;
}

function boolParam(raw: string | undefined): boolean | undefined {
  return raw === undefined ? undefined : raw === "true";
}

export async function GET(req: NextRequest) {
  // Reads are public but not free: per-IP burst bucket, honest 429.
  const rl = checkRateLimit(clientKey(req), REGISTRY_BURST_LIMIT, REGISTRY_BURST_WINDOW_MS);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Registry read rate limit exceeded (burst 100/min).", {
      retryable: true,
      headers: { "Retry-After": String(rl.retryAfter) },
    });
  }

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    chainId: url.searchParams.get("chainId") ?? undefined,
    symbol: url.searchParams.get("symbol") ?? undefined,
    exposure: url.searchParams.get("exposure") ?? undefined,
    capitalState: url.searchParams.get("capitalState") ?? undefined,
    includeGated: url.searchParams.get("includeGated") ?? undefined,
    includeDeprecated: url.searchParams.get("includeDeprecated") ?? undefined,
  });
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "Registry query parameters failed validation.", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }
  const q = parsed.data;

  const query: RegistryQuery = {
    chainId: q.chainId ?? null,
    symbol: q.symbol ?? null,
    exposure: q.exposure ?? null,
    capitalState: q.capitalState ?? null,
    includeGated: boolParam(q.includeGated) ?? true,
    includeDeprecated: boolParam(q.includeDeprecated) ?? false,
  };

  const response = buildRegistryResponse(query);
  const etag = `"${response.attestation.payloadHash}"`;
  const headers = {
    ETag: etag,
    "Cache-Control": "public, max-age=60",
    ...rateLimitHeaders(rl),
  };

  // R4-20: clients re-validate with If-None-Match; 304 carries no body.
  const ifNoneMatch = req.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch.split(",").map((v) => v.trim()).some((v) => v === etag || v === "*" || v === `W/${etag}`)) {
    return new NextResponse(null, { status: 304, headers });
  }

  return NextResponse.json(response, {
    status: 200,
    headers: {
      ...headers,
      "X-Registry-Version": REGISTRY_VERSION,
      "X-Registry-Phase": String(REGISTRY_PHASE_NOW),
    },
  });
}
