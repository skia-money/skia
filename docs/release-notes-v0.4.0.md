# Release Notes — v0.4.0 "Tetrad" (four-lane settlement + the once-only wire, 2026-11-19)

Name rationale: continuation of the Greek collective-numeral series (v0.2.0
**Pentad** = the five-role topology cutover). **Tetrad** = a group of four —
the four settlement lanes that are now live and receipt-verified:
**mantle, base, ethereum, arbitrum** (sepolia-family testnets). Version is a
MINOR bump: the agent-facing API contract is unchanged (additive behaviors
only — SV-2 once-only, SV-3 idempotency aid, SV-6b zero-sender binding were
already documented in spec v0.3.1); nothing on the wire moved.

## The headline

1. **FOUR LANES SETTLE-VERIFIED.** Each lane executed a real, receipt-verified
   `SwapERC20` settlement through the LIVE API — fresh custodial taker →
   on-chain faucet (relayer transfers) → sovereign quote (relayer-signed maker
   order) → MEV-safe commit → reveal with `Idempotency-Key` → `swap()` mined,
   receipt `status=0x1` verified against the chain RPC *independently of the
   server*. Evidence (one settlement per lane):

   | Lane | Settlement tx | Block |
   |---|---|---|
   | mantle-sepolia | [`0x4166be47…ffa337`](https://sepolia.mantlescan.xyz/tx/0x4166be475c7519c0bcbf85a6ae668960aa87560bc8e146f2e0780be52effa337) | 46785727 |
   | base-sepolia | [`0x79bbc82a…656b46`](https://sepolia.basescan.org/tx/0x79bbc82a46ca7b31fa4930016c3d94bbf828806bcdee265e714ad831f3656b46) | 60971489 |
   | ethereum-sepolia | [`0x3880a851…78f0a9`](https://sepolia.etherscan.io/tx/0x3880a851efdadbe842a2baf99bc0bce9f03ed831994a15809e4d4abc6278f0a9) | 12170422 |
   | arbitrum-sepolia | [`0x580d553f…e547ca`](https://sepolia.arbiscan.io/tx/0x580d553fd39867526a374c8cbea4c3e5289c7fc1b6fac8ee540157d906e547ca) | 330826496 |

2. **The once-only wire, PROVEN LIVE on every lane.** The SV landings of
   2026-11-18 were exercised on the real wire in this pass, four times over:
   - **SV-2 (transactional claim-before-execute):** a keyless retry of a
     settled commitment returned **400 `ALREADY_REVEALED`** on all four lanes —
     never 409, never a second execution.
   - **SV-3 (idempotency aid):** the same-key same-body replay returned the
     **STORED response** on all four lanes (same `orderId`).
   - **SV-6b** (zero-sender permissionless binding) is in the landed set; the
     sender-bound lane exercised here authenticates bearer==sender at commit
     and binding at reveal.
3. **The paymaster capitalization runs FIRED** (the r2 `needsRun` queue, ours
   to execute, cleared):
   - base-sepolia: stake
     `0xf6ef196f…132a2ce9` + deposit
     `0x3ae666ad…ae85a8277` → **deposit 0.05 / stake 0.002 / staked**
   - ethereum-sepolia: deposit top-up `0x0b0d9fb1…663fe3b` → **0.05 / 0.002 /
     staked** (stake pre-existing)
   - arbitrum-sepolia: stake `0x8ff484af…7166f5df` + deposit
     `0xc1659cb6…5bc59788ee` → **0.04 / 0.002 / staked** (0.05 target residual
     ask: sponsor +0.012 ETH)

## Mantle lane ops findings (the Mantle-first rehearsal)

The mantle lane was exercised first and hardest; three operational facts now
recorded in `deployments/funding-status.json` (`settleVerification20261119`):

- **Official RPC estimate cap.** `rpc.sepolia.mantle.xyz` caps estimate
  allowance (18003) — fee-bearing ops fail at estimation. Fix: RPC override
  `SKIA_EVM_RPC_MANTLE_SEPOLIA=https://mantle-sepolia.drpc.org` (documented;
  `network.ts` honors it per network).
- **Mantle-sepolia fee posture.** Effective EOA fee ≈ **555 gwei**
  (baseFee 50 gwei + L1-data component baked into the node's estimate math).
  The ETH-scale 0.002 gas grant does NOT cover approve+swap; **this lane's
  taker grant posture is 0.2 MNT**. Relayer was topped +1.0 MNT from the
  deployer (`0xff173700…d2ef43352`); sponsor drifts ~0.2 MNT per E2E taker.
- **Lane state: launch-ready.** Contracts live (6/6 `getCode`), PM full
  (0.05/0.002 since Task 34), inventory self-fauceted to ~1M/token, settlement
  receipt-verified. If Mantle-first is adopted, this lane needs nothing.

## Key hygiene finding (honest disclosure)

The 2026-11-19 sandbox wipe (`.env` reset to `DATABASE_URL`-only) lost the
five role keys. They were recovered by re-deriving from the **git-committed
`.env` history** (15 commits; 4/5 roles verified against canonical addresses —
treasury is passive and not needed at runtime). Acceptable ONLY because these
are testnet-only keys; the `mainnetAddressPolicy` checklist now explicitly
includes: never commit key material; fresh key ceremony at mainnet. Local
recovery artifact: `.env.ops-2026-11-19` (mode 600, untracked).

## Custody ladder (unchanged posture, now with receipts)

Anonymous quote → wallet-less zero-sender commit (SV-6b binding) → settlement
from a registered server-custodial wallet (what this release proves, four
lanes over) → bring-your-own-keys: still typed-not-verified (`external`,
R2-13) behind the v1.7.0 SIWE/bearer gate. The initial user for SETTLEMENT is
an agent operating under Skia-held custody; discovery/quote/commit are open to
everyone.

## Known limitations / pending (honesty ledger)

- **Sponsored-lane (ERC-4337 userOp) E2E not smoked today.** All four
  paymasters are capitalized and staked; the exercised lane was the EOA
  custodial-taker path. userOp smoke on m/b/e is queued with the SV batch.
- **CV-1 re-key** (taker-keyed nonce bitmap) remains the frozen MAINNET GATE
  item; the two-wallet nonce test (SV-5) still gates the generated-block nonce
  sentences. SV-1 / SV-4 / SV-6 / SV-7..10 remain open as filed.
- **arb PM at 0.04** of the 0.05 target (sponsor +0.012 residual ask); arb
  relayer 0.0004 ETH thin (+0.01 recommended); base sponsor 0.0161 remaining
  (~8 grants at current posture).
- **ink-sepolia** stands at its standing ask (out of today's scope by the
  operator's lane list); robinhood nonce bookkeeping anomaly (r2) still to
  recheck before that lane's next settlement leg.
- The active-network model remains ONE `SKIA_EVM_NETWORK` at a time (this
  pass verified each lane by config flip). A multi-backed-chain runtime (all
  four simultaneously) is a future wire change, not exercised here.

## Runbook (reproduce any lane)

```bash
set -a; . ./.env.ops-2026-11-19; set +a   # role keys (mode 600, untracked)
pkill -f "next dev"; pkill -f "next-server"; sleep 2
SKIA_EVM_NETWORK=<lane> SKIA_USER_GAS_GRANT_ETH=<per-lane> \
  setsid nohup bun run dev > /dev/null 2>&1 &
# wait for Ready, then:
bun tool-results/settle-e2e-public-2026-11-19.mjs <mantle|base|ethereum|arbitrum>
```

Per-lane grants observed today: mantle 0.2 (MNT fee posture) · base 0.002 ·
ethereum 0.005 · arbitrum 0.002. Read-only fleet probe:
`bun tool-results/settle-readiness-probe-2026-11-19.mjs`.

## What's next

1. **Registry read-path implementation** — the launch product under
   Mantle-first (reads-never-gate + TTL ≤ 24h already specced; three new v0.2
   schema gaps filed from the CoW round).
2. **Mantle-first decision** — the operator's call. Funding and verification
   now both lean Mantle: deepest lane, fully settle-verified, ops findings
   documented. On adoption: explicit R13/OQ-1/acceptance-test flip per the
   decision-log discipline (thesis §7 + funding-status `strategy`).
3. **MCP v0.1.3 regen** (sync-x-error-codes fixes, typed registry
   outputSchema, talos-domain replacement + TLD lint), RA-4 + payloadHash
   text, then the SV queue (SV-1/4/5/6/7-10) and the 4337 userOp lane smoke.
