# Unichain mainnet (chain 130) — venue config, the RPC call, and the SP-07 verification record

Date: 2026-12-20 (acceptance-gate run 2026-12-21). Status: SP-07 config PRE-REGISTRATION landed (config + probe + this record); the parity run is EXECUTED and VERIFIED (§10) — the acceptance gate is SATISFIED. Registration remains a separate reviewed commit. Owner: z.ai build, operator approval pending. This file is the honest record of what is wired (config-as-data) and what is deliberately not (anything that can touch 130).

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

THE RULE THE TABLE NAMES (Qwen, 2026-12-20): the WHOLE venue set changes at the cutover, not just the router — Copilot's "SwapRouter02 differs" understated it. "Never carry testnet addresses to mainnet" applies to the FULL set. Sources: Uniswap docs repo (`content/protocols/v3/deployments/v3-unichain-deployments.mdx`, `content/unichain/technical-information/contract-addresses.mdx`); the four Copilot pins verified by the Qwen red-team pass, which supplied the USDC pin Copilot left unverified. Every pin is verified on-chain by the probe (P3/P5/P6/P7) before anything rides it. Addresses were stored in the exact casing delivered by the review chain; after the verified run (§10) the pins were promoted to their EIP-55 forms — the probe's own output, casing never changes an address. The table above keeps the delivered casing; the config constants carry the EIP-55 forms.

## 4. Consistency policy (binding on every provider, landed or future)

- Quote evidence pins the provider identity + the anchor block NUMBER **AND HASH**. A number alone cannot detect a lagging or reorged head; a hash can (Qwen: pin quote evidence to a provider + block hash, and re-read freshness against the same provider or a measured cross-provider tolerance). The adapter wire currently carries `blockNumber` only — the anchor `blockHash` field is the NAMED additive follow-up; the probe carries the discipline until it lands.
- Provider onboarding requires the probe's P2 hash-at-height gate: heads from two endpoints differ over time by sequencing alone, so block-number deltas prove nothing — the BLOCK HASH at the common height must match.
- Flashblocks (Unichain = OP-stack + ~200ms preconfirmations): "latest" can be a preconfirmed flashblock, not a settled block. Authorization anchors target SETTLED heads; the latest-2 quote anchor + the seconds axis stay the provisional posture, and the MEASURED cadence run re-pins `lagBlocks`/`lagSeconds` BEFORE any 130 execution (the §5.4/§9 discipline that pinned 1301's 99/45, mirrored; the probe's P8 records the inputs, the pin lands as its own reviewed commit).
- The boundary, verbatim from Copilot and adopted as SP-07 doctrine: **RPC providers supply observations; Skia determines whether those observations satisfy its execution policy.**

## 5. The mock-spec filter (mechanized, two halves)

