# Release Notes — v0.4.3 (the fee-truth cut)

**Date:** 2026-11-19 · **Train:** Tetrad (patch — no new phase name) · **Wire:** UNCHANGED

Round-8 evidence pass: external direct-chain verification results intake
(X Layer multi-asset matrix + Mantle settlement/4337/fee re-measurement), the
operator's launch-order decision, and the same-window SDK + MCP preflight pass
approved by the operator as ONE item ("SDK dryRun helper" + "MCP v0.1.3 regen
grows" — executed together per docs/ops/kimi-round3-triage.md §3).

---

## 1. Evidence intake (external round-4, direct-chain — no API, no relayer)

### X Layer (chain 1952) — the multi-asset matrix question is ANSWERED

| Swap | Tx | Result | Treasury fee (7 bps) | Replay |
| --- | --- | --- | --- | --- |
| 5 USDG ↔ 5 MockDAI | `0x9a8dd65b…92c184c0c` | settled, ~152k gas | +0.0035 USDG | NONCE_ALREADY_USED |
| 5 USD₮0 ↔ 5 MockUSDC | `0xd246e755…f49bac0b66` | settled, ~142k gas | +0.0035 USD₮0 | NONCE_ALREADY_USED |
| 5 USDC ↔ 1,000 TST | `0x6563bc51…f563a0caa` | settled, ~167k gas | +0.0035 USDC | NONCE_ALREADY_USED |

Setup confirmed first: 3 fixture transfers, 4 authorization links (w0↔w1),
6 approvals. Deltas verified on both sides of every pair — signer paid
amount + 7 bps, sender received exact amount, Treasury collected the fee in
THREE different token flavors (Paxos USDG, Tether USD₮0, Circle USDC) plus an
18-decimal swap token (TST).

What it proves: the primitive is genuinely token-agnostic (same contract,
same calldata format, same EIP-712 encoding); fee-on-signer holds across
6-decimal and 18-decimal tokens; the authorization model is live on a SECOND
chain with first-try settlement — cross-chain BEHAVIORAL parity, not just
address parity. And the strategic asset: **USD₮0 — the closest available proxy
for the Global South dominant asset — lives on the chain with the richest test
basket.**

### Mantle (chain 5003) — settle-verified + 4337 verified

- Settlement 100 MockDAI ↔ 100 MockUSDC: `0x3e80bbe3…df38a3bade` — exact
  deltas, Treasury +0.07 DAI, replay → NONCE_ALREADY_USED.
- Counterfactual account address **identical to arbitrum-sepolia**
  (0xF612…1b6E) — cross-chain account parity holds.
- `createAccount` deployed: `0xb8d30f3c…3823ad929ae2e`; self-paid UserOp
  (MockDAI.approve): `0xf424bfb8…3fcfc9749a6dca` — UserOperationEvent
  success=true; random-key signer UNAUTHORIZED reproduced via eth_call.

## 2. FEE-TRUTH CORRECTION (the finding that contradicted our doc — in our favor)

The v0.4.0-era Mantle posture ("effective EOA fee ≈555 gwei → 0.2 MNT taker
grant") is **stale as measured 2026-11-19**: across 12 transactions the lane
priced **50.0001 gwei flat with l1Fee = 0** on receipts.

| Operation | Gas | Actual cost |
| --- | --- | --- |
| Authorization link | ~26.3k | 0.0013 MNT |
| ERC-20 approve | 29k | 0.0015 MNT |
| swap() settlement | 117,138 | 0.0059 MNT |
| createAccount (biggest) | 1,710,436 | 0.0855 MNT |
| handleOps UserOp | 142,295 | 0.0071 MNT |
| Full session (12 txs) | — | **0.1128 MNT** |

approve+swap ≈ **0.0073 MNT** — the 0.2 MNT grant is ~34× over-provision
(safely conservative, but the recorded numbers were wrong on the day).

**Rule adopted:** treat Mantle fees as VOLATILE — the 555 gwei figure was
presumably real when measured. Keep grant sizing pinned to the BAD case and
re-measure periodically. **createAccount dominates session cost (~76%):** if
agent onboarding ever goes account-per-user at scale, account DEPLOYMENT is
the gas line item, not settlement.

Corrected in the generator (scripts/sync-x-testnet.ts — the note is GENERATED,
never hand-edited) → spec v0.4.3 canonicalChains.note; the Cloudflare runbook
ops note is annotated; historical records (v0.4.0/v0.4.1/v0.4.2, funding
ledger) stay as shipped.

## 3. LAUNCH-ORDER PIVOT (operator decision 2026-11-19): X Layer FIRST

Mantle-first (Task 44/47 posture) is superseded as the launch-order decision.
Evidence: richest test basket (4 asset types incl. the USD₮0 proxy), auth
model live on-chain, multi-asset matrix answered, settlement verified ×3.
Mantle remains settle-verified, cheapest-today, and the gas-volatility study
lane (second wave). robinhood/ink remain settlement-verification-pending.

## 4. Same-window (NOT wire scope): SDK dryRun + MCP regen as ONE pass

**SDK v0.3.0 (`@skia-money/sdk`) — `dryRunOrder()` (packages/skia-sdk/dry-run.ts):**
- Structural checks (no RPC): expiry vs clock, sender/entry-point shape,
  SELF_SWAP, zero tokens/amounts, fee cap, signature length.
- **Digest self-check:** the NESTED encodeType digest computed locally vs the
  deployed `hashOrderCore` (0x322e6d1a) / `hashOrder` (0x8c51e6d0) getters +
  local ecrecover — the signing-trap detector.
- `nonceUsed(taker, nonce)` against the CALLER-keyed bitmap.
- eth_call simulate of swap()/swapAnySender() with the revert string decoded
  and mapped through the published taxonomy (docs/settlement-interface-
  reference.md §6); UNAUTHORIZED carries the full 3-way self-diagnosis.
- Live-validated against arbitrum-sepolia: local digest reproduced BOTH
  deployed getters exactly (coreMatches/fullMatches true on first run).

**MCP — runtime manifest v0.3.0 (mini-services/mcp-server) + docs/mcp-schema-v0.1.3.json:**
- NEW TOOL `skia_check_order` — contract-level preflight backed by the SDK
  dryRun (imported, not duplicated). Agent preflight BEFORE the on-chain
  check() ships (CV-1 forward contract).
- Tool descriptions now carry the authorization model (open wallet-keyed
  delegation: public authorizeSigner/authorizeSender, swapAnySender needs no
  link, non-relayer makers CAN settle) and the UNAUTHORIZED self-diagnosis
  pointer (skia_layer_info / get_quote / reveal / swap).
- errors.codes regenerated from the live server registry (59 rows + the
  documented MCP alias); mcpOnlyCodes verified against source; NEW
  errors.contractRevertSurface (13 contract reverts + overload + CV-1 split
  names); skia_registry outputSchema TYPED (assets/routes properties).
- server.endpoint corrected to https://mcp.skia.money/mcp (v0.1.2 said
  /api/mcp).
- FIX: pre-existing SyntaxError in the MCP server's expectOk (`??` mixed with
  `||` without parens) — the :3020 service had been crash-looping; now boots
  clean.

