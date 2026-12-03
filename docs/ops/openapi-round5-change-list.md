# Round-5 Intel Pass — Tetrad alignment + external round-2 verdict folded in (spec v0.3.1 → v0.4.0)

| | |
| --- | --- |
| **Status** | **EXECUTED 2026-11-19/20** on operator go — `docs/mvp-spec-v0.4.0.yaml` shipped (v0.3.1 untouched, now a historical record); `spec:sync-testnet` regenerated from `deployments/arbitrum-sepolia.json` (the recorded active network); `spec:check-drift` GREEN (61 codes, registry ↔ server emissions ↔ spec block); YAML re-parse VALID (23 paths, 44 schemas). WIRE UNCHANGED — zero schema/parameter/response-shape edits; this is a doc-intel bump riding the v0.4.0 "Tetrad" release train. |
| **Trigger** | Operator: "let's update our yaml/openapi file … i will use cloudflare to go live with our api … don't forget you have this fix: servers: - url: https://api.talos.xyz … review our notes and such to ensure all updates are in our openapi file." |
| **Inputs reviewed** | docs/release-notes-v0.4.0.md (Tetrad, 2026-11-19); worklog Tasks 44–46; external round-2 partner report (upload/Pasted Content_1795178784717.txt) + our VERDICT probe (tool-results/round2-verdict-probe-2026-11-19.mjs/.json); docs/ops/openapi-round3/round4-change-list.md (both already executed into v0.3.0/v0.3.1 — re-checked, no residue); docs/ops/sdk-hardening-drift.md; server route inventory (`src/app/api/**`) cross-checked against the spec's 23 paths. |
| **Endpoint completeness check** | Every agent-facing route in `src/app/api` is in the spec. The only uncovered routes are deliberate: `GET /api` (hello-world stub, not a contract surface) and `GET /api/ops/sponsor-budget` (operator-only). `/api/registry` stays a Phase-2 forward contract (route ships with the registry implementation). `/api/mcp` is correctly OUT of the REST spec (own schema: docs/mcp-schema-v0.1.2.json). |

---

## R5-1 — Spec file version 0.3.1 → 0.4.0 (file + tooling repoint)

- New file `docs/mvp-spec-v0.4.0.yaml`; `docs/mvp-spec-v0.3.1.yaml` untouched (historical record, matching the v0.1.0/v0.3.0 precedent).
- `info.version: 0.4.0`; header comment documents the pass. Justification: release notes v0.4.0 say the WIRE did not move — the bump is the Tetrad-era snapshot, not a contract change; stated explicitly in the header.
- Tooling repointed (all three `mvp-spec-v0.3.1` references were script/code constants): `scripts/sync-x-testnet.ts` (SPEC + doc comment), `scripts/sync-x-error-codes.ts` (SPEC + doc comment + success log line), `src/lib/server/error-registry.ts` (surface comment). Historical docs (release notes v0.3.1, round-4 change list, workstreams) intentionally keep their v0.3.1 citations — they describe the file as it shipped.

## R5-2 — servers fix RETAINED (operator's explicit instruction)

- `servers:` stays exactly: `- url: https://api.talos.xyz` with the /api-prefix + Tor note. Not touched by the sync scripts (they splice only x-testnet / x-error-codes). Verified byte-identical to v0.3.1's block.

## R5-3 — info.contact added (skia.money)

- `info.contact: { name: Skia, url: https://skia.money }` — the operator-owned docs domain, for the Cloudflare-generated endpoint pages. This is METADATA, not a server entry: the API base remains api.talos.xyz (R5-2). info.description gains one Tetrad sentence (four receipt-verified lanes → `info.x-testnet.settleVerification`).

## R5-4 — x-testnet.settleVerification (NEW generated block, from the Tetrad record)

- `scripts/sync-x-testnet.ts` now emits `settleVerification` (constant `SETTLE_VERIFICATION_LANES`, cited to `deployments/funding-status.json settleVerification20261119` + release notes v0.4.0): four lanes (mantle/base/ethereum/arbitrum) with per-lane settlement txHash + block; note carries the full E2E chain (fresh custodial taker → on-chain faucet → sovereign quote → commit → reveal with Idempotency-Key → real swap(), receipt status=0x1 re-verified against chain RPC independently) and the per-lane SV-2/SV-3 live behavior (400 ALREADY_REVEALED never 409; stored-response replay).
- `honestScope` sentence kept verbatim-honest: EOA custodial-taker lane proven ×4; 4337 sponsored lane capitalized but userOp E2E queued, not smoked; active-network model stays singular (multi-backed runtime = future wire scope, SV-7).

## R5-5 — Milestone + canonical matrix updated (Tetrad facts)

