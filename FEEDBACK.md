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