- Static (`assertMainnetVenueSpec()`, runs first in the probe): the mainnet venue set is a CLOSED, docs-pinned set — every pin must carry a real source, resolve as an EIP-55 address, and the SKIA fixture/mock class (MockUSDC / MockDAI / MOCKYUSD / MOCKSTKUSD, relabeled in phase0) is rejected BY NAME. A mock can never ride chain 130 through this config.
- Runtime (probe P5): `symbol()`/`decimals()`/`name()` read FROM the contracts themselves must match the pins exactly — no assumed tickers (the phase0 rule). A fixture cannot fake Circle's mainnet address + identity + cross-provider code parity (P3).
- At cutover (the registration commit), the registry cross-check joins as the second static guard: no fixture/testnet `listingStatus` row may resolve onto the 130 venue lane.
- Cross-reference from SP-01 (a14b4826): the predicted-topology record names the DEPLOY-SCRIPT spec filter (deploy-contracts.ts's mock exclusion at broadcast time) as an SP-07 item. That is the contracts-side surface — recorded as a §9 step-5 (broadcast prep) sub-task; the venue-lane filter above is the one landed here.

## 6. What this deliberately does NOT do

- NOT registered into `CHAIN_CONFIGS` — no quote, execution, or settlement surface can reach 130 through the adapter. Registering the config IS the cutover: a SEPARATE, reviewed commit after the parity run + the measured anchor re-pin, never silent.
- NOT a `ChainId` — `wallet-types.ts` untouched; promotion to ChainId and registration land together (deliberate friction against a silent mainnet cutover).
- NOT executable — `anchorMaxLagBlocks`/`anchorMaxLagSeconds` deliberately ABSENT: the executor refuses fail-closed (501 `NOT_IMPLEMENTED`) for a chain without a pinned staleness policy, so even a premature cutover cannot authorize a 130 execution.
- NOT submittable — `rpcSubmission` null until an SLA provider is provisioned (§2); `POROS_EXECUTE_ENABLED` stays OFF (Gate B: SP-03 landed — PR #19 merged 2026-12-20 — and SP-01's topology record `a14b4826` names the remaining blockers: SP-02 durable state, SP-04, MG1-8, SP-08, real auth).
- SP-01 relationship: INDEPENDENT, and SP-01 has now LANDED (2026-12-21, `a14b4826` — `scripts/predict-create2.ts` + `deployments/unichain-mainnet.predicted.json` + `docs/ops/mainnet-topology.md`: the predicted chain-130 topology, gate-verified offline). It never depended on SP-07 and SP-07 never depended on it — the venue-side config gate remains THIS PR.

## 7. Runbook

```
bun scripts/sp07-mainnet-parity.ts [--samples 20] [--interval-ms 1000] [--quote-amount-in 1000000] [--skip-cadence]
```

- READ-ONLY (`eth_chainId`, `eth_blockNumber`, `eth_getBlockByNumber`, `eth_getCode`, `eth_getStorageAt`, `eth_call`). No private keys touched, nothing broadcast, no writes outside `tool-results/`. Safe on the operator Mac.
- Exit 0 = VERIFIED (verified absences — e.g. a zero-liquidity tier — are records, not failures); 1 = FAILED or UNKNOWN (evidence is STILL WRITTEN — the failure IS the record); 2 = usage error.
- Evidence: `tool-results/sp07-mainnet-parity/parity-<epoch>.json` + `SHA256SUMS`. The artifact carries the config snapshot, the pre-probe operator evidence, and every phase row. Multiple entries accumulate — each run is an independent sample.

## 8. Pre-probe operator evidence (2026-12-20, Pete's terminal)

- `eth_chainId` → `0x82` (130) on BOTH endpoints.
- `eth_blockNumber` sequential reads: native `0x3ff5848`, then Pocket `0x3ff585d` — 21 blocks apart across two manual commands on a ~1s/block chain: sequencing, not provider lag. The decisive consistency test is the probe's P2 hash-at-height, not block-number deltas.
- `eth_getCode` on the Factory ran on both (bytecode too large to paste — the probe pins code HASHES instead of pasting bytecode).

## 9. After a PASS — the Gate-A path, in order

1. Measured cadence re-pin (P8 inputs → the reviewed pin commit; the anchor policy stops being unset; the settled-head posture stated explicitly).
2. SP-01 (Skia-side CREATE2 simulation of OUR cascade — offline, independent) — SATISFIED 2026-12-21 (`a14b4826`), before this PR merged; the path order held.
3. The cutover commit: ChainId promotion + `CHAIN_CONFIGS` registration + the `listingStatus` cross-check guard — separate, reviewed, never silent.
4. Submission provider provisioning (operator account; SLA-backed) — pre-broadcast.
5. Broadcast + explorer verify → `deployments/unichain-mainnet.json` with keccak pins (replacing `.predicted.json`; the deploy-script spec filter sub-task rides here, §5).

Wordings stay honest throughout: "contracts deployed", never "service live"; unaudited; caps; no user funds until Gate B clears its blockers.

## 10. Verification run — the acceptance gate SATISFIED (2026-12-21)

Executed from the z.ai delivery sandbox (read-only, no keys, no broadcast — same posture as the operator-Mac run; a second independent sample there is welcome, the evidence batch supports multiple entries):

```
bun scripts/sp07-mainnet-parity.ts --samples 20 --interval-ms 1000 --quote-amount-in 1000000
```

- Captured 2026-12-21T01:41:43.531Z; anchor block **67068943** (min(head) − 2, readable on BOTH providers); **exit 0, verdict VERIFIED**.
- Evidence: `tool-results/sp07-mainnet-parity/parity-1797817339526.json` (sha256 `53e2ff0bdb957305ee923f904bc28e86a861fb603fc6e41cfd8f47a8d1247f8e`, in `SHA256SUMS`).
- **P1** chain identity: 130 on BOTH endpoints.
- **P2** head consistency: heads IDENTICAL at both samples (Pocket 67068945 / native 67068945, Δ0; Δ0 again ~2s later); the BLOCK HASH at the common height matched BOTH times (`0x060e77ce9f0a049f4c7f764083bd451b0306f2cfd62a743bf4f8abd96603a116`). Pocket and native are observationally consistent at the same heights — the operator's 21-block sequential delta was sequencing, exactly as read.
- **P3** runtime code parity (keccak256 of runtime code, EQUAL across providers at the anchor; code HASHES pinned, bytecode never pasted):

| Pin | EIP-55 form | Bytes | Runtime codehash |
|---|---|---|---|
| Factory | `0x1F98400000000000000000000000000000000003` | 24535 | `0x8f8409fa29820f69dfd4336632637217348bb38993c4e69fa5a3a68216af4793` |
| QuoterV2 | `0x385A5cf5F83e99f7BB2852b6A19C3538b9FA7658` | 8273 | `0x423a86159e6e69520de88b27fe63ef8b910a1711ea6e3e148e9b85227a14ecc6` |
| SwapRouter02 | `0x73855d06DE49d0fe4A9c42636Ba96c62da12FF9C` | 24497 | `0xf0592e2665871b07b43adf09c56c4f651cff6cc04a410d1ecfc426faa4f1a178` |
| USDC | `0x078D782b760474a361dDA0AF3839290b0EF57AD6` | 1798 | `0xc2059a483ceeca165dfcc9727922e7c8c7b99710e84eca06cf765c235b133893` |
| WETH | `0x4200000000000000000000000000000000000006` | 2865 | `0xd0f1614c5dacfbd34f1c6f500f397009e4c9a8bfd4e02db353edb2253d9a8012` |

- **P4** proxy presence — the measured FACT corrects the expectation: NO EIP-1967 implementation/beacon/admin value and NO EIP-1167 pattern on ANY of the five pins, INCLUDING USDC. The Unichain-mainnet USDC at the pinned address is self-standing runtime code (1798 B) — not a proxy at the standard slots. The probe's "USDC is expected to be a (FiatToken) proxy" note was the expectation; the record keeps the measurement. Upgrade-capability therefore cannot be assumed for ANY pin — treat every address as the immutable unit the codehash pins.
- **P5** on-chain identity (read FROM the contracts, at the anchor): USDC = "USDC" / 6 / "USDC"; WETH = "WETH" / 18 / "Wrapped Ether" — both match the pins exactly (the runtime half of the mock-spec filter).
- **P6** pools + liquidity — ALL FOUR TIERS LIQUID at the anchor (the venue-liquidity precondition holds on 130); token0/token1/fee identity matched on every pool:

| Tier | Pool | liquidity() |
|---|---|---|
| 1 bps | `0x52393e963583683a75CfF607792410bd48aA02d0` | 390,803,330,017 |
| 5 bps | `0x65081CB48d74A32e9CCfED75164b8c09972DBcF1` | 162,171,600,657,539 |
| 30 bps | `0x8927058918e3CFf6F55EfE45A58db1be1F069E49` | 44,121,132,137,627,313 |
| 100 bps | `0xFF9722Cb0712261A7F02A451dd178De10234Ad0c` | 248,598,690,641 |

- **P7** quote parity: `quoteExactInputSingle` 1,000,000 USDC-raw → WETH through the 30 bps pool at the SAME anchor block on BOTH endpoints — `657801595302471` raw out on BOTH, `sqrtPriceX96After` identical too (`2035069941741333145153009034029171`). Cross-provider state parity at one block — the S-1 spike standard, held.
- **P8** cadence inputs (PROPOSED-anchor INPUTS ONLY — this run pins nothing, the C4 discipline): 20 samples / 20 s window, heads 67068960 → 67068977 (17 blocks observed), **51.018 blocks/min, mean 1.176 s/block, no backward head**. Consistent with the ~1s cadence class (13,000-series chains measure 59.991 blocks/min on 1301); the re-pin commit (§9 step 1) states the derivation and the settled-head posture explicitly — the flashblocks caveat rides along until it does.

### What this opens

The §9 path, in order: the measured cadence re-pin (P8 inputs above) → SP-01 (SATISFIED — landed 2026-12-21 as `a14b4826` while this PR was open; it never depended on SP-07) → the cutover commit (ChainId + `CHAIN_CONFIGS` registration + the `listingStatus` guard) → SLA submission provider → broadcast. Nothing in this run changes the pre-registration posture: the config is still NOT registered, still NOT executable, still NOT submittable.

Post-run config promotion (this commit set, same branch): the five pins carry their EIP-55 checksummed forms — the exact addresses, promoted VERBATIM from the probe's own P3 output (the table above). Casing never changes an address; the citation strings keep the delivered casing (they quote the docs pages). Status currency rides the same commit: SP-01 landed (`a14b4826`), SP-03 landed (PR #19, 2026-12-20), and §6's Gate-B line now names the current blocker set from the topology record.

## 11. The cutover — the registration commit (2026-12-28)

The §9 path completed steps 1 and 3 in one reviewed commit set. The broadcast it gates (step 5) ran operator-side on 2026-12-28 BEFORE this commit landed — the config was deliberately pre-registration until now, so nothing on the platform could reach 130 through the adapter at any point before this registration. Order preserved in substance: every input the cutover rides was verified before the broadcast, and the registration itself is the separate, reviewed, never-silent commit the charter demanded.

- **Step 1 — the measured cadence re-pin (P8 inputs → the pin).** lagBlocks/lagSeconds for 130 are PINNED at **80 / 45** (`UNICHAIN_MAINNET_ANCHOR_POLICY`, uniswap-v3-mainnet.ts). Derivation, stated explicitly (the 1301 §5.4 discipline that pinned 99/45, mirrored): measured cadence **51.018 blocks/min** (mean 1.176 s/block, no backward head — SP-07 P8, 2026-12-21, `parity-1797817339526.json`), corroborated at the broadcast blocks themselves (67733543 → 67733644 = 101 blocks in 101 s, 1.000 s/block, independent verify receipt); measured provider head age **≤ 2 s on BOTH endpoints** (P2b, `parity-1798168322025.json`, 2026-12-25) ≈ ≤ 2 blocks; blocks produced during the 90 s quote TTL at measured cadence ceil(51.018/60 × 90) = **77**; stated margin **1** → **2 + 77 + 1 = 80**. lagSeconds stays **45**, confirmed by measurement (≤ 2 s observed freshness vs the 45 s quote-age ceiling; hard bound 90 = the TTL; `ANCHOR_STALE` recurring on FRESH quotes is the re-pin trigger). Settled-head posture, stated explicitly: authorization anchors target SETTLED heads; the flashblocks caveat rides until the anchor `blockHash` field lands (the named additive follow-up).
- **Step 3 — the cutover commit.** `"unichain-mainnet"` is promoted to `ChainId` (wallet-types.ts — the 10th live label, chainIdNumeric 130 = settlement 130, MAINNET-both-sides), the config is registered into `CHAIN_CONFIGS` (uniswap-v3.ts), and BOTH static guards run at registration and fail closed: `assertMainnetVenueSpec()` (closed docs-pinned set, fixture/mock class rejected by name) and the NEW `assertListingCrossCheck()` over the capital-registry snapshot records — **no fixture/testnet `listingStatus` row may resolve onto the 130 venue lane** (a chain-130 listing row must point at EXACTLY the pinned venue set). Current snapshot rows are all chainIdNumeric 1 → the guard passes today and stays armed for any future row.
- **Deliberately unchanged:** `rpcSubmission` is STILL null — §9 step 4 (SLA submission provider, operator account) is outstanding; the broadcast ran from the operator's own endpoint and the platform's submission lane stays unset until provisioned. `POROS_EXECUTE_ENABLED` is STILL OFF — Gate B unchanged (SP-03 landed; SP-02 durable state, SP-04, MG1-8, SP-08, real signature auth outstanding). Registration makes the lane QUOTABLE, never executable. `NETWORK_BACKED_CHAIN` gains NO row — the label is backed by no ACTIVE network until an operator decision points `SKIA_BACKED_CHAIN`/`SKIA_EVM_NETWORK` at it.
- **Step 5 — the broadcast record (operator side, 2026-12-28).** Preflight passed (5 planned == predicted manifest: salts, initCodeHashes, ctor args, operational wallets); post-deploy gate (c): 5 addresses, 0 mismatches; blocks 67733543 / 67733575 / 67733610 / 67733644. Independent sandbox verify receipt (read-only, no keys): **25/25 core gates, VERIFIED**, sha256 `e9f661e8…7b88`, committed at `docs/workstreams/receipts/sp08-mainnet-verify-2026-12-29.json` — CREATE2 derivations re-derived from (salt, initCodeHash) with the derivation model first validated against the recorded 1301 pins, live bytecode + runtime keccaks pinned, `domainSeparator() == EIP-712 {SwapERC20, "4", 130, verifyingContract}`, feeWallet == treasury from block 1, defaultMaker == relayer, paymaster signer/policy bound, venue USDC/WETH identity re-read.
- Wordings unchanged: "contracts deployed", never "service live"; unaudited; caps in force; no user funds until Gate B clears.
