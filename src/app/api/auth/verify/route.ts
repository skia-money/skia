/**
 * POST /api/auth/verify — WS-G Phase 1 (server v1.7.0 cut).
 *
 * Verifies a signature over a server-issued challenge and issues a short-lived
 * token (or a session cookie for SIWE). Address is RECOVERED from the EIP-191
 * signature — never asserted. Nonces are single-use; replay is refused.
 *
 *   mode "siwe":  { message, signature }  → session token (+ skia_session cookie)
 *   mode "agent": { challenge, signature } → agent token (Bearer skia_v1...)
 *
 * Identity ≠ settlement: the returned token authenticates the API layer ONLY.
 * It never substitutes for the EIP-712 maker `Order` signature SwapERC20
 * verifies via ecrecover.
 */

import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/server/auth";
import {
  AGENT_TOKEN_TTL_SECONDS,
  AuthError,
  SESSION_TOKEN_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  issueToken,
  verifyAgentChallenge,
  verifySiweSignIn,
} from "@/lib/server/auth-siwe";

interface VerifyBody {
  mode?: unknown;
  message?: unknown;
  challenge?: unknown;
  signature?: unknown;
}

export async function POST(req: NextRequest) {
  let body: VerifyBody;
  try {
    body = (await req.json()) as VerifyBody;
  } catch {
    return errorResponse(400, "INVALID_PARAM", "Body must be JSON.");
  }

  const { mode, signature } = body;
  if (mode !== "siwe" && mode !== "agent") {
    return errorResponse(400, "INVALID_PARAM", 'mode must be "siwe" or "agent".');
  }
  if (typeof signature !== "string" || !/^0x[a-fA-F0-9]{130}$/.test(signature)) {
    return errorResponse(400, "INVALID_PARAM", "signature must be a 65-byte 0x-prefixed hex signature.");
  }

  try {
    const identity =
      mode === "siwe"
        ? await verifySiweSignIn({ message: String(body.message ?? ""), signature })
        : await verifyAgentChallenge({ challenge: String(body.challenge ?? ""), signature });

    const ttl = mode === "siwe" ? SESSION_TOKEN_TTL_SECONDS : AGENT_TOKEN_TTL_SECONDS;
    const { token, expiresAt } = issueToken(identity, ttl);

    const res = NextResponse.json({
      address: identity.address,
      method: identity.method,
      token,
      tokenPrefix: "skia_",
      expiresAt,
      usage: "Authorization: Bearer " + token,
      identityNote:
        "Identity signature only — this token authenticates API calls; it does not authorize settlements, orders, or userops.",
    });
    if (mode === "siwe") {
      res.cookies.set(SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: true,
        maxAge: SESSION_TOKEN_TTL_SECONDS,
        path: "/",
      });
    }
    return res;
  } catch (err) {
    if (err instanceof AuthError) {
      switch (err.code) {
        case "AUTH_MALFORMED_MESSAGE":
        case "AUTH_NONCE_UNKNOWN":
          return errorResponse(400, err.code, err.message);
        case "AUTH_DOMAIN_MISMATCH":
        case "AUTH_MESSAGE_EXPIRED":
        case "AUTH_SIGNATURE_INVALID":
          return errorResponse(401, err.code, err.message);
        case "AUTH_SECRET_UNCONFIGURED":
          return errorResponse(500, err.code, err.message, { retryable: false });
      }
    }
    return errorResponse(400, "AUTH_MALFORMED_MESSAGE", "Verification failed.");
  }
}
