/**
 * POST /api/auth/challenge — WS-G Phase 1 (server v1.7.0 cut).
 *
 * Issues a single-use, TTL'd challenge for one of two modes:
 *   - mode "siwe":  returns a server-built EIP-4361 message for the hosted UI
 *     (wallet signs the exact text; identity signature ONLY — no authorization).
 *   - mode "agent": returns a plain challenge text for API agents
 *     (sign with personal_sign / EIP-191; address is RECOVERED at /verify).
 *
 * Reads never gate; this surface is additive. Error codes live in the
 * registry (AUTH_*); the legacy bearer path is untouched.
 */

import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/server/auth";
import {
  AGENT_TOKEN_TTL_SECONDS,
  AuthError,
  SESSION_TOKEN_TTL_SECONDS,
  issueChallenge,
} from "@/lib/server/auth-siwe";

interface ChallengeBody {
  address?: unknown;
  mode?: unknown;
}

function requestDomain(req: NextRequest): { domain: string; origin: string } {
  const host = req.headers.get("host") ?? "";
  const proto = req.headers.get("x-forwarded-proto") ?? "https";
  if (!/^[a-zA-Z0-9.\-:]+$/.test(host) || host.length === 0) {
    throw new AuthError("AUTH_MALFORMED_MESSAGE", "Request Host header is missing or malformed.");
  }
  return { domain: host, origin: `${proto}://${host}` };
}

export async function POST(req: NextRequest) {
  let body: ChallengeBody;
  try {
    body = (await req.json()) as ChallengeBody;
  } catch {
    return errorResponse(400, "INVALID_PARAM", 'Body must be JSON: { address, mode: "siwe" | "agent" }.');
  }

  const { address, mode } = body;
  if (typeof address !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(address)) {
    return errorResponse(400, "INVALID_PARAM", "address must be a 0x-prefixed 20-byte hex address.");
  }
  if (mode !== "siwe" && mode !== "agent") {
    return errorResponse(400, "INVALID_PARAM", 'mode must be "siwe" or "agent".');
  }

  try {
    const { domain, origin } = requestDomain(req);
    const issued = issueChallenge({ mode, address, domain, origin });
    return NextResponse.json({
      mode,
      address,
      nonce: issued.nonce,
      issuedAt: issued.issuedAt,
      expiresAt: issued.expiresAt,
      message: issued.message,
      signInstruction:
        mode === "siwe"
          ? 'Sign the exact `message` text with personal_sign (EIP-191), then POST { mode: "siwe", message, signature } to /api/auth/verify.'
          : 'Sign the exact `message` text with personal_sign (EIP-191), then POST { mode: "agent", challenge: message, signature } to /api/auth/verify.',
      tokenTtlSeconds: mode === "siwe" ? SESSION_TOKEN_TTL_SECONDS : AGENT_TOKEN_TTL_SECONDS,
    });
  } catch (err) {
    if (err instanceof AuthError && err.code === "AUTH_MALFORMED_MESSAGE") {
      return errorResponse(400, "INVALID_PARAM", err.message);
    }
    return errorResponse(500, "AUTH_NOT_CONFIGURED", "Challenge issuance failed.", { retryable: true });
  }
}
