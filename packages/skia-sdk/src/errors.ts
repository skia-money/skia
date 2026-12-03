/**
 * errors.ts — the SDK error taxonomy, mapped 1:1 onto the server's error codes
 * ({code, message, retryable, details?} with proper HTTP statuses).
 *
 * Transport-level retry treats ONLY these as retryable: SkiaNetworkError,
 * RateLimitError, 5xx SkiaApiError, and server-flagged retryable errors.
 * PaymentRequiredError is deliberately NOT transport-retryable: the retry
 * happens at the PROTOCOL level (settle the payment request, then resubmit).
 *
 * External-review round 2 (this file was not visible to the first reviewer):
 *   - isRetryableError had a dead rule: `err.retryable && err.status >= 500
 *     ? true : err.retryable` reduces to `err.retryable`, and a 502/503 with
 *     no JSON body (gateway HTML) classified retryable=false — never retried,
 *     contradicting this file's own header. Retryability for 5xx (except 501)
 *     is now decided ONCE at parseApiError, defaulting TRUE when the body
 *     carries no explicit flag; isRetryableError simply reads it.
 *   - Typed errors no longer hard-code statuses in a way that discards what
 *     the server sent: AlreadyRevealedError/CommitExpiredError/
 *     OrderSenderMismatchError accept the real status (defaults document the
 *     live server contract: 400 / 410 / 400). The MCP tools doc claiming 409
 *     for ALREADY_* was WRONG — corrected in
 *     docs/extensions/skia-mcp-tools-v0.1.0.yaml.
 *   - ORDER_SENDER_MISMATCH now maps to OrderSenderMismatchError (which
 *     extends SkiaApiError) instead of arriving as a generic SkiaApiError
 *     that `catch (OrderSenderMismatchError)` could never catch.
 *   - The 402 header decode goes through the ONE strict decoder
 *     (payment-decode.ts) — the old inline lenient decode let any JSON value
 *     pose as a paymentRequest.
 */
import type { ApiErrorBody, SkiaPaymentRequest } from "./types";
import { decodePaymentRequest } from "./payment-decode";

export class SkiaError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message);
    this.name = "SkiaError";
  }
}

/** Fetch failed, timed out, or the response was not decodable. */
export class SkiaNetworkError extends SkiaError {
  constructor(
    message: string,
    readonly cause?: unknown
  ) {
    super(message, "NETWORK_ERROR");
    this.name = "SkiaNetworkError";
  }
}

/** A structured error response from the server. */
export class SkiaApiError extends SkiaError {
  constructor(
    message: string,
    readonly status: number,
    readonly apiCode: string,
    readonly retryable: boolean,
    readonly details?: Record<string, unknown>
  ) {
    super(message, apiCode);
    this.name = "SkiaApiError";
  }
}

export class RateLimitError extends SkiaApiError {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
    details?: Record<string, unknown>
  ) {
    super(message, 429, "RATE_LIMITED", true, details);
    this.name = "RateLimitError";
  }
}

export class PaymentRequiredError extends SkiaApiError {
  constructor(
    message: string,
    readonly paymentRequest: SkiaPaymentRequest | null,
    readonly rawPaymentRequestHeader: string | null,
    details?: Record<string, unknown>
  ) {
    // retryable=false at the TRANSPORT layer on purpose — see file header.
    super(message, 402, "PAYMENT_REQUIRED", false, details);
    this.name = "PaymentRequiredError";
  }
}

/**
 * Live server contract: HTTP 400 (src/app/api/reveal/route.ts). The MCP tools
 * doc previously claimed 409 — the doc was wrong and has been corrected. If
 * the server ever moves to 409 (semantically nicer for a conflict) at the
 * mainnet gate, the SDK already keys off the `code` string and passes the
 * real status through.
 */
export class AlreadyRevealedError extends SkiaApiError {
  constructor(message: string, status = 400, details?: Record<string, unknown>) {
    super(message, status, "ALREADY_REVEALED", false, details);
    this.name = "AlreadyRevealedError";
  }
}

/** Live server contract: HTTP 410 (reveal route + chain-side EXPIRY_PASSED). */
export class CommitExpiredError extends SkiaApiError {
  constructor(message: string, status = 410, details?: Record<string, unknown>) {
    super(message, status, "COMMIT_EXPIRED", false, details);
    this.name = "CommitExpiredError";
  }
}

/**
 * Thrown BOTH client-side (fail-fast before the wire when the quote is bound
 * to a different taker) and server-side (reveal route returns 400
 * ORDER_SENDER_MISMATCH — now mapped instead of surfacing as a generic
 * SkiaApiError that `catch (OrderSenderMismatchError)` could never catch).
 */
