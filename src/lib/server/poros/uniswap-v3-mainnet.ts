/**
 * poros/uniswap-v3-mainnet.ts — the chain-130 (Unichain mainnet) venue config.
 * Pre-registration (SP-07, 2026-12-20) → REGISTERED at the cutover commit
 * (2026-12-28): "unichain-mainnet" is a ChainId (wallet-types.ts), CHAIN_CONFIGS
 * includes it (uniswap-v3.ts), and the measured anchor policy below is pinned —
 * docs/ops/unichain-mainnet-config.md §9 steps 1+3, §11. The "WHAT THIS IS NOT"
 * list below is the HISTORICAL pre-registration record; what REMAINS deliberately
 * unchanged: rpcSubmission is STILL null (§9 step 4 — SLA provider provisioning,
 * operator account) and POROS_EXECUTE_ENABLED is STILL OFF (Gate B — quotes,
 * never execution). Post-broadcast evidence: the deployed 130 set matches the
 * predicted manifest (independent verify receipt 25/25 core gates, sha256
 * e9f661e8…, docs/workstreams/receipts/sp08-mainnet-verify-2026-12-29.json).
 *
 * WHAT THIS IS: the pinned venue address set + the RPC policy + the mock-spec
 * guard for the Unichain MAINNET venue lane, as verified data. The SP-07
 * parity probe (scripts/sp07-mainnet-parity.ts) validates every pin on-chain
 * BEFORE anything on the platform can touch 130 — and it DID: the 2026-12-21
 * run is VERIFIED (evidence tool-results/sp07-mainnet-parity/
 * parity-1797817339526.json, sha256 53e2ff0bdb957305ee923f904bc28e86a861fb6
 * 03fc6e41cfd8f47a8d1247f8e; record §10).
 *
 * WHAT THIS IS NOT — deliberately, and enforced:
 *   - NOT registered. CHAIN_CONFIGS (uniswap-v3.ts) does not include this
 *     chain, and this module deliberately does NOT extend AdapterChainConfig
 *     (whose chainId: ChainId member would make registration the only
 *     compile-able next step). No quote, execution or settlement surface can
 *     reach 130 through the adapter. Registering the config IS the cutover —
 *     a SEPARATE, reviewed commit that lands AFTER the measured anchor
 *     re-pin is in, never silent.
 *   - NOT a ChainId. wallet-types.ts has no "unichain-mainnet" label yet;
 *     promotion to ChainId and registration land together (deliberate
 *     friction against a silent mainnet cutover).
 *   - NOT executable. anchorMaxLagBlocks / anchorMaxLagSeconds are
 *     DELIBERATELY ABSENT here: the executor refuses fail-closed (501
 *     NOT_IMPLEMENTED) for a chain whose staleness policy is not pinned
 *     (route-adapter.ts contract), so even a premature cutover cannot
 *     authorize a 130 execution before the measured cadence re-pin.
 *   - NOT submittable. rpcSubmission is null: the relayer's nonce-sensitive
 *     swaps never ride a load-balanced public endpoint; a dedicated SLA
 *     provider (QuickNode publishes a 99.99% SLA on Unichain; Alchemy
 *     supports it) is a REQUIRED Gate-A pre-broadcast provisioning step.
 *     POROS_EXECUTE_ENABLED stays OFF regardless (Gate B: SP-03 landed via
 *     PR #19, 2026-12-20; the remaining blockers — SP-02 durable state,
 *     SP-04, MG1-8, SP-08, real auth — are named in
 *     docs/ops/mainnet-topology.md).
 *
 * THE RPC CALL (SP-07 recorded decision, 2026-12-20):
 *   - primaryRead: Pocket — the only one of the two public endpoints built
 *     for sustained traffic (provider-published 2,000 req/IP/min,
 *     multi-supplier routing). The shared Fly egress IP against that per-IP
 *     limit is a MEASURED risk, recorded — not assumed away.
 *   - verificationReference: Unichain's native public endpoint — documented
 *     as rate-limited and not for production; probe + evidence
 *     re-verification only, never the sole production RPC.
 *   - CONSISTENCY POLICY, binding on every provider: quote evidence pins the
 *     provider identity + the anchor block NUMBER AND HASH (a number alone
 *     cannot detect a lagging or reorged head); freshness re-reads ride the
 *     SAME provider that supplied the evidence, or a MEASURED cross-provider
 *     tolerance; onboarding any future provider requires the probe's P2
 *     hash-at-height gate. The adapter wire currently carries blockNumber
 *     only — the anchor blockHash field is the NAMED additive follow-up, and
 *     the probe carries the discipline until it lands.
 *   - FLASHBLOCKS: Unichain is OP-stack with ~200ms preconfirmations —
 *     "latest" can be a preconfirmed flashblock, not a settled block.
 *     Authorization anchors target SETTLED heads; the latest-2 quote anchor
 *     + the seconds axis stay the provisional posture, and the MEASURED
 *     cadence run re-pins lagBlocks/lagSeconds BEFORE any 130 execution (the
 *     §5.4/§9 discipline that pinned 1301's 99/45, mirrored; the probe
 *     records the inputs, the pin lands as its own reviewed commit).
 *
 * Every address below is docs-pinned (Uniswap docs repo / Circle) — never
 * invented — and carries its EIP-55 checksum form, promoted VERBATIM from
 * the verified parity run's own P3 output (same evidence as above); casing
 * never changes an address, and the citation strings keep the delivered
 * casing (they quote the docs pages). On-chain identity (symbol/decimals
 * read FROM the contracts) must match these pins before the config can ride
 * anything — no assumed tickers (the phase0 rule).
 */