**TLD lint (`bun run lint:tld`, scripts/lint-tld.ts):** banned hosts are
mechanically impossible in live value positions; identity surfaces pinned
(api.skia.money / mcp.skia.money); correction prose is report-only (in-band,
never silent).

## 5. Upload artifact

**Upload `docs/mvp-spec-v0.4.3.yaml` to Cloudflare** (supersedes v0.4.2 — same
servers block, evidence + fee-truth content added). v0.4.0/v0.4.1/v0.4.2 stay
historical. MCP artifact: `docs/mcp-schema-v0.1.3.json` is the published
schema doc; the runtime serves v0.3.0 live at mcp.skia.money/schemas.

## 6. Honest scope

- The X Layer matrix and Mantle runs were DIRECT-CHAIN external settlements —
  the API's own lanes (commit/reveal through api.skia.money) remain the four
  Tetrad lanes; X Layer 4337 userOp is still pending; the API-side multi-chain
  runtime stays singular (SV-7).
- dryRun `ok === true` proves the CONTRACT will take the order AT SIMULATION
  TIME — not approvals/balances at broadcast time. Re-run before spending gas.

## What's next (queue)

1. Registry read-path implementation (`GET /api/registry` — launch product).
2. CV-1 re-key wave (frozen mainnet gate, ONE ceremony): revert split
   (SIGNATURE_INVALID / SENDER_MISMATCH / SIGNER_NOT_AUTHORIZED) + check()
   preflight view + nonce re-key to signerWallet + mnemonic rotation.
3. SV queue (SV-1/4/5/6/7-10) + 4337 userOp lane smoke (incl. X Layer) — the
   sponsorship/custody edges remain the launch risk.
4. Operator: Cloudflare go-live (runbook, upload v0.4.3) + explorer
   verification/Sourcify/ABI hosting BEFORE the public integrator push.
5. Periodic Mantle fee re-measurement (the volatility rule is now in the spec).