export class OrderSenderMismatchError extends SkiaApiError {
  constructor(message: string, status = 400, details?: Record<string, unknown>) {
    super(message, status, "ORDER_SENDER_MISMATCH", false, details);
    this.name = "OrderSenderMismatchError";
  }
}

/** Client-side fail-fast (bad config, invalid input) — never sent to the wire. */
export class InvalidParamError extends SkiaError {
  constructor(message: string) {
    super(message, "INVALID_PARAM");
    this.name = "InvalidParamError";
  }
}

/**
 * A payment request was rejected by the local spending guard BEFORE any money
 * moved. This is a client-side safety stop, not a server error.
 */
export class PaymentGuardViolationError extends SkiaError {
  constructor(
    message: string,
    readonly reason: string,
    readonly paymentId: string | null
  ) {
    super(message, "PAYMENT_GUARD_VIOLATION");
    this.name = "PaymentGuardViolationError";
  }
}

/**
 * MCP JSON-RPC framing violation: response id does not match the request id,
 * or the payload is not a valid JSON-RPC 2.0 response. Distinct from
 * McpRpcError (a well-formed JSON-RPC *error* response).
 */
export class McpProtocolError extends SkiaError {
  constructor(message: string) {
    super(message, "MCP_PROTOCOL_ERROR");
    this.name = "McpProtocolError";
  }
}

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export function assertAddress(value: string, label: string): string {
  if (!ADDRESS_RE.test(value)) {
    throw new InvalidParamError(`${label} must be a 0x-prefixed 20-byte address, got "${value}".`);
  }
  return value;
}

/**
 * Round-2 fix: the previous expression
 *   `err.retryable && err.status >= 500 ? true : err.retryable`
 * reduced to `err.retryable` (dead ternary). Retryability is now decided once,
 * in parseApiError (5xx default true, server flag respected everywhere else),
 * and this predicate simply reads the verdict.
 */
export function isRetryableError(err: unknown): boolean {
  if (err instanceof SkiaNetworkError) return true;
  if (err instanceof RateLimitError) return true;
  if (err instanceof SkiaApiError) return err.retryable;
  return false;
}

/** Map a structured error body (+ status + headers) into the SDK taxonomy. */
export function parseApiError(
  status: number,
  body: unknown,
  headers?: Headers
): SkiaApiError {
  const raw = (typeof body === "object" && body !== null && !Array.isArray(body) ? body : {}) as Partial<ApiErrorBody>;
  const code = typeof raw.code === "string" ? raw.code : `HTTP_${status}`;
  const message = typeof raw.message === "string" ? raw.message : `HTTP ${status}`;
  // Round-2 fix: 5xx (except 501) is transport-retryable BY DEFAULT — a
  // gateway 502/503 with an HTML body carries no `retryable` flag and used to
  // be silently non-retryable, contradicting the header above. An explicit
  // server flag still wins for 4xx cases.
  const retryable = raw.retryable === true || (status >= 500 && status !== 501);
  const details = (raw.details as Record<string, unknown> | undefined) ?? undefined;

  if (status === 429) {
    const retryAfter = parseInt(headers?.get("Retry-After") ?? "60", 10);
    return new RateLimitError(message, Number.isFinite(retryAfter) ? retryAfter : 60, details);
  }
  if (status === 402) {
    const headerValue = headers?.get("X-Payment-Request") ?? null;
    let decoded: SkiaPaymentRequest | null = null;
    let decodeError: string | undefined;
    if (headerValue) {
      // ONE decoder, the strict one (round-2 fix): the previous inline decode
      // accepted any JSON value as a paymentRequest. Failures keep the raw
      // header + the reason in details — the auto-pay path refuses anyway.
      const result = decodePaymentRequest(headerValue);
      if (result.ok) decoded = result.request;
      else decodeError = result.error;
    }
    return new PaymentRequiredError(message, decoded, headerValue, {
      ...(details ?? {}),
      ...(decodeError ? { paymentRequestDecodeError: decodeError } : {}),
    });
  }
  if (code === "ALREADY_REVEALED") return new AlreadyRevealedError(message, status, details);
  if (code === "COMMIT_EXPIRED") return new CommitExpiredError(message, status, details);
  if (code === "ORDER_SENDER_MISMATCH") return new OrderSenderMismatchError(message, status, details);
  return new SkiaApiError(message, status, code, retryable, details);
}