- `milestone` gains the Tetrad sentence. `canonicalChains.chains[].phaseRole` for the four verified lanes now carry `SETTLE-VERIFIED (Tetrad 2026-11-19)`; mantle adds "Mantle-first leading candidate"; arbitrum keeps "recorded active network".
- `canonicalChains.note` updated: settle-verified lanes by SKIA_EVM_NETWORK config flip (singular model) + the Mantle lane ops posture from the release notes (official RPC estimate-allowance cap 18003 → `SKIA_EVM_RPC_MANTLE_SEPOLIA=https://mantle-sepolia.drpc.org` override honored by network.ts; ≈555 gwei effective fee → 0.2 MNT taker grant posture, ETH-scale 0.002 insufficient for approve+swap).

## R5-6 — SwapERC20 note: SIGNING TRAP + round-2 verdict credit (CLAIM-1 cited)

- SIGNING TRAP (external round-2 benchmark, adopted finding 1 — the trap that produced the report's false CRITICAL): the deployed ORDER_TYPEHASH VALUE (0x2584b14e…) is the NESTED OrderERC20 typehash; hashing that VALUE over 12 FLAT scalar fields → wrong digest → UNAUTHORIZED at the signer-match require (SwapERC20.sol:320-323) — a HASH failure indistinguishable from an authorization failure. Self-check: deployed `hashOrder` (0x8c51e6d0) / `hashOrderCore` (0x322e6d1a) must equal the local digest.
- Verdict credit: deployed bytecode byte-identical to the artifact on all seven chains (keccak 0x6acdb974…21b7db, 7019B); NO authorizer gate exists — the report's two "hardcoded authorizer addresses" are dead-matched PUSH32 constant fragments (SetAuthorizations event-topic tail + EIP712Domain typehash tail); live eth_call A/B on arbitrum+mantle: nested → SUCCESS, flat/hybrid → UNAUTHORIZED (their exact construction reproduced).
- Signature-stage failure mode (adopted finding 2, candidate SV-11, rides the CV-1 bundle): signature-stage failures revert UNAUTHORIZED; rename to SIGNER_MISMATCH filed for the re-key wave.
- MIRROR in the schema layer: `UnsignedIntent.makerSignature.description` now carries the same trap (the self-settle exit is where an integrator consumes the signature), including the hashOrder/hashOrderCore self-check. Type untouched (string) — description-only.

## R5-7 — x-testnet.erc4337: sponsorship ticket + v0.7 stake-read notes (partner findings adopted)

- `sponsorshipTicket`: tickets are signed by the PAYMASTER SIGNER and issued ONLY through the Skia API lane (`POST /api/wallets/smart/{address}/userops`); externally verified negative path (correctly-encoded v0.7 paymasterAndData with empty/zero-signature ticket → EP FailedOp(0, AA33), rejected op charges nothing); no public ticket endpoint — raw EntryPoint submission fails AA33 by design.
- `stakeReadApi`: v0.7 stake reads via `getDepositInfo` → DepositInfo {deposit, staked, stake, unstakeDelaySec, withdrawTime}; `getStakeInfo` is a v0.6 API that does NOT exist on the canonical v0.7 singleton (external round-2 finding #4, adopted).

## R5-8 — References

- x-testnet.references gains `docs/release-notes-v0.4.0.md`.

## Deliberately NOT changed

- The generated `x-error-codes` block (drift check green — 61 codes, tombstones intact).
- Every wire shape: schemas, parameters, statuses, security schemes — zero edits (R5-6 is description-only).
- `docs/release-notes-v0.4.0.md` (shipped record; its "already documented in spec v0.3.1" sentence stays historically true — the round-5 change list is the v0.4.0-spec record).
- MCP schema (mcp-schema-v0.1.2.json) — the queued "MCP v0.1.3 regen" (talos-domain replacement + TLD lint, typed registry outputSchema) is the release-notes NEXT item, not this pass.
- The signing-trap hex constants in SwapERC20.sol comments and `contracts/src/account/PROVENANCE.md` — untouched (no contract changes this pass).

## Cloudflare handoff notes (operator)

- Upload `docs/mvp-spec-v0.4.0.yaml` — it is self-contained (no external $refs), OpenAPI 3.1.0, 23 paths, `servers` pinned to `https://api.talos.xyz`.
- The two GENERATED blocks (`info.x-error-codes`, `info.x-testnet`) regenerate via `bun run spec:sync-error-codes` / `bun run spec:sync-testnet` — after ANY future deployment or error-registry change, re-run both BEFORE re-uploading; `bun run spec:check-drift` is the pre-upload gate.
- If the live API later serves from a skia.money hostname (e.g. api.skia.money), ADD a servers entry — do not replace the talos one (wire-stability precedent: additive, never silent edits).
