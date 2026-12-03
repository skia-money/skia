# @skia-money/sdk

Hardened TypeScript client for the **Skia settlement API** — commit/reveal swaps,
edge-layer payments, portfolio/tier reads, and an MCP (JSON-RPC 2.0) client.

Built **against the live server contracts**, not a spec guess. Where the incoming
skeleton and the server disagreed, the server won. Hardening notes are inline;
the drift ledger lives in `docs/ops/sdk-hardening-drift.md` and the external-review
resolutions in `docs/ops/contract-updates-v0.3.1-sdk-feedback.md`.

**v0.2.0 (external-review round 2):** chain labels vs REAL settlement ids
separated; two-tier stablecoin registry (accepted vs canonical-deployed);
`txHash: null` + `settlementMode` on simulated settlements; `MakerIntent`
rename (the "unsigned" intent carries the maker's signature); one canonical
commitmentExpiry wire format (unix seconds — hash parity re-proven live);
retry rule fixed (body-less 5xx retried again); `OrderSenderMismatchError`
now catches server-side mismatches; ONE strict payment-request decoder;
payment requests gained `expiresAt` + `requestBinding` (guard enforces both
when the server sends them); honest custody annotations.

**v0.2.1 (CONTRACT-5 cutover):** 4 orphaned deployments gained app-chain keys
(`robinhood`, `mantle`, `ink`, `xlayer` — all 7 canonical testnets addressable);
taiko/bsc/polygon marked **dormant** (`status` field, `isDormantChain()`,
`SKIA_LIVE_CHAINS` / `SKIA_DORMANT_CHAINS`) and REFUSED client-side — no
deployment, not tested, not Phase 1.

## Install

The package is not published; consume it from the monorepo (bun resolves TS directly):

```ts
import SkiaClient from "@skia-money/sdk";
// or, from within this repo:
import { SkiaClient } from "../../packages/skia-sdk/src/index";
```

Build declarations (dist/ with .d.ts):

```bash
cd packages/skia-sdk && bun run build
```

## Quickstart — one-shot sovereign swap

```ts
const skia = new SkiaClient({ baseUrl: "http://localhost:3000" });

// 1. Create + fund a testnet custodial taker
const wallet = await skia.createWallet({ label: "agent-1" });
await skia.faucet(wallet.address, "arbitrum");

// 2. One-shot swap: quote → commit → reveal, single-fire, idempotent by key
const result = await skia.swap({
  chainId: "arbitrum",
  tokenIn: "USDC",
  tokenOut: "DAI",
  amountIn: "100",
  senderWallet: wallet.address,
  idempotencyKey: "swap-2026-11-13-001", // replay-safe
});

console.log(result.txHash, result.explorerUrl, result.entryPoint);
```

The taker address is the auth bearer (simulated ethSigAuth — commit/reveal
authenticate as `senderWallet`). Pass `bearerToken` in the config to pin it.

## Chain ids are app-chain STRINGS — labels, status, and settlement ids are NOT the same

Post CONTRACT-5 cutover (operator decision, 2026-11-13) the API accepts **10
app-chain keys** — 7 LIVE, 3 DORMANT:

- **LIVE (7)** — `"ethereum" | "arbitrum" | "base" | "robinhood" | "mantle" | "ink" | "xlayer"`
  — each bound to a live canonical testnet deployment. Only the label matching
  the ACTIVE settlement network settles on-chain; the other live labels settle
  DB-simulated with honest labels (`onChain: false`, `txHash: null`).
- **DORMANT (3)** — `"taiko" | "bsc" | "polygon"` — **no deployment, not tested,
  not part of Phase 1 at all** (operator decision). The SDK refuses them
  client-side (`InvalidParamError`); the server keeps them on the wire only for
  backward compatibility and marks them `status: "dormant"` everywhere.

```ts
import { SKIA_LIVE_CHAINS, SKIA_DORMANT_CHAINS, isDormantChain } from "@skia-money/sdk";
SKIA_LIVE_CHAINS;    // ["ethereum", "arbitrum", "base", "robinhood", "mantle", "ink", "xlayer"]
SKIA_DORMANT_CHAINS; // ["taiko", "bsc", "polygon"]
```

`SKIA_CHAINS[key].chainIdNumeric` is the **production (mainnet) id the label
derives from** — do NOT build signature domains or explorer links from it. The
REAL settlement ids live in `SKIA_CHAINS[key].settlementChainIdNumeric` and,
authoritatively, in `WalletSummary.settlementNetwork.chainIdNumeric`:

| app-chain key | label id (production) | settlement (testnet) | status |
| --- | --- | --- | --- |
| `ethereum` | 1 | 11155111 (sepolia) | live |
| `arbitrum` | 42161 | 421614 (sepolia) | live |
| `base` | 8453 | 84532 (sepolia) | live |
| `robinhood` | 46630 (no mainnet yet — the testnet id IS the label id) | 46630 | live |
| `mantle` | 5000 | 5003 (sepolia) | live |
| `ink` | 57073 | 763373 (sepolia) | live |
| `xlayer` | 196 | 1952 (NOT the dead 195 pin) | live |
| `taiko` / `bsc` / `polygon` | 167000 / 56 / 137 | **null — DORMANT**, no deployment, not Phase 1 | dormant |

```ts
import { settlementNumericIdFor } from "@skia-money/sdk";
settlementNumericIdFor("xlayer"); // 1952 — use for domains/explorers
```

The canonical Phase-1 matrix is **7 testnet deployments, all addressable**
through their app-chain key since the CONTRACT-5 cutover. The SDK still diffs
the matrix against the live server in-band:

```ts
const coverage = await skia.getNetworkCoverage();
coverage.addressable;   // all 7 deployments (robinhood-testnet 46630, mantle-sepolia 5003,
                        // ink-sepolia 763373, xlayer-testnet 1952 — NOT 195 — included)
coverage.dormantKeys;   // ["taiko", "bsc", "polygon"] — marked, refused client-side
coverage.matrixDrift;   // must stay empty — CI check against your target deployment
```

## Stablecoins — accepted vs canonical (two tiers)

The expanded stablecoin set is **accepted** by the API:
`LUSD, PYUSD, USDS, USDC, USDT, GHO, DAI` (all seven are in `SKIA_TOKENS`).
Only **USDC and DAI** have deployed mocks in the canonical testnet registry
(`MockUSDC` / `MockDAI`) — `SKIA_CANONICAL_TOKENS`:

```ts
import { isCanonicalTestnetToken, CANONICAL_TOKEN_REGISTRY } from "@skia-money/sdk";
isCanonicalTestnetToken("USDC"); // true  — settlement-real (registry mock)
isCanonicalTestnetToken("USDT"); // false — accepted symbol, NO on-chain balance
```

Non-canonical symbols resolve to synthetic addresses on the simulated surface
and hold NO on-chain balance anywhere. Keep spend guards pinned to the
canonical tier (`allowedAssets: ["USDC", "DAI"]`) until more mocks deploy.

## Simulated settlements — txHash is nullable, always labeled

A swap can succeed without touching a chain (DB-simulated settlement on
non-backed labels). Every reveal response is normalized by the SDK:

```ts
const result = await skia.swap({ ... });
result.settlementMode; // "on-chain" | "simulated"
result.txHash;         // null when simulated — NEVER link it to an explorer
result.onChain;        // wire flag (server)
```

The server historically wired a synthetic hash on the simulated path; the SDK
normalizes it away so front ends cannot link a fake hash. Crash recovery
handles simulated settlements too (returns `txHash: null`, `recovered: true`)
instead of throwing.

## Commitment hash — trust-minimized, parity-provable

The SDK computes the commitment hash **locally**:

```
keccak256(abi.encodePacked(
  address signerWallet, address signerToken, uint256 signerAmount,
  address senderWallet, address senderToken, uint256 senderAmount,
  bytes32 commitNonce, uint256 commitmentExpiry ))
```

with a client-generated `bytes32` commit nonce. The server recomputes and
verifies at commit time — parity is by construction (same viem encodePacked) and
provable at runtime via `client.serverCommitmentHash({...})`.

## Edge payments — a CUSTOM protocol, honestly named

**This is not x402.** The type name `X402PaymentRequest` is the server's legacy
wire name; the flow is Skia's own pay-and-resubmit protocol:

| Standard x402 (v1/v2) | Skia edge payment |
| --- | --- |
| 402 body carries requirements `{scheme, network, price, payTo}` | 402 + custom `X-Payment-Request` header (base64 JSON) |
| client SIGNS the payment, attaches to the retried request (`X-PAYMENT` / `PAYMENT-SIGNATURE`) | payment settled OUT OF BAND (`POST /api/payment/verify {paymentId}` on testnet) |
| facilitator verifies/settles | payment correlated server-side by the payer's **bearer address**; the retry carries nothing |
| Coinbase Bazaar can index it | nothing standard to index |

Consequence (accepted for Phase 1): a standard-x402 wallet cannot pay Skia and
no facilitator/Bazaar integration exists. Standardization is tracked as
CONTRACT-3 and is a mainnet-gate decision, not a testnet change.

```ts
// Auto: settle the 402 payment request and resubmit — REQUIRES a guard
const { quote, payment } = await skia.getEdgeQuote(
  { chainId: "base", tokenIn: "USDC", tokenOut: "USDS", amountIn: "1000" },
  { autoPay: true }
);

// Manual: take the payment request, settle it yourself, resubmit
const req = await skia.getEdgeQuotePaymentRequest(params); // strictly validated 402 payload
const verification = await skia.payX402(req);              // POST /payment/verify
// ...resubmit the identical quote under the same bearer
```

### PaymentGuard — auto-pay is capped or refused

`autoPayX402: true` (or per-call `{ autoPay: true }`) **without** a
`paymentGuard` throws at construction/call time. The guard checks amount caps,
cumulative spend, payment count, and asset/recipient/network/purpose
allow-lists BEFORE the executor runs, and rejects before any money moves:

```ts
const skia = new SkiaClient({
  baseUrl,
  autoPayX402: true,
  paymentGuard: {
    maxAmountPerPayment: "1000000",     // 1 USDC (base units, 6 decimals)
    maxTotalSpend: "10000000",          // 10 USDC lifetime on this client
    maxPayments: 25,
    allowedAssets: ["USDC"],
    allowedPayTo: [SERVER_REVENUE_WALLET],
    allowedNetworks: ["base"],
    allowedPurposes: ["quote"],
  },
});
```

Violations raise `PaymentGuardViolationError` with the reason and `paymentId`.
The executor is a real seam (`paymentExecutor` config): testnet uses the
server-simulated verifier; a mainnet on-chain ERC-20 executor implements the
same interface. Optionally inject `paymentIntentSigner` to attach an EIP-191
signature binding paymentId|payer|method|path|bodyHash|timestamp — server-side
enforcement is CONTRACT-2.

### Known server-side weakness (documented, not hidden)

Payment correlation is by UNSIGNED bearer address: anyone who knows a payer's
address can consume that payer's confirmed-but-unconsumed payment. Acceptable
for Phase 1 testnet by explicit operator decision; CONTRACT-2 (intent
signature verification) + CONTRACT-4 (real auth) close it on the mainnet path.

## Idempotency and single-fire semantics

- `swap()` and `commit()` accept an `idempotencyKey` and cache results in a
  pluggable store (`MemoryIdempotencyStore` default — inject your own for
  persistence across restarts).
- `reveal()` is **single-fire**: no transport retry. An already-revealed commit
  throws `AlreadyRevealedError`.
- `commit()` is now **single-fire by default too**: the server ignores the
  `Idempotency-Key` header (CONTRACT-1), so an automatic mid-timeout retry
  could double-commit. Opt back in with `retryMutatingRequests: true`.
- The header is still SENT on every commit, so the server can start honoring
  it (additive fix) without any SDK change.

## Crash recovery

Two crash windows, two answers:

1. **Died between commit and reveal** — persisted `CommitResult` in hand, call
   `resumeSwap({ commit })`: it reveals once, and if the server answers
   ALREADY_REVEALED it recovers the result from order history.
2. **Died right after reveal, before the store write** — the next
   `swap()`/`resumeSwap()` gets ALREADY_REVEALED with no cached result, and now
   **recovers the txHash from `GET /api/wallets/{address}/orders`** (matching by
   window + token hints; marked `recovered: true` in the response). Zero or
   multiple candidates refuse to guess — money is never matched ambiguously.

```ts
// process restart with a persisted CommitResult:
const result = await skia.resumeSwap({ commit: persistedCommit });
if (result.recovered) console.log("recovered from order history:", result.txHash);
```

For full crash safety pair both with a PERSISTENT `IdempotencyStore` — with the
in-memory default, a dead process loses the commit itself (that is a store
choice, not an SDK one).

## Retries

Exponential backoff with full jitter (base 500ms, cap 8s, 3 retries), honoring
`Retry-After`. Transport errors and 429/5xx retry — including 5xx with NO JSON
body (a gateway 502/503 HTML page used to classify as non-retryable via a dead
ternary; fixed round 2). Protocol errors (402, hash mismatch, single-fire
reveal/commit semantics) never do. API errors keep their status + server code
everywhere — including inside the payment executor (429/404 from
`/payment/verify` surface as typed `SkiaApiError`, not `SkiaNetworkError`),
and `ORDER_SENDER_MISMATCH` from the server now surfaces as the typed
`OrderSenderMismatchError` client code already catches.

## MCP client

```ts
import { SkiaMcpClient } from "@skia-money/sdk";

const mcp = new SkiaMcpClient({
  baseUrl: "http://localhost:3000",
  bearerToken: taker,
  clientInfo: { name: "my-agent", version: "1.2.0" }, // sent in the handshake
});
await mcp.initialize();                       // + notifications/initialized
const tools = await mcp.listTools();
const res = await mcp.callTool("skia_quote", { chainId: "arbitrum", tokenIn: "USDC", tokenOut: "DAI", amountIn: "100" });
```

Hardening: HTTP failures map onto the shared error taxonomy (429 →
`RateLimitError` with Retry-After, 401/4xx/5xx → `SkiaApiError`); JSON-RPC
response ids are matched to request ids (`McpProtocolError` on mismatch).

## Error taxonomy

`SkiaApiError` (status + server code + retryable + details) with specializations:
`RateLimitError` (retryAfterSeconds), `PaymentRequiredError` (raw header + decoded
request), `AlreadyRevealedError`, `CommitExpiredError`, `OrderSenderMismatchError`,
`SkiaNetworkError`, `PaymentGuardViolationError`, `McpRpcError`/`McpProtocolError`,
plus client-side fail-fast `InvalidParamError`. Server codes map 1:1
(`COMMITMENT_HASH_MISMATCH`, `QUOTE_EXPIRED`, `SIGNER_MISMATCH`, ...). Typed
errors carry the server's REAL status (the 400/410 defaults document the live
contract; a future 409 for already-revealed passes through unchanged). A 2xx
with a non-JSON body raises `MALFORMED_RESPONSE` — never a null that crashes
downstream.

## Custody posture (read before quoting "you keep your keys")

`WalletSummary.custody` is one of `server-custodial | simulated | external`.
**server-custodial is the only production path in Phase 1.** `external` is
typed for wire completeness but NOT verified end-to-end — self-custody claims
wait until the external path passes an E2E gate.

## Auth posture (read before mainnet)

The bearer is an UNSIGNED address (server: simulated ethSigAuth). Fine for
testnet due diligence; a **mainnet blocker**. The SDK keeps auth pluggable
(`paymentIntentSigner` today; a challenge-signature scheme is CONTRACT-4).
Nothing in the SDK stores or transmits key material — signers are injected.
