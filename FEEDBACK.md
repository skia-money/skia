# FEEDBACK.md — Uniswap Developer Feedback

**From:** Skia (`skia-money/skia`) — ETHGlobal Agentic Markets, December 2026
**Contact surface:** api.skia.money · docs.skia.money
**Relevant commits:** `ed28a09` (Poros fallback router + Uniswap v3 adapter), `f4784eb` (relayer-first wiring, inventory-check-before-signing), `4aa581d` (Unichain Sepolia deployment registry w/ parity probe). Wire-level record: `docs/ops/poros-fallback-change-list.md`.

## Context

Skia is an OTC settlement protocol (AirSwap v4 fork) with canonical CREATE2 deployments across nine testnets, including Unichain Sepolia (1301). For this hackathon we built **Poros**: quotes route to our relayer/maker network first and fall back to Uniswap v3 inventory when no maker can fill. The relayer inventory check happens *before* anything is signed — never sign blind.

## 1. Trading API on testnets: unclear coverage, ambiguous errors (the big one)

We wanted the Trading API as the primary quote source on testnet. Community reports in the Uniswap Discord (December 2026, Base Sepolia) show the v3 endpoint returning `UpstreamTimeoutError` consistently and v2/v4 returning `NoRouteFoundError` even for pairs with visible on-chain liquidity.

**Impact:** an integrator cannot distinguish "no route exists" from "this chain is not served." The error taxonomy conflates the two, which makes it impossible to build reliable fallback logic against the API on testnets.

**Our workaround:** quote v3 pools directly via `eth_call` (factory → four fee tiers → liquidity check → QuoterV2 exact-input, best pool wins). This works well — see below.

**Asks:** (a) a published supported-chains matrix for the Trading API including testnet status; (b) distinct error codes — `NO_COVERAGE` vs `NO_ROUTE` vs `UPSTREAM`; (c) sandbox API keys that work against testnets.

## 2. Direct v3 quoting via QuoterV2: excellent and under-documented

Once we bypassed the API, the on-chain path was solid. All four fee tiers (1/5/30/100 bps) for USDC/WETH on Unichain Sepolia hold real liquidity, and QuoterV2 exact-input quotes succeed in both directions (measured: 10 USDC → 0.000333 WETH; 1 WETH → 17,835.95 USDC).

**Ask:** an official minimal "quote-only recipe" in the docs (factory discovery → QuoterV2), framed for hackathon/testnet integrators. The current docs assume the Trading API path; the pure-`eth_call` path is the one that works everywhere.

## 3. Machine-readable deployment addresses

Assembling the Unichain Sepolia contract set (SwapRouter02, QuoterV2, v3 factory, WETH) meant reading docs pages and the docs repo by hand. We recorded what we found with a byte-parity probe rather than trusting the list (`deployments/unichain-sepolia.json`, `parityProbe` block with runtime keccak pins).

**Ask:** publish a canonical `deployments.json` per chain, versioned alongside the docs repo — the same shape smart-order-router carries internally, exported raw.

## 4. Minor: docs assume mainnet-first

Quickstart examples default to mainnet. A "testnet mode" callout near the top of the Trading API quickstart would save every hackathon team an hour of discovering item 1 the hard way.

---

*Happy to expand any item in the Uniswap Developer Feedback Form. Everything above is reproducible from the public repo; measured values are from live `eth_call` on chain 1301, December 4, 2026.*

---

## Response to SetPay (Uniswap team), relayed via Nasi — 2026-12-07

Thank you — both defects you described were confirmed real in our own router and are fixed at the source (commits `5283fec`, `88f88c4`, `b8b9734`; full record in `docs/ops/poros-fallback-change-list.md` §7).

**Your ask #1 — pin the block.** Done. Every probe read (pool discovery, liquidity, QuoterV2) is pinned to one anchor block: `latest - 2` at quote start — fresh for our 90s quote TTL, and minus-two avoids the header-not-found race on load-balanced RPCs. The response's `route` block now carries `blockNumber`, `degraded`, and `probes[]` (per-tier rows: stage, feeTierBps, pool, outcome, detail). Re-running the probes at `blockNumber` reproduces the evidence — the fallback decision is auditable at a pinned state, not a story.

**Your ask #2 — a timeout must not read as "no route".** Done, by contract. The adapter is three-state: `AdapterRoute` (verified route), `null` (VERIFIED absence — every probed tier answered on-chain), `UpstreamUnreachableError` (result UNKNOWN after one same-origin retry). viem cause chains are walked before classifying, so a transport failure wrapped in a `CallExecutionError` still reads transport; anything unrecognizable classifies transport — absence is never claimed on a guess. On the wire: `UPSTREAM_UNREACHABLE` (503, retryable, message names the failing stage) is distinct from `NO_ROUTE` (503, retryable — verified absence on completed probes) and from `CHAIN_UNAVAILABLE` (settlement-chain RPC, a different surface). Relayer-supported pairs fall through to the primary lane; nothing is fabricated on either path.

**Your coverage/cache question.** Per-quote, no cache — every `quote()` re-runs discovery across the four fee tiers at the pinned block. The only memoization is the viem client per venue chain. Coverage/config gaps (chain or token unknown to the adapter) are conclusive immediately, at zero probes — your class (1) is an answer, not an unknown. One step past your ask: when a route survives on a partial probe set, it ships with `degraded: true` and the excluded tier is named in the evidence — never silently dropped from the best-pool comparison.

**Idempotency.** Recorded for the execution lane, keyed per your pattern (sender+recipient+amount+requestId), wired when dual-path execution lands. The quote lane is read-only, so there is no double-execution surface today; our invoice lane already runs nonce/receipt reconciliation with per-invoice idempotency keys and single-fire reveal — that discipline moves wholesale to the venue lane.

Everything above is live on `main` and reproducible from the public repo.
