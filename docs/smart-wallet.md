# Smart Wallets — Skia's ERC-4337 Account Stack (Step 3)

**Status: LIVE on Arbitrum Sepolia (421614).** Step 3 of the "Additive and
Staged" sequence: account abstraction added ON TOP of the deterministic
settlement stack, with the EOA path untouched as the permanent sovereignty
escape hatch.

## The stack (forked audited sources, never from scratch)

```
canonical EntryPoint v0.7 singleton   0x0000000071727De22E5E9d8BAf0edAc6f37da032
                                      (pre-audited, SAME address on every major
                                       chain — Skia never deploys an EntryPoint)
        ▲ handleOps via the BundlerAdapter (default: Skia self-bundling —
          the backend relayer key submits; SKIA_BUNDLER_RPC_URL swaps in an
          external bundler with zero code changes)
        │
SkiaAccount (SkiaAccountFactory @ 0x61e382D8F5A3bCd3404199B2f9B9a1268bA949Bb,
             salt keccak("skia.accountfactory.v3"))
        ▲ gas paid by
SkiaPaymaster  @ 0xa99BBbD0CFC120Af797EFaa461FFf05F35170357
               (salt keccak("skia.paymaster.v2"), staked + funded, SPONSOR lane;
                on-chain policy = SkiaDefaultPolicy @ 0x1099ee733BDAf0Fc5Bfd416F9159a88F0d6D01B0)
```

- Provenance + per-file diff table: `contracts/src/account/PROVENANCE.md`
  (forks of eth-infinitism/account-abstraction v0.7.0, GPL-3.0 headers kept).
- Verification of the canonical EP: live `getUserOpHash` matches the v0.7 math
  byte-for-byte; `handleOps/getNonce/getSenderAddress/stake-manager` present.

## Key properties

1. **Counterfactual, cross-chain deterministic accounts.**
   `account = CREATE2(SkiaAccountFactory, bytes32(salt), keccak(creationCode ++ (entryPoint, owner)))`.
   No chainId anywhere in the derivation — the same owner key + salt yields the
   SAME account address on every EVM chain (the Step-2 property, carried up).
   Addresses are computable before any deployment, zero gas.
2. **Gasless settlement — sponsorship owned by Skia.**
   SkiaPaymaster is a v0.7 VerifyingPaymaster fork: the backend's verifying
   signer signs sponsorship tickets over the FULL UserOperation + validity
   window. No vendor-hosted paymaster — policy (quotas, who gets gas) never
   leaves Skia. On-chain telemetry: `totalSponsoredWei(account)` +
   `GasSponsored` events; off-chain quota: `SponsoredOp` ledger,
   `SKIA_SPONSOR_DAILY_CAP_ETH` per wallet per UTC day.
3. **Session keys for AI agents (additive on SkiaAccount).**
   `setSessionPolicy(key, expiry, dailyLimitWei, targets, selectors)`:
   - expiry (absolute), 24h rolling native-value cap,
   - target + selector allowlists, enforced in `validateUserOp` AT the
     EntryPoint (not just off-chain),
   - **approvals are OWNER-ONLY**: session policies carry swap/swapAnySender
     selectors; the settlement allowances (maxUint256 to SwapERC20) are
     granted ONCE by the owner in the same sponsored op — session keys can
     never widen any approval,
   - Owner revocation is on-chain (`revokeSessionKey`) and instant.
   Future model (user-chosen restrictions, off-chain tickets, module split):
   `docs/session-key-architecture.md` — DESIGN ONLY, not implemented.
4. **One-op settlement.** The taker-side reveal executes as ONE UserOperation:
   `executeBatch([senderToken, SwapERC20], [0,0], [approve(exact), swap/swapAnySender])`
   inside the account. `msg.sender` inside SwapERC20 is the account, so the
   settlement contract needed ZERO changes (the Step-1 `swapAnySender`
   insight). The account deploys itself lazily with the first op (initCode).
5. **Owner = escape hatch.** The server-custodial owner key is a normal EOA
   key: if 4337 infrastructure ever vanished, the owner can act directly.
6. **On-chain sponsorship policy (drain backstop).** SkiaPaymaster consults a
   swappable `ISponsorPolicy` contract in `validatePaymasterUserOp`; the
   default `SkiaDefaultPolicy` sponsors ONLY settlement operations — targets
   == SwapERC20, ERC20 approvals granted TO SwapERC20, 0-value account
   self-management, and deploy-only ops. Everything else is rejected on-chain
   (EntryPoint AA34) EVEN IF the off-chain verifying signer were compromised.
   Policy-driven, never hardcoded: the owner rebinds policies via the factory
   admin lane (`setSponsorPolicy`) — future sponsor-pays / user-pays /
   merchant-pays / treasury-subsidized policies are new contracts, no
   settlement-path changes.
7. **Bundler abstraction.** All submissions go through `BundlerAdapter`
   (`chain/bundler.ts`): the default `SelfBundlerAdapter` (relayer →
   EntryPoint.handleOps, gas-neutral via postOp refunds) or, when
   `SKIA_BUNDLER_RPC_URL` is set, `RpcBundlerAdapter` (`eth_sendUserOperation`
   v0.7 wire + event polling). No bundler SDK, no hosted service anywhere in
   the tree — the adapter exists so adding one later is configuration.

