/**
 * chain/errors.ts — typed errors so API routes can map adapter failures
 * straight into the contract Error taxonomy (code / retryable / status).
 */
export class ChainError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryable = false
  ) {
    super(message);
  }
}
