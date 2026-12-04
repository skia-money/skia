# Poros fallback router — wire change list (round-14 pending)

Date: 2026-12-03. Owner: z.ai build, operator approval pending. Status: implemented in code, pending spec round.

This is the in-band record for the Poros fallback router (PRD F-303) and the
Unichain Sepolia wiring (PRD F-302). Per house rules these are ADDITIVE wire
changes only; nothing on existing lanes moved. The changes land in the next
spec round (v0.4.8) — until then this file is the honest record of what the
live wire does.

## 1. Unichain Sepolia wiring (F-302)

- App-chain label `unichain` joins the LIVE set (9 live, 4 dormant).
  Production id 130, settlement testnet id 1301, explorer uniscan.
- `deployments/unichain-sepolia.json` is the registry of record. It was
  written from a byte-parity probe, not from a claim: eth_getCode of all nine
  canonical addresses on 1301 compared against the arbitrum-sepolia reference.
  Result: IDENTICAL on all nine; SwapERC20 runtime is 7019 bytes, matching the
  7,019 B reference byte-for-byte (AC-F301-01 satisfied by independent
  verification). Runtime keccak pins are recorded in the registry
  (`parityProbe.runtimeCodeSha3`).
- Creation tx hashes and block numbers are desk-side and null in the registry
  (same convention as the superseded-pin history rows). A desk commit can fill
  them without changing a single address. `deployedAt` records the
  parity-verification intake date, not the creation timestamp.
- Wired in: network.ts (NetworkKey, gas policy, backed-chain map, viem chain),
  testnet-info.ts (canonical matrix row), capital-registry.ts (deployment
  files + row generation), wallet-types.ts (label + meta), SDK types + dry-run
  chain maps (SDK package version 0.4.0 to 0.4.1), MCP server schema
  (nine-chain lists, quote-plane enum extended to the live set).

## 2. Quote wire changes (F-303) — additive

New OPTIONAL fields on QuoteResponse:

- `routeSource?: "relayer" | "uniswap-v3"` — which lane filled the quote.
  Absent on legacy responses; treat missing as "relayer".
- `route?: PorosRoute` — present iff routeSource is a fallback adapter:
  adapter name, venue chain id, RESOLVED venue-side token addresses, pool
  address, fee tier in true bps (1 | 5 | 30 | 100 for uniswap-v3), and the
  documentation sources for every address involved.

Shape changes on fallback-sourced responses ONLY (relayer responses are
byte-identical to before):

- `unsignedIntent` is null: a venue route is not a maker offer, and inventing
  a signature is never an option (AC-F303-01: no Skia maker signature is
  produced). It stays a signed order on every relayer response.
- `settlementMode` is null: the SwapERC20 rail is not the execution path for a
  venue route; the route block carries the venue facts instead.
- `signerWallet` is the zero address and `protocolFee` is "0"; `dynamicFeeApplied`
  reads "0 bps (venue route — the pool fee is inside the quoted amount)".

New error code:

- `NO_ROUTE` (503, retryable) — a Poros-lane symbol pair (e.g. WETH pairs on
  unichain) with no relayer inventory AND no venue route. One code, one
  meaning: no executable route exists today on either lane.

## 3. Routing rules (as implemented)

- Relayer-first: on chains the active network backs, deployed-token checks and
  the relayer inventory check run BEFORE any signature (never sign blind).
  An inventory shortfall on an adapter-covered chain routes to the venue lane
  instead of failing the quote (AC-F303-02).
- Adapter-covered chains (unichain today) try the venue lane first when the
  relayer lane has no deployment there; stable pairs with no venue route fall
  through to the pre-Poros honest lanes.
- Adapter contract: `src/lib/server/poros/route-adapter.ts`; adapter #1 is
  Uniswap v3 (QuoterV2 exact quotes, best pool across the 1/5/30/100 bps
  tiers, read-only eth_call only). Registering adapter #2 (mock CoW for
  AC-F303-03) is one line in `poros/router.ts`.

## 4. S-1 spike evidence (direct v3 quoting on 1301, 2026-12-03)

Addresses (Uniswap docs repo, never invented):

- Factory 0x1F98431c8aD98523631AE4a59f267346ea31F984, QuoterV2
  0x6Dd37329A1A225a6Fca658265D460423DCafBF89, WETH
  0x4200000000000000000000000000000000000006 (content/protocols/v3/deployments/v3-unichain-deployments.mdx)
- Circle USDC 0x31d0220469e10c4E71834a79b1f276d740d3768F
  (content/unichain/technical-information/contract-addresses.mdx)

Live probe results (read-only):

- eth_chainId 1301; USDC symbol/decimals verified on-chain (USDC, 6).
- USDC/WETH pools exist and are liquid at ALL four tiers
  (1 bps 0xE87b0A6C6611119deCF5C4e9203E1c46F561BdAE, 5 bps
  0xBeAD5792bB6C299AB11Eaa425aC3fE11ebA47b3B, 30 bps
  0x8F463126bBEA80A10DF9Bf6FF5455B6B0292B34e, 100 bps
  0xa88bF2bF5583b386B19E73D1a26A5Ab0Fa90f12D).
- QuoterV2 quoted live: 10 USDC to 0.000333127406217285 WETH; 1 WETH to
  17835.950862 USDC (fee tier 1 bps pool).
- Skia MockUSDC/WETH getPool returns the zero address at 5/30 bps: the mock
  stables have NO Uniswap pools, so the relayer lane (Skia mocks) and the
  Poros lane (Circle USDC / WETH) are cleanly disjoint surfaces.

Probe scripts live in tool-results/ (desk scratch, untracked):
s1-unichain-v3-quote-probe.mjs, s1-codehash-pins.mjs.

## 5. Honest limits (not silently papered over)

- The quote lane is implemented; the EXECUTION lane for venue routes is not.
  A fallback quote is executable by the caller against the venue directly
  (SwapRouter02 0xd1AAE39293221B77B0C71fBD6dCb7Ea29Bb5B166 on 1301, per the
  same docs page); executing it through the API (relayer submits the venue
  swap) is the F-304 dual-path settle work and needs the live relayer run.
- The commit/reveal rail declines venue-route quotes (server, MCP and the
  desk UI all refuse with explicit labels). A stored venue-route row keeps a
  `poros: true` payload in the unsignedIntent column; a dedicated column can
  replace that marker in the next schema pass.
- The active network on Fly stays whatever SKIA_EVM_NETWORK selects; wiring
  1301 makes the chain config-complete (registry, adapter, SDK, MCP) but the
  smoke settle on 1301 (AC-F302-01) and the dual-path proof (F-304) still
  need the funded desk run.
- MCP skia_get_quote returns POROS_ROUTE as a tool error for venue routes
  rather than reshaping a route into a fake signed order.

## 6. Spec round TODO (v0.4.8, next)

- Add routeSource + route (PorosRoute) to QuoteResponse schema.
- null semantics for unsignedIntent/settlementMode on fallback responses.
- NO_ROUTE error code in the registry + generated x-error-codes block.
- `unichain` chain label in the spec's chain tables (1301, uniscan explorer).