import { getAddress } from "viem";

export const UNICHAIN_MAINNET_CHAIN_LABEL = "unichain-mainnet" as const;
export const UNICHAIN_MAINNET_CHAIN_ID_NUMERIC = 130 as const;

/** SP-07 RPC decision (docs/ops/unichain-mainnet-config.md §2). submission is
 *  DELIBERATELY null — see the header; a public endpoint never carries
 *  relayer-submitted swaps. */
export const UNICHAIN_MAINNET_RPC = {
  primaryRead: "https://unichain.api.pocket.network",
  verificationReference: "https://mainnet.unichain.org",
  submission: null as string | null,
} as const;

/**
 * AC-F304-a anchor-freshness policy for chain 130 — the MEASURED re-pin
 * (docs/ops/unichain-mainnet-config.md §9 step 1 + §11 derivation;
 * the 1301 §5.4 discipline that pinned 99/45, mirrored):
 *   - measured cadence 51.018 blocks/min (mean 1.176 s/block, no backward
 *     head — SP-07 P8, 2026-12-21, parity-1797817339526.json); corroborated
 *     at the broadcast blocks (67733543→67733644 = 101 blocks / 101 s).
 *   - measured provider head age ≤ 2 s on BOTH endpoints (P2b,
 *     parity-1798168322025.json, 2026-12-25) ≈ ≤ 2 blocks.
 *   - lagBlocks = 2 (measured head-age ceiling) + 77 (blocks produced during
 *     the 90 s quote TTL: ceil(51.018/60 × 90)) + 1 (stated margin) = 80 —
 *     a quote that passed the TTL gate is no longer refused for block-lag
 *     the TTL itself produced; the axis remains reorg/partition protection.
 *   - lagSeconds = 45, CONFIRMED by measurement (≤ 2 s observed freshness vs
 *     the 45 s quote-age ceiling); the axis is quote-age (now − createdAt)
 *     and catches what the blocks axis cannot; hard bound 90 (the TTL;
 *     QUOTE_EXPIRED is ordered BEFORE this gate); ANCHOR_STALE recurring on
 *     FRESH quotes is the §9 re-pin trigger (stop → Phase C → re-pin → resume).
 * Settled-head posture, stated explicitly: authorization anchors target
 * SETTLED heads; the flashblocks caveat rides until the anchor blockHash
 * field lands (the named additive follow-up).
 */
