/**
 * x402.ts — DEPRECATED module name, kept as a re-export shim.
 *
 * The protocol under this name was reviewed (external review round) and it is
 * NOT x402: it is a custom pay-and-resubmit flow (402 + X-Payment-Request
 * header, out-of-band settlement, bearer-address correlation). The honest home
 * for this code is `./payment.ts` — see that file's header for the full delta
 * against standard x402 and the CONTRACT-3 standardization decision.
 *
 * Nothing here is new; import from "./payment" (or the package root) instead.
 */
export {
  decodePaymentRequest,
  validatePaymentRequestShape,
  PaymentGuard,
  buildPaymentIntentMessage,
  createServerSimulatedPaymentExecutor,
  parseJsonBody,
} from "./payment";
export type {
  TransportFn,
  PaymentExecutor,
  PaymentIntentSigner,
  DecodedPaymentRequest,
} from "./payment";
