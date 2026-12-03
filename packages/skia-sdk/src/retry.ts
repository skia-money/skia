/**
 * retry.ts — transport-level retry with exponential backoff + full jitter.
 *
 * Policy: retry SkiaNetworkError, RateLimitError (honoring Retry-After), and
 * server-flagged retryable 5xx errors. Protocol errors (402 payment required,
 * 400 hash mismatch, 409-style single-fire semantics) are NEVER retried here —
 * they belong to the caller's protocol flow. No silent retries on reveal.
 */

export interface RetryOptions {
  /** How many times to RETRY after the first attempt fails (total attempts = 1 + maxRetries). Default 3. */
  maxRetries?: number;
  /** Base delay for the exponential backoff. Default 500ms. */
  baseDelayMs?: number;
  /** Upper bound for any single delay. Default 8000ms. */
  maxDelayMs?: number;
  /** Injected sleep (testing). Default setTimeout. */
  sleep?: (ms: number) => Promise<void>;
  /** Observability hook — called before each retry with (attempt, delayMs, error). */
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
}

import { RateLimitError, isRetryableError } from "./errors";

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 500;
const DEFAULT_MAX_DELAY_MS = 8000;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Full-jitter exponential backoff (AWS style): random in [0, min(cap, base * 2^attempt)]. */
function backoffDelay(attempt: number, baseMs: number, capMs: number): number {
  const exp = Math.min(capMs, baseMs * Math.pow(2, attempt));
  return Math.floor(Math.random() * exp);
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const capMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;

  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= maxRetries || !isRetryableError(err)) {
        throw err;
      }
      let delay = backoffDelay(attempt, baseMs, capMs);
      if (err instanceof RateLimitError && err.retryAfterSeconds > 0) {
        // Respect the server's Retry-After, but never wait more than the cap.
        delay = Math.min(Math.max(delay, err.retryAfterSeconds * 1000), capMs);
      }
      options.onRetry?.(attempt + 1, delay, err);
      await sleep(delay);
      attempt += 1;
    }
  }
}