export const UNICHAIN_MAINNET_ANCHOR_POLICY = {
  anchorMaxLagBlocks: 80,
  anchorMaxLagSeconds: 45,
} as const;

export interface UniswapMainnetVenueToken {
  /** UPPER symbol on the venue lane. */
  symbol: string;
  /** Docs-pinned address in EIP-55 form (promoted from the verified SP-07
   *  probe run's P3 output; checksummed() re-validates). */
  address: string;
  decimals: number;
  /** Where the address is pinned. Never invented, never empty. */
  source: string;
}

/** The venue-lane token set on 130. The Poros lane serves ANY Uniswap v3 pair
 *  with venue liquidity (the standing scope model) — this map is the CLOSED
 *  seed set (USDC/WETH, the pair the desk runs ride); extending it = adding a
 *  docs-pinned row + re-running the SP-07 probe. The maker/relayer lane is
 *  the SEVEN stables at par and is NOT touched by this config. */
export const UNICHAIN_MAINNET_TOKENS: Record<string, UniswapMainnetVenueToken> = {
  USDC: {
    symbol: "USDC",
    address: "0x078D782b760474a361dDA0AF3839290b0EF57AD6",
    decimals: 6,
    source:
      "Circle USDC on Unichain mainnet — Uniswap docs repo, content/unichain/technical-information/contract-addresses.mdx (mainnet column); independently cross-checked by the Qwen red-team pass 2026-12-20; on-chain identity verified by the SP-07 probe (symbol/decimals read from the contract).",
  },
  WETH: {
    symbol: "WETH",
    address: "0x4200000000000000000000000000000000000006",
    decimals: 18,
    source:
      "Wrapped native (OP-stack WETH9 predeploy) — Uniswap docs repo, content/protocols/v3/deployments/v3-unichain-deployments.mdx (Unichain mainnet). The ONE pin that does NOT change across the 1301 → 130 cutover.",
  },
};

/** Uniswap v3 Factory on Unichain mainnet (docs-pinned). */
export const UNICHAIN_MAINNET_FACTORY = "0x1F98400000000000000000000000000000000003";
/** QuoterV2 on Unichain mainnet (docs-pinned). */
export const UNICHAIN_MAINNET_QUOTER_V2 = "0x385A5cf5F83e99f7BB2852b6A19C3538b9FA7658";
/** SwapRouter02 on Unichain mainnet — the execution-lane router pin (F-304
 *  shape: the quote lane never touches it; adapters stay READ-ONLY). */
export const UNICHAIN_MAINNET_SWAP_ROUTER_02 = "0x73855d06DE49d0fe4A9c42636Ba96c62da12FF9C";

export const UNICHAIN_MAINNET_FEE_TIERS = [100, 500, 3000, 10000] as const;

export const UNICHAIN_MAINNET_SOURCES = [
  "Uniswap docs repo, content/protocols/v3/deployments/v3-unichain-deployments.mdx — Factory 0x1f98400000000000000000000000000000000003, QuoterV2 0x385a5cf5f83e99f7bb2852b6a19c3538b9fa7658, SwapRouter02 0x73855d06de49d0fe4a9c42636ba96c62da12ff9c, WETH 0x4200000000000000000000000000000000000006 (Unichain mainnet column)",
  "Uniswap docs repo, content/unichain/technical-information/contract-addresses.mdx — Circle USDC 0x078d782b760474a361dda0af3839290b0ef57ad6 (Unichain mainnet)",
  "Cross-check record: Copilot proposal + Qwen red-team verification (2026-12-20) — the FULL venue set changes at the 1301 → 130 cutover; only WETH (OP-stack predeploy) stays",
  "SP-07 parity probe — scripts/sp07-mainnet-parity.ts verifies every pin on-chain (code parity + identity reads + pool discovery + cross-provider quote parity) BEFORE this config can ride anything — RUN 2026-12-21, VERIFIED (record §10)",
];

