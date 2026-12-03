# Release Notes — v0.4.4 (the registry-live cut)

**Date:** 2026-11-19 · **Train:** Tetrad (patch — no new phase name) ·
**Wire:** one NEW live surface (the forward-contracted registry read path goes
200); zero changes to any existing wire element.

Round-9 build pass — the operator picked this pass explicitly ("let's go with
the registry read path first i suppose, and then ink, and then robinhood; this
pass, you pick one or two") and the pick was **registry read-path + Ink**: the
launch product shipped live, the launch sequence's #2 lane got its
verification kit and a live readiness probe, and Robinhood deliberately
waited (third in the sequence, on a rehearsed protocol).

---

## 1. GET /api/registry — the launch product is LIVE

The Capital State Registry read path (schema v0.1.0, RFC v0.1.0 + RA-1..RA-7)
closed its v0.3.0 forward contract exactly as written:

- **Public, attested reads** (layer-info posture, no bearer): 200 with the
  `RegistryResponse` envelope — attestation (RA-1 payloadHash over RFC 8785
  JCS, RA-2 validUntil ≤ 24h, RA-3 semver, RA-4 keyless posture: signer/
  signature null), stale/staleDetail (RA-5 degradation-to-null), assets (six
  fact groups), routes (RA-6 capacity/latency honesty, RA-7 computed
  sameExposure/executableNow).
- **ETag = attestation.payloadHash** (R4-20) with If-None-Match → 304;
  `Cache-Control: public, max-age=60`; X-RateLimit-* headers (burst 100/min
  per IP; honest 429 `RATE_LIMITED`).
- **REGISTRY READS NEVER GATE** (RFC §6.6): gated routes appear with
  `executableNow: false` — never as errors; dormant chains answer empty +
  friendly note; an UNKNOWN chain key is malformed input → 400
  `INVALID_PARAM` (a gate is not the failure mode).
- Implementation: thin adapter over the server lib that passed the first-test
  29/29 (`tool-results/registry-first-test`) — config-as-code, no DB,
  deprecated rows marked never removed, fixture provenance in-row
  (MOCKYUSD 300 bps instant-exit / MOCKSTKUSD 900 bps 3-day-exit artifact
  pins until deterministic deploy).

## 2. Launch sequence recorded (operator decision, 2026-11-19)

**X Layer → Ink → Robinhood**, then Arbitrum/Base; Mantle when fee posture
justifies it; Ethereum last. Codified in the spec info.description and the
header. Ink is #2: cheapest sponsorship in the fleet, clean OP-stack,
institutional adjacency — where the first-maker loop proves it can run nearly
indefinitely on trivial capital.

**Ink readiness probed LIVE (key-free, read-only)** —
`tool-results/ink-readiness-probe-2026-11-19.{mjs,json}`:

- chainId 763373 matches the deployment registry; block +274,985 since the
  Nov-15 probe (chain alive); **all 9 stack targets bytecode-live**.
- **Base fee ≈ 0.000000 gwei sampled** — the sponsorship math behind the
  "~45,000 settlements per $20" projection is real at sample time; fees stay
  VOLATILE per the adopted fee-truth rule (L1-data fees still apply on the
  OP-stack; the verification run records ACTUAL receipt costs).
- Funding confirmed PARTIAL_THIN: paymaster deposit/stake 0/0, relayer 0.0002,
  sponsor 0.01. **One funding wave to ready: sponsor +0.042 (→ 0.052 covers
  0.05 deposit + 0.002 stake), relayer +0.01.** Deployer already topped
  (+0.0099 since Nov-15).
- The drill is written down: `docs/ops/ink-settlement-verification-runbook.md`
  (three legs: direct-chain EOA settlement, API commit/reveal lane, 4337
  sponsored userOp — acceptance criteria include exact deltas, 7 bps fee
  flavor, replay refusal, SV-2/SV-3 wire proofs, counterfactual parity
  `0xF612…1b6E`).

## 3. Same-window builds (registry's three consumers)

- **MCP runtime v0.4.0** (mini-services/mcp-server): the `skia_registry` TOOL
  is live (11 runtime tools; runtime manifest 0.3.0 → 0.4.0) — the docs
  mcp-schema v0.1.3 contract mirrored into schema.ts verbatim, including the
  both-planes chainId anyOf (labels + EIP-155 numbers; REST stays label-only
  per R4-26). SERVER_INSTRUCTIONS now points agents at the registry for
  capital-state facts.
- **SDK v0.4.0**: standalone registry read client
  (`packages/skia-sdk/src/registry.ts` — `getRegistry()` with ETag
  revalidation and `registryAttestationValid()`; no SkiaClient dependency;
  dormant keys ARE valid registry queries — unlike quotes, they are not
  refused client-side). tsc build clean.
- **Dashboard face**: the operator console renders the live registry in a
  public, wallet-independent panel (assets/routes tabs, chain/state/symbol
  filters, payloadHash copy chip, stale badge, attestation footer) — the
  fastest human legibility check for the launch product.

## 4. Upload artifact

**Upload `docs/mvp-spec-v0.4.4.yaml` to Cloudflare** (supersedes v0.4.3 —
same servers block; the registry section is now live instead of
forward-contracted). v0.4.0–v0.4.3 stay historical. MCP artifact unchanged:
`docs/mcp-schema-v0.1.3.json` (runtime now serves 11 tools at
mcp.skia.money/schemas after the next MCP deploy).

## 5. Honest scope

- The registry seed remains the FIRST-TEST universe (53 assets / 22 routes /
  7 live chains): thin rows keep honest emptiness; the two 4626 fixture rows
  are accepted-undeployed until the deterministic deploy; yield figures carry
  RA-5 TTLs. Contract-sourced reads swap the input, not the schema (Phase 2).
- RA-4 is still open: signer/signature are null (keyless dev posture);
  payloadHash is externally verifiable regardless.
- Ink is READINESS-verified, not settlement-verified: robinhood/ink remain
  settlement-verification-pending until the runbook's legs land.
- Known drift recorded for the next MCP regen: docs v0.1.3 documents 12 tools;
  the runtime now serves 11 — `skia_commitment_hash` and `skia_sponsored_swap`
  remain docs-only, and runtime-only `skia_onboard` remains undocumented in
  the tools list.

## What's next (queue)

1. Operator: fund the Ink lane (sponsor +0.042, relayer +0.01) → run the
   `ink-settlement-verification-runbook.md` legs → results land in
   funding-status.json + the generated `independentVerification` block
   (v0.4.5 evidence pass) → Robinhood as third.
2. CV-1 re-key wave (frozen mainnet gate, ONE ceremony).
3. SV queue (SV-1/4/5/6/7-10) + 4337 userOp lane smoke (incl. X Layer).
4. Operator: Cloudflare go-live (upload v0.4.4) + explorer
   verification/Sourcify/ABI hosting before the public integrator push.
5. MCP v0.1.4 regen: close the 12-vs-11 tools drift (commitment_hash,
   sponsored_swap at runtime or docs-truthing; onboard documentation call).
