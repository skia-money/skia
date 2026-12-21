# Unichain mainnet (chain 130) — venue config, the RPC call, and the SP-07 verification record

Date: 2026-12-20. Status: SP-07 config PRE-REGISTRATION landed (config + probe + this record); the parity probe is the acceptance gate. Owner: z.ai build, operator approval pending. This file is the honest record of what is wired (config-as-data) and what is deliberately not (anything that can touch 130).

## 1. What SP-07 is

The venue lane (Poros) is ANY Uniswap v3 pair with venue liquidity — the venue CONTRACTS on 130 are external and immutable, so SP-07 verifies our PINS of them, not our deployment. "Simulate it, don't discover it on-chain" is SP-01's rule (our own cascade); SP-07's rule is "verify the pins before anything rides them." Deliverables in this change:

- `src/lib/server/poros/uniswap-v3-mainnet.ts` — the five docs-pinned pins + the RPC decision + the mock-spec guard, as PRE-REGISTRATION data (not in `CHAIN_CONFIGS`, not a `ChainId`, no anchor policy, no submission endpoint — each absence deliberate, see §6).
- `scripts/sp07-mainnet-parity.ts` — the read-only probe (no keys, no broadcast).
- This record.

## 2. The RPC call (the SP-07 decision, 2026-12-20)

| Function | Provider | Why |
|---|---|---|
| Reads (quote lane, probes) | **Pocket** — `https://unichain.api.pocket.network` | The only one of the two public endpoints built for sustained traffic: provider-published 2,000 req/IP/min, multi-supplier routing. The shared Fly egress IP against that per-IP limit is a MEASURED risk, recorded — not assumed away. |
| Independent verification reference | **Native** — `https://mainnet.unichain.org` | Uniswap's documented endpoint is rate-limited and explicitly not for production. Probe + evidence re-verification only; never the sole production RPC. |
| Transaction submission | **null — deliberately unset** | The relayer's nonce-sensitive swaps never ride a load-balanced public endpoint. A dedicated SLA provider (QuickNode publishes a 99.99% SLA on Unichain; Alchemy supports it) is a REQUIRED Gate-A pre-broadcast provisioning step — the vendor account is the operator's call. |