/**
 * The static half of the mock-spec filter: the mainnet venue lane is a CLOSED,
 * docs-pinned set — the SKIA fixture/mock class (relabeled in phase0,
 * capital-registry.ts; an "attested" mock is impossible by invariant there)
 * is rejected BY NAME here, and every pin must carry a source and resolve as
 * an EIP-55 address. A mock can never ride chain 130 through this config.
 * The runtime half lives in the probe (identity reads from the contracts).
 */
const FORBIDDEN_MAINNET_SYMBOLS = new Set(["MOCKUSDC", "MOCKDAI", "MOCKYUSD", "MOCKSTKUSD"]);

/** EIP-55 checksum form of a pinned address (throws on malformed input). */
export function checksummed(address: string): string {
  return getAddress(address);
}

export function assertMainnetVenueSpec(): void {
  const seen = new Set<string>();
  for (const [key, token] of Object.entries(UNICHAIN_MAINNET_TOKENS)) {
    if (key !== token.symbol) {
      throw new Error(`mainnet venue spec: map key ${key} != token symbol ${token.symbol}`);
    }
    if (FORBIDDEN_MAINNET_SYMBOLS.has(token.symbol.toUpperCase())) {
      throw new Error(`mainnet venue spec: fixture/mock symbol ${token.symbol} can never ride chain 130`);
    }
    if (!token.source || token.source.trim().length < 24) {
      throw new Error(`mainnet venue spec: ${token.symbol} pin carries no real source`);
    }
    const c = checksummed(token.address); // throws on malformed
    if (seen.has(c.toLowerCase())) {
      throw new Error(`mainnet venue spec: duplicate address ${c}`);
    }
    seen.add(c.toLowerCase());
    if (!Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 18) {
      throw new Error(`mainnet venue spec: ${token.symbol} decimals out of range`);
    }
  }
  const infra = [
    ["FACTORY", UNICHAIN_MAINNET_FACTORY],
    ["QUOTER_V2", UNICHAIN_MAINNET_QUOTER_V2],
    ["SWAP_ROUTER_02", UNICHAIN_MAINNET_SWAP_ROUTER_02],
  ] as const;
  for (const [name, addr] of infra) {
    checksummed(addr); // throws on malformed
    if (seen.has(addr.toLowerCase())) {
      throw new Error(`mainnet venue spec: ${name} duplicates a token address`);
    }
    seen.add(addr.toLowerCase());
  }
}

/** One capital-registry listing row (the shape the snapshot records carry). */
export interface ListingCrossCheckRow {
  chainIdNumeric: number | null;
  symbol: string | null;
  contractAddress: string | null;
  listingStatus: string | null;
}

/**
 * SP-07 §5 cutover guard — the registry cross-check (the SECOND static guard):
 * NO fixture/testnet `listingStatus` row may resolve onto the 130 venue lane.
 * A registry row that claims chain 130 must carry a non-mock symbol and point
 * at EXACTLY the closed pinned venue token set; anything else fails closed.
 * Rows on other chains are not this lane's business and pass untouched.
 */
export function assertListingCrossCheck(rows: ReadonlyArray<ListingCrossCheckRow>): void {
  const pinned = new Set(Object.values(UNICHAIN_MAINNET_TOKENS).map((t) => t.address.toLowerCase()));
  for (const row of rows) {
    if (row.chainIdNumeric !== UNICHAIN_MAINNET_CHAIN_ID_NUMERIC) continue;
    const sym = (row.symbol ?? "").toUpperCase();
    if (FORBIDDEN_MAINNET_SYMBOLS.has(sym)) {
      throw new Error(
        `listing cross-check: fixture/mock listing "${row.symbol}" can never resolve onto the 130 venue lane`
      );
    }
    if (!row.contractAddress || !pinned.has(row.contractAddress.toLowerCase())) {
      throw new Error(
        `listing cross-check: chain-130 listing ${row.contractAddress ?? "(none)"} is not in the closed pinned venue set`
      );
    }
  }
}
