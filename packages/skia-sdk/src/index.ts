/**
 * @skia-money/sdk — hardened TypeScript client for the Skia settlement API.
 *
 * Layers (dependencies point downward only):
 *   types / errors / b64 / retry / commitment / payment  ←  client  ←  mcp
 *   dry-run (standalone preflight: eth_call simulate + digest self-check — no
 *   Skia API dependency; works with or without a client)
 *   registry (standalone Capital State Registry read path: public GET +
 *   ETag revalidation — no bearer, no client dependency)
 *
 * Everything is built against the live server contracts; parity of the
 * commitment-hash math is provable via client.serverCommitmentHash().
 *
 * Naming note: the edge payment protocol is Skia's CUSTOM pay-and-resubmit
 * flow — it is NOT standard x402 (see payment.ts for the spec-grounded delta
 * and docs/ops/contract-updates-v0.3.1-sdk-feedback.md, CONTRACT-3). `./x402`
 * is a deprecated re-export shim kept for import-path compatibility.
 */
export * from "./types";
export * from "./errors";
export * from "./retry";
export * from "./commitment";
export * from "./payment-decode";
export * from "./payment";
export * from "./client";
export * from "./dry-run";
export * from "./registry";
export * from "./mcp";

export { SkiaClient } from "./client";
export { SkiaMcpClient, MCP_PROTOCOL_VERSION, DEFAULT_MCP_CLIENT_INFO } from "./mcp";

import { SkiaClient } from "./client";
export default SkiaClient;