## API surface (additive)

| Endpoint | Purpose |
|---|---|
| `POST /api/wallets/smart` | create counterfactual account + owner key (testnet custodial) + fund tokens |
| `GET /api/wallets/smart/{address}` | deployment state, session keys, sponsorship ledger |
| `POST /api/wallets/smart/{address}/deploy` | deploy now (normally lazy) |
| `POST /api/wallets/smart/{address}/session-keys` | issue an agent session key (returns the key to the agent) |
| `DELETE /api/wallets/smart/{address}/session-keys/{id}` | revoke on-chain |
| `POST /api/wallets/smart/{address}/userops` | generic sponsored op batch (agentic primitive) |

Reveal is unchanged from the integrator's view — a smart wallet IS the taker:
`senderWallet` = the account address everywhere (quote → commit → reveal).

## Gas economics (observed, Arbitrum Sepolia)

- deploy userOp: ~0.00007 ETH sponsored (creation ≈ 1.7M gas incl. code deposit)
- steady-state swap userOp: ~0.00002–0.00005 ETH
- paymaster deposit float: 0.02 ETH → hundreds of sponsored ops
- the bundler (relayer key) is refunded by the paymaster per bundle
  (beneficiary = relayer), so bundling is cost-neutral

## Runbooks

```bash
cd contracts && forge build                      # compile the fork
bun run contracts:deploy -- --network arbitrum-sepolia   # idempotent; factory/paymaster via SkiaFactory
SKIA_PAYMASTER_DEPOSIT_ETH=0.02 bun run contracts:fund-paymaster -- --network arbitrum-sepolia
bun tool-results/smart-e2e.ts                    # full API E2E (create → session key → gasless swap)
```

Ops notes:
- `SKIA_PAYMASTER_SIGNER_KEY` (off-chain-only verifying signer) — rotate =
  redeploy paymaster at a new salt.
- The escape-hatch gas grant (0.001 ETH from SPONSOR at smart-wallet creation)
  is best-effort; smart wallets trade even with zero ETH.
- Paymaster deposit is the consumable — the sponsor-budget automation keeps it
  fed (below); the manual lane remains `contracts:fund-paymaster`.

## Sponsor budget automation (hardening Task 23)

The DRAW side is bounded by the per-wallet quota (`0.005 ETH/day/wallet`,
`SKIA_SPONSOR_DAILY_CAP_ETH`, enforced in `smart-wallets.ts`). The SUPPLY side
(paymaster float) is automated by `src/lib/server/sponsor-budget.ts`:

- **Monitor**: live EP deposit read + SPONSOR lane balance + today's draw
  (exact string math, no float dust) + daily refill ledger.
- **Alerts**: `PAYMASTER_FLOAT_LOW` (warning), `PAYMASTER_FLOAT_CRITICAL` /
  `SPONSOR_LANE_DRY` (critical, pageable), `SPONSOR_LANE_THIN`,
  `REFILL_CAP_REACHED`, `SPONSOR_KEY_MISSING` (monitor-only posture),
  `WALLET_QUOTA_EXHAUSTED` (info). Alert rows are ledgered hourly-deduped.
- **Auto-refill** (bounded, audited, fail-closed): when the float drops below
  the floor, top up from the SPONSOR lane to `SKIA_PAYMASTER_REFILL_TARGET_ETH`
  (0.05), hard-capped at `SKIA_SPONSOR_REFILL_MAX_PER_DAY_ETH` (0.05)/UTC day,
  always leaving gas dust in the lane, receipt-checked, every refill row in the
  `SponsorBudgetEvent` table. Without `SKIA_SPONSOR_KEY` on a public network it
  refuses to guess (monitor-only, `needs-manual` + runbook line).
- **Surfaces**:
  - `bun run ops:sponsor-budget [--network X] [--auto-refill] [--json]` —
    cron-friendly; exit 1 on outstanding critical alerts.
  - `GET /api/ops/sponsor-budget` — live telemetry (addresses/balances only).
  - `POST /api/ops/sponsor-budget` — one bounded refill; disabled (503) unless
    `SKIA_OPS_TOKEN` is set, then `x-skia-ops-token` gated (401 on mismatch).
- Policy constants are documented in the registry `sponsorBudget` block.
- Chaos coverage: `bun run ops:chaos` (API-level fail-closed cases now;
  funded-gated on-chain runbooks: sponsor-drain→AA31→refill, bundle revert,
  session-key revoke, reveal-reorg).

## Proof (2026-11-01, public RPC)

- tx `0xa6ba43ccfcfa08e044cbaf927907dbb443ff31a5a7fa59f370f52a14c816b78a`:
  relayer → canonical EP; account `0x8bA7…` settled `swap()` with
  - USDC 100.000000 account → relayer
  - DAI 99.841853009417 relayer → account (signerAmount exact)
  - DAI 0.0698892971065919 relayer → TREASURY (= signerAmount × 7/10000)
  - account held ZERO gas; SkiaPaymaster telemetry +0.000070101040888 ETH
- UI E2E second trade tx `0x53828ea4880e21c9192d506ec7fa984770ed761df64742cc8b3d1866cdebbffe`
  (quote → commit → reveal through the app).
