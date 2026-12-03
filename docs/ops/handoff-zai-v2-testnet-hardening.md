# Handoff: z.ai v2 — Testnet Hardening (deepseek) — condensed + adoption status

> Stored 2026-11-13 (Task 35). Source: deepseek handoff "stablecoin matrix, RPC redundancy, phase
> sequencing". This file is the adoption record: every section maps to a workstream in
> docs/ops/gameplan-v0.3.0-phase1-hardening.md.

## A. Stablecoin matrix as single source of truth — ADOPTED (WS-C)

- 8 assets (USDC, USDT, DAI, USDS, GHO, LUSD, USDG, USDe) × 7 chains × 3 protocols as one config file
  the routing engine reads at startup.
- Route tuple `{asset, chain, protocol, role, tier, adapter, ref, flags[], conf}`;
  flags: SYN (USDe own risk params), RWA (USDG issuer/chain concentration), THIN (LUSD, GHO thin venues),
  VARIANT (USDT0, USDS-via-DAI), ROUTE_ONLY (SLL allocation — not a user vault), NATIVE (GHO),
  MIGRATING (DAI→USDS), BRIDGED (USDT0, SLL), GOV_PENDING (USDe on X Layer).
- **Tier-3 opt-in gate, explicit:** tier-3 tuples require explicit per-tuple opt-in + a human-reviewed
  probe result before first settlement; engine returns `TIER3_REQUIRES_OPTIN` rather than silently routing.
- Phase 1: matrix loaded but dark (probed for health, not executed).

## B. RPC redundancy — ADOPTED (WS-B), POKT slotted per operator preference

- One primary + one fallback per chain, ≥1 from a different provider family.
- Health check every 30s: latency + block-height staleness + `eth_blockNumber` liveness; stale or erroring
  primary auto-demoted; routing engine + probe predicates use the healthiest endpoint.
- Probe-before-settle within `cache_ttl_sec`; failed probe → route demoted to next tier.
- Registry write at deploy time: deploy script writes factory + child deploy tx hashes into the registry
  in the same flow — the X Layer block-scan recovery is never necessary again (v0.3.0 fix).
- Context: the X Layer nonce-probe misbehavior on the OKX RPC + bot-shielded OKX explorer were the
  warning signs that motivated this section. POKT added as a first-class provider slot where coverage
  probes confirm it (see WS-B table).

## C. Phase 1 / Phase 2 sequencing — ADOPTED (gameplan §1, §2 WS-F)

- Phase 1 = settlement only (transfers, x402, cross-chain routing). Matrix dark.
- Phase 2 (yield via Morpho/Spark/Aave) rolls out per chain, per token, opinionated:
  tier-1 first → tier-2 after a probe-and-settle validation window → tier-3 opt-in only.
- **The gate between phases:** Phase 1 must pass (1) the recovery test, (2) the paymaster policy
  adversarial test, (3) the verification pass on Ethereum/Arbitrum/Base. All three are gates G1/G2/G3.

## D. Mainnet pair deferred — ADOPTED VERBATIM (gameplan §4)

- Do not lock the pair now. Both candidates are supported by the per-chain matrix:
  | Pair | Profile | Fit |
  |---|---|---|
  | Ethereum + Base | USDC-dominant; Aave + Morpho strong, Spark partial | x402-native agentic lane |
  | Ethereum + X Layer | Spark-first (spUSDC, spUSDT, sUSDS, USDG) | OKX distribution, Spark-first settlement lane |
- The decision is a testnet due-diligence OUTPUT, not an input. No rework either way.

## E. Testnet due-diligence checklist — ADOPTED as gates G1–G7 (gameplan §1)

| deepseek item | Gate / owner | State 2026-11-13 |
|---|---|---|
| Sweep signer → sponsor (eth/ink/base/robinhood); re-run fund-paymaster; 4-full/2-partial/1-gated or better | user drips → z.ai re-run | Gated on Sat/Sun drips; fund-paymaster is 7-network capable (Task 34) |
| Verify eth/arb/base with Etherscan V2 (skia-verify) | user, Sat/Sun | UNLOCKED — key stored + smoke-tested (Task 35) |
| OKX/OKLink key for X Layer; probe ink/robinhood Blockscout verification route | user + z.ai | ink/robinhood probed 2026-11-12: verification DISABLED by hosting; Sourcify fallback / accept-unverified decision pending; OKX key pending |
| RPC redundancy: primary + fallback, health check, failover test | z.ai | WS-B — startable now (POKT slots included) |
| Stablecoin matrix validation: probe every tier-1/tier-2 route on-chain, log mismatches | z.ai | WS-C — lands with the SDK hardening |
| Tier-3 gate test: no opt-in → `TIER3_REQUIRES_OPTIN` | z.ai | G5 — with WS-C implementation |
| Paymaster policy adversarial test: sponsored tx violating limits → signer rejects | z.ai | G2 — WS-F probe script owed |
| Recovery test: deliberate `.env` wipe → reconstruct → 5 addresses match | z.ai | G1 — passed 2× live (Tasks 34, 35); scripted drill owed |
| Seed rotation drill: new seeds offline → derive → smoke → retire old | user + z.ai | G6 — Sat/Sun |

deepseek's closing note, adopted as doctrine: the recovery/rotation drills are what make everything else
durable — the swap-over, the smoke tests, the paymaster funding all depend on the ability to re-derive
keys after a wipe. Wipe #5 (2026-11-13) was survived in ~10 minutes with zero cost, which is the proof
the dependency holds.
