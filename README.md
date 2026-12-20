# Skia

**Settlement infrastructure for AI agents.**

Skia is a protocol for agent-to-agent and agent-to-human settlement, combining atomic commit-reveal execution, smart-account permissions, and programmable payment flows.

## Website

🌐 https://skia.money

## Current Status

Skia is deployed on nine public testnets using a deterministic CREATE2 deployment pattern.

The same contract address is used across supported test networks:

`0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42`

## Scope (read this first)

Skia is **not a stablecoin-only protocol**. Two lanes with different envelopes:

- **Maker/relayer lane — the seven supported stables at par.** The desk quotes
  `USDC, USDT, DAI, USDS, GHO, LUSD, PYUSD` at par inside the quoting envelope
  (desk model v2; `TOKEN_REFERENCE_RATE` in `src/lib/wallet-types.ts` is
  display/valuation only — quote pricing stays in-envelope).
- **Poros venue lane — any Uniswap v3 pair with venue liquidity.** The fallback
  adapter quotes and executes whatever the venue can fill: the 2026-12-18 desk
  run settled **5 USDC → WETH** through the Uniswap v3 adapter on Unichain
  Sepolia. Non-stable assets ride the venue lane, not the desk.

## What is real, what is simulated, what is gated

| Surface | Status | The honest label |
| --- | --- | --- |
| Settlement chains | REAL (testnet) | Nine public testnet deployments, one canonical CREATE2 address (below) |
| Registry reads `GET /api/registry` | REAL | Public, attested envelope: RFC 8785 payloadHash, validUntil ≤ 24h; reads never gate |
| Morpho collateral records `GET /api/registry/morpho-collateral` | REAL | 3 live-verified records (wstETH / WETH / USDC, Ethereum mainnet) — source-cited, hash-pinned artifacts, 1h volatile SLO with degrade-to-null; definition + runbook: [`docs/ops/morpho-collateral-registry.md`](./docs/ops/morpho-collateral-registry.md) |
| Quotes — relayer lane | MIXED | `settlementMode` on the wire: `"on-chain"` when the active network backs the chain, `"simulated"` otherwise; front ends MUST surface it and never link a simulated result to an explorer |
| Quotes — Poros fallback | REAL (quote) | Real Uniswap v3 pools via read-only `eth_call` (`routeSource: "uniswap-v3"`, per-tier probe evidence pack) |
| Execution — Poros fallback lane | REAL (SP-03, PR #19) | `POST /api/poros/execute`: `amountOutMinimum` computed from the quote's own pinned `amountOutRaw`, tighten-only caller slippage override (default 50 bps, hard cap 500), `slippageGate` evidence block on every stored body, idempotent replay |
| Execution — commit/reveal rail | MIXED | Real SwapERC20 transaction when chain-backed; DB-simulated otherwise (`onChain` on the reveal) |
| Capability rows (xETH, xBETH, aUSDC, TSLA/AMZN, …) | DECLARED | `listingStatus: "proposed"`, `executableNow: false` — visible and queryable, never executable before their F-tier flips |
| Mock tokens (MockUSDC / MockDAI / MOCKYUSD / MOCKSTKUSD) | LABELED | `listingStatus: "fixture"` — server-enforced invariant: mocks are NEVER "attested" |
| Thin rows (USDT / USDS / GHO / LUSD / PYUSD on testnet) | LABELED | `listingStatus: "testnet"` — accepted symbols with nothing on-chain behind them |
| Edge payments | CUSTOM, simulated executor | Skia's own pay-and-resubmit protocol — **not x402** (delta table: [`packages/skia-sdk/README.md`](./packages/skia-sdk/README.md)); auto-pay requires a paymentGuard |

## Live endpoints

- `GET /api/registry` — Capital State Registry (assets + routes, attested envelope, ETag revalidation)
- `GET /api/registry/morpho-collateral` — Morpho collateral records (wstETH / WETH / USDC on Ethereum mainnet) with freshness SLO state and the attested definition on the wire
- `GET /.well-known/layer-info` — chain matrix, settlement-network facts, signed builder message
- MCP: `https://mcp.skia.money/mcp` — JSON-RPC 2.0 surface

## Uniswap Integration — Poros fallback on Unichain Sepolia

Skia quotes route to its relayer/maker network first and fall back to **Uniswap v3**
when no maker can fill. The relayer inventory check runs **before anything is
signed** — never sign blind. On Unichain Sepolia (chain **1301**), the fallback
quotes v3 pools directly via read-only `eth_call`: factory → four fee tiers →
liquidity check → QuoterV2 exact-input, best output wins. The pool and fee tier
are named in the response.

**Source:**
- `src/lib/server/poros/router.ts` — relayer-first routing; adapter registration
- `src/lib/server/poros/route-adapter.ts` — adapter contract; adapter #1 = Uniswap v3
- `deployments/unichain-sepolia.json` — deployment registry + `parityProbe` keccak pins
- [`FEEDBACK.md`](./FEEDBACK.md) — Uniswap developer feedback (measured values, asks)

**Quote wire (additive):** `routeSource?: "relayer" | "uniswap-v3"` and
`route?: PorosRoute` (adapter, venue chain id, resolved venue token addresses,
pool address, fee tier in true bps `1 | 5 | 30 | 100`, documentation sources).

### Contracts on Unichain Sepolia (1301)

| Role | Address |
| --- | --- |
| Uniswap v3 Factory | `0x1F98431c8aD98523631AE4a59f267346ea31F984` |
| QuoterV2 | `0x6Dd37329A1A225a6Fca658265D460423DCafBF89` |
| SwapRouter02 | `0xd1AAE39293221B77B0C71fBD6dCb7Ea29Bb5B166` |
| WETH | `0x4200000000000000000000000000000000000006` |
| Circle USDC | `0x31d0220469e10c4E71834a79b1f276d740d3768F` |
| USDC/WETH 1 bps pool | `0xE87b0A6C6611119deCF5C4e9203E1c46F561BdAE` |
| USDC/WETH 5 bps pool | `0xBeAD5792bB6C299AB11Eaa425aC3fE11ebA47b3B` |
| USDC/WETH 30 bps pool | `0x8F463126bBEA80A10DF9Bf6FF5455B6B0292B34e` |
| USDC/WETH 100 bps pool | `0xa88bF2bF5583b386B19E73D1a26A5Ab0Fa90f12D` |

Addresses sourced from the Uniswap docs repo, never invented. The Poros lane
uses **Circle USDC / WETH**; the relayer lane uses Skia mocks. The surfaces are
disjoint — Skia MockUSDC has no Uniswap pools (`getPool` returns the zero address).

### Measured probe (read-only `eth_call`, 2026-12-03)

- **10 USDC → 0.000333127406217285 WETH** (1 bps pool)
- **1 WETH → 17,835.950862 USDC** (1 bps pool)

Values drift with pool state; reproduce live:

```bash
# factory: discover the 1 bps pool
cast call 0x1F98431c8aD98523631AE4a59f267346ea31F984 \
  "getPool(address,address,uint24)(address)" \
  0x31d0220469e10c4E71834a79b1f276d740d3768F \
  0x4200000000000000000000000000000000000006 \
  100 --rpc-url https://sepolia.unichain.org

# QuoterV2: exact-input quote, 10 USDC (6 dp) -> WETH
cast call 0x6Dd37329A1A225a6Fca658265D460423DCafBF89 \
  "quoteExactInputSingle((address,address,uint256,uint24,uint160))(uint256,uint160,uint32,uint256)" \
  "(0x31d0220469e10c4E71834a79b1f276d740d3768F,0x4200000000000000000000000000000000000006,10000000,100,0)" \
  --rpc-url https://sepolia.unichain.org
```

### Honest limits

A fallback quote is an **executable venue route, not a Skia maker order**:
`signedIntent` and `settlementMode` are `null`; commit/reveal do not apply. The
caller can execute the route directly against SwapRouter02 — or **through the
API**: SP-03 (PR #19, merged 2026-12-20) implemented the fallback-lane
execution gate (`POST /api/poros/execute`) — `amountOutMinimum` computed from
the quote's own pinned `amountOutRaw` (a stored non-canonical value refuses
fail-closed), tighten-only caller slippage override (default 50 bps,
environment-gated; hard cap 500 bps; out-of-range override = 400, never
clamped), a `slippageGate` evidence block on every stored body, and idempotent
replay semantics. The remaining **F-304** dual-path settle work (venue routing
behind the primary maker lane) stays design intent.

**Relevant commits:** `ed28a09` (Poros fallback router + Uniswap v3 adapter),
`f4784eb` (relayer-first wiring, inventory-check-before-signing), `4aa581d`
(Unichain Sepolia deployment registry + parity probe). Wire-level record:
`docs/ops/poros-fallback-change-list.md`.

## Testnet Deployments

### Ethereum Sepolia
https://sepolia.etherscan.io/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Base Sepolia
https://sepolia.basescan.org/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Arbitrum Sepolia
https://sepolia.arbiscan.io/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Robinhood Testnet
https://explorer.testnet.chain.robinhood.com/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Mantle Sepolia
https://sepolia.mantlescan.xyz/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Ink Sepolia
https://explorer-sepolia.inkonchain.com/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### X Layer Testnet
https://www.okx.com/web3/explorer/xlayer-test/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Monad Testnet
https://testnet.monadvision.com/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

### Unichain Sepolia
https://sepolia.uniscan.xyz/address/0x88672995b2d8D42ae06DE01F68eDD8c09ce0Db42

## Repository Structure

```text
contracts/      Smart contracts
deployments/    Deployment artifacts
docs/           Specifications and protocol documentation
examples/       Example integrations
packages/       Shared libraries
prisma/         Database schema
scripts/        Build and deployment tooling
src/            Application source
tests/          Test suites
```

## Architecture

Current development includes:

- Settlement protocol
- Smart-account integration (ERC-4337)
- Session-key authorization
- Paymaster infrastructure
- OpenAPI specifications
- SDK generation
- MCP integration
- Capability registry

## Development

This repository is under active development.

Additional deployment, API, SDK, documentation, and MCP resources will be published as milestones are completed.

## License

MIT
