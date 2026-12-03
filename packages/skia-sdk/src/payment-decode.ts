/**
 * payment-decode.ts — THE one decoder for the `X-Payment-Request` header.
 *
 * External-review round 2: there were two decoders and the safer one was
 * unused — errors.ts's parseApiError decoded the 402 header inline with no
 * shape check, so any JSON value (an array, a string, an unrelated object)
 * could pose as a paymentRequest. This module is now the single path; both
 * errors.ts (PaymentRequiredError construction) and payment.ts (auto-pay)
 * go through it.
 *
 * Encoding notes: the server emits standard base64; base64url is tolerated
 * defensively; decoding is UTF-8-correct on every platform via b64.ts (the
 * skeleton's raw `atob` mangled non-ASCII memos and ignored base64url).
 */
import { decodeBase64Utf8 } from "./b64";
import type { SkiaPaymentRequest } from "./types";

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const UINT256_RE = /^\d+$/;

export type DecodedPaymentRequest =
  | { ok: true; request: SkiaPaymentRequest }
  | { ok: false; error: string };

/**
 * Decode the `X-Payment-Request` header (base64/base64url JSON) into a typed
 * request, VALIDATING THE FULL SHAPE — not just paymentId. Returns
 * `{ ok: false, error }` instead of a bare null so callers can distinguish
 * "no header" from "header present but unusable".
 */
export function decodePaymentRequest(headerValue: string | null): DecodedPaymentRequest {
  if (!headerValue) return { ok: false, error: "no X-Payment-Request header present" };
  let json: string;
  try {
    json = decodeBase64Utf8(headerValue.trim());
  } catch (err) {
    return { ok: false, error: `header is not decodable base64/base64url: ${(err as Error).message}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: "decoded header is not valid JSON" };
  }
  const problems = validatePaymentRequestShape(parsed);
  if (problems.length > 0) {
    return { ok: false, error: `payment request failed validation: ${problems.join("; ")}` };
  }
  return { ok: true, request: parsed as SkiaPaymentRequest };
}

/**
 * Structural validation of a decoded payment request. Returns a list of
 * problems (empty = acceptable). Auto-pay paths additionally run a
 * PaymentGuard — this function is the shape check only.
 */
export function validatePaymentRequestShape(value: unknown): string[] {
  const problems: string[] = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return ["payment request is not an object"];
  }
  const r = value as Record<string, unknown>;
  if (typeof r.paymentId !== "string" || r.paymentId.length === 0) {
    problems.push("paymentId must be a non-empty string");
  }
  if (r.scheme !== "erc20") problems.push(`scheme must be "erc20" (got ${JSON.stringify(r.scheme)})`);
  if (typeof r.network !== "string" || r.network.length === 0) problems.push("network must be a non-empty string");
  if (typeof r.payTo !== "string" || !ADDRESS_RE.test(r.payTo)) {
    problems.push("payTo must be a 0x-prefixed 20-byte address");
  }
  if (typeof r.amount !== "string" || !UINT256_RE.test(r.amount)) {
    problems.push("amount must be a base-unit uint256 integer string");
  }
  const asset = r.asset as Record<string, unknown> | undefined;
  if (
    typeof asset !== "object" ||
    asset === null ||
    typeof asset.tokenAddress !== "string" ||
    !ADDRESS_RE.test(asset.tokenAddress) ||
    typeof asset.symbol !== "string" ||
    typeof asset.decimals !== "number"
  ) {
    problems.push("asset must be { tokenAddress: 0x…, symbol: string, decimals: number }");
  }
  if (typeof r.purpose !== "string" || r.purpose.length === 0) {
    problems.push("purpose must be a non-empty string");
  }
  // Round-2 contract additions (CONTRACT-3a/b) — validated WHEN PRESENT so the
  // guard can fail closed the day the server starts sending them:
  if (r.expiresAt !== undefined) {
    if (typeof r.expiresAt !== "number" || !Number.isFinite(r.expiresAt) || r.expiresAt <= 0) {
      problems.push("expiresAt, when present, must be a positive unix-seconds number");
    }
  }
  if (r.requestBinding !== undefined) {
    const binding = r.requestBinding as Record<string, unknown> | null;
    const okBinding =
      typeof binding === "object" &&
      binding !== null &&
      typeof binding.method === "string" &&
      typeof binding.path === "string" &&
      typeof binding.bodyHash === "string";
    if (!okBinding) {
      problems.push('requestBinding, when present, must be { method: string, path: string, bodyHash: string }');
    }
  }
  return problems;
}