Reads and submission are different jobs (Copilot's architecture, adopted): reads can be sovereign; submission wants reliable propagation and clean nonce management. `POROS_EXECUTE_ENABLED` stays OFF regardless — Gate B has its own blockers.

## 3. The five pins — and the full testnet → mainnet delta

| Contract | 1301 (Sepolia, current) | 130 (mainnet, SP-07) |
|---|---|---|
| Factory | `0x1F98431c8aD98523631AE4a59f267346ea31F984` | `0x1f98400000000000000000000000000000000003` |
| QuoterV2 | `0x6Dd37329A1A225a6Fca658265D460423DCafBF89` | `0x385a5cf5f83e99f7bb2852b6a19c3538b9fa7658` |
| SwapRouter02 | `0xd1AAE39293221B77B0C71fBD6dCb7Ea29Bb5B166` | `0x73855d06de49d0fe4a9c42636ba96c62da12ff9c` |
| USDC (Circle) | `0x31d0220469e10c4E71834a79b1f276d740d3768F` | `0x078d782b760474a361dda0af3839290b0ef57ad6` |
| WETH | `0x4200000000000000000000000000000000000006` | `0x4200000000000000000000000000000000000006` (unchanged — OP-stack predeploy) |

THE RULE THE TABLE NAMES (Qwen, 2026-12-20): the WHOLE venue set changes at the cutover, not just the router — Copilot's "SwapRouter02 differs" understated it. "Never carry testnet addresses to mainnet" applies to the FULL set. Sources: Uniswap docs repo (`content/protocols/v3/deployments/v3-unichain-deployments.mdx`, `content/unichain/technical-information/contract-addresses.mdx`); the four Copilot pins verified by the Qwen red-team pass, which supplied the USDC pin Copilot left unverified. Every pin is verified on-chain by the probe (P3/P5/P6/P7) before anything rides it. Addresses are stored in the exact casing delivered by the review chain; the probe prints the EIP-55 forms and pins runtime codehashes — casing never changes an address.

## 4. Consistency policy (binding on every provider, landed or future)

- Quote evidence pins the provider identity + the anchor block NUMBER **AND HASH**. A number alone cannot detect a lagging or reorged head; a hash can (Qwen: pin quote evidence to a provider + block hash, and re-read freshness against the same provider or a measured cross-provider tolerance). The adapter wire currently carries `blockNumber` only — the anchor `blockHash` field is the NAMED additive follow-up; the probe carries the discipline until it lands.
- Provider onboarding requires the probe's P2 hash-at-height gate: heads from two endpoints differ over time by sequencing alone, so block-number deltas prove nothing — the BLOCK HASH at the common height must match.
- Flashblocks (Unichain = OP-stack + ~200ms preconfirmations): "latest" can be a preconfirmed flashblock, not a settled block. Authorization anchors target SETTLED heads; the latest-2 quote anchor + the seconds axis stay the provisional posture, and the MEASURED cadence run re-pins `lagBlocks`/`lagSeconds` BEFORE any 130 execution (the §5.4/§9 discipline that pinned 1301's 99/45, mirrored; the probe's P8 records the inputs, the pin lands as its own reviewed commit).
- The boundary, verbatim from Copilot and adopted as SP-07 doctrine: **RPC providers supply observations; Skia determines whether those observations satisfy its execution policy.**

## 5. The mock-spec filter (mechanized, two halves)

- Static (`assertMainnetVenueSpec()`, runs first in the probe): the mainnet venue set is a CLOSED, docs-pinned set — every pin must carry a real source, resolve as an EIP-55 address, and the SKIA fixture/mock class (MockUSDC / MockDAI / MOCKYUSD / MOCKSTKUSD, relabeled in phase0) is rejected BY NAME. A mock can never ride chain 130 through this config.
- Runtime (probe P5): `symbol()`/`decimals()`/`name()` read FROM the contracts themselves must match the pins exactly — no assumed tickers (the phase0 rule). A fixture cannot fake Circle's mainnet address + identity + cross-provider code parity (P3).
- At cutover (the registration commit), the registry cross-check joins as the second static guard: no fixture/testnet `listingStatus` row may resolve onto the 130 venue lane.

## 6. What this deliberately does NOT do

- NOT registered into `CHAIN_CONFIGS` — no quote, execution, or settlement surface can reach 130 through the adapter. Registering the config IS the cutover: a SEPARATE, reviewed commit after the parity run + the measured anchor re-pin, never silent.
- NOT a `ChainId` — `wallet-types.ts` untouched; promotion to ChainId and registration land together (deliberate friction against a silent mainnet cutover).
- NOT executable — `anchorMaxLagBlocks`/`anchorMaxLagSeconds` deliberately ABSENT: the executor refuses fail-closed (501 `NOT_IMPLEMENTED`) for a chain without a pinned staleness policy, so even a premature cutover cannot authorize a 130 execution.
- NOT submittable — `rpcSubmission` null until an SLA provider is provisioned (§2); `POROS_EXECUTE_ENABLED` stays OFF (Gate B: SP-03 review/merge on `sp03/min-out-gate` @ `fefe96c` + SP-02 durable state are the load-bearing blockers).
- SP-01 relationship: INDEPENDENT. SP-07 is venue-side (external Uniswap contracts, verified on-chain); SP-01 is Skia-side (our own CREATE2 factory→children cascade — offline math, RPC-independent per Qwen). Neither gates the other; SP-01 remains open.

## 7. Runbook

```
bun scripts/sp07-mainnet-parity.ts [--samples 20] [--interval-ms 1000] [--quote-amount-in 1000000] [--skip-cadence]
```

- READ-ONLY (`eth_chainId`, `eth_blockNumber`, `eth_getBlockByNumber`, `eth_getCode`, `eth_getStorageAt`, `eth_call`). No private keys touched, nothing broadcast, no writes outside `tool-results/`. Safe on the operator Mac.
- Exit 0 = VERIFIED (verified absences — e.g. a zero-liquidity tier — are records, not failures); 1 = FAILED or UNKNOWN (evidence is STILL WRITTEN — the failure IS the record); 2 = usage error.
- Evidence: `tool-results/sp07-mainnet-parity/parity-<epoch>.json` + `SHA256SUMS`. The artifact carries the config snapshot, the pre-probe operator evidence, and every phase row.

## 8. Pre-probe operator evidence (2026-12-20, Pete's terminal)

- `eth_chainId` → `0x82` (130) on BOTH endpoints.
- `eth_blockNumber` sequential reads: native `0x3ff5848`, then Pocket `0x3ff585d` — 21 blocks apart across two manual commands on a ~1s/block chain: sequencing, not provider lag. The decisive consistency test is the probe's P2 hash-at-height, not block-number deltas.
- `eth_getCode` on the Factory ran on both (bytecode too large to paste — the probe pins code HASHES instead of pasting bytecode).

## 9. After a PASS — the Gate-A path, in order

1. Measured cadence re-pin (P8 inputs → the reviewed pin commit; the anchor policy stops being unset; the settled-head posture stated explicitly).
2. SP-01 (Skia-side CREATE2 simulation of OUR cascade — offline, independent).
3. The cutover commit: ChainId promotion + `CHAIN_CONFIGS` registration + the `listingStatus` cross-check guard — separate, reviewed, never silent.
4. Submission provider provisioning (operator account; SLA-backed) — pre-broadcast.
5. Broadcast + explorer verify → `deployments/unichain-mainnet.json` with keccak pins.

Wordings stay honest throughout: "contracts deployed", never "service live"; unaudited; caps; no user funds until Gate B clears its blockers.
