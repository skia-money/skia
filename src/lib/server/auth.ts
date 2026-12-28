import { NextRequest, NextResponse } from "next/server";
import type { QuoteError } from "@/lib/wallet-types";
import { verifyToken } from "@/lib/server/auth-siwe";

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

function isLegacyBearerEnabled(): boolean {
  return /^(1|true|yes)$/i.test(process.env.SKIA_ALLOW_LEGACY_BEARER ?? "");
}

/** Parse the legacy ethSigAuth bearer when explicitly enabled via SKIA_ALLOW_LEGACY_BEARER. */
export function getBearerAddress(req: NextRequest): string | null {
  if (!isLegacyBearerEnabled()) return null;
  const header = req.headers.get("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) return null;
  const trimmed = token.trim();
  return ADDRESS_RE.test(trimmed) ? trimmed : null;
}

/**
 * WS-G Phase 1 (server v1.7.0 cut): dual-mode bearer.
 *
 *   `Bearer skia_v1.<payload>.<mac>` — challenge-signed (EIP-191 over a
 *   server-issued single-use nonce) or SIWE-session token; address RECOVERED.
 *   `Bearer 0x<walletAddress>`      — legacy simulated bearer; gated behind
 *   `SKIA_ALLOW_LEGACY_BEARER` (default OFF per R4-1).
 *
 * Returns the identity when one is present, else null. Existing routes keep
 * emitting unauthorized() with UNCHANGED 401/403 shapes.
 */
export interface AuthContext {
  address: string; // checksummed for tokens; raw for the legacy bearer
  method: "asserted" | "challenge-signed" | "siwe-session";
  tokenExpiresAt?: string;
}

export function authenticateRequest(req: NextRequest): AuthContext | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) return null;
  const trimmed = token.trim();
  if (trimmed.startsWith("skia_")) {
    const payload = verifyToken(trimmed);
    if (!payload) return null;
    return {
      address: payload.address,
      method: payload.method === "siwe-session" ? "siwe-session" : "challenge-signed",
      tokenExpiresAt: new Date(payload.exp * 1000).toISOString(),
    };
  }
  if (isLegacyBearerEnabled() && ADDRESS_RE.test(trimmed)) {
    return { address: trimmed, method: "asserted" };
  }
  return null;
}

export function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export interface ApiErrorOptions {
  details?: Record<string, unknown>;
  retryable?: boolean;
  headers?: Record<string, string>;
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  options?: ApiErrorOptions
): NextResponse<QuoteError> {
  const body: QuoteError = {
    code,
    message,
    retryable: options?.retryable ?? false,
  };
  if (options?.details) body.details = options.details;
  return NextResponse.json(body, { status, headers: options?.headers });
}

export function unauthorized(): NextResponse<QuoteError> {
  const legacyNote = isLegacyBearerEnabled()
    ? " (legacy `Bearer 0x<walletAddress>` temporarily enabled via SKIA_ALLOW_LEGACY_BEARER)"
    : "";
  return errorResponse(
    401,
    "UNAUTHORIZED",
    `Missing or invalid Authorization header. Accepted: \`Bearer skia_<token>\` (challenge-signed ethSigAuth, POST /api/auth/challenge then /api/auth/verify)${legacyNote}.`,
    { retryable: false }
  );
}

export function forbidden(message: string): NextResponse<QuoteError> {
  return errorResponse(403, "FORBIDDEN", message, { retryable: false });
}
