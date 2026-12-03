import { NextRequest, NextResponse } from "next/server";
import type { QuoteError } from "@/lib/wallet-types";

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

/** Parse the simulated ethSigAuth bearer: `Authorization: Bearer 0x<walletAddress>`. */
export function getBearerAddress(req: NextRequest): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) return null;
  const trimmed = token.trim();
  return ADDRESS_RE.test(trimmed) ? trimmed : null;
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
  return errorResponse(
    401,
    "UNAUTHORIZED",
    "Missing or invalid Authorization header. Expected: Authorization: Bearer 0x<walletAddress> (simulated ethSigAuth bearer ethereum-signature).",
    { retryable: false }
  );
}

export function forbidden(message: string): NextResponse<QuoteError> {
  return errorResponse(403, "FORBIDDEN", message, { retryable: false });
}
