# Release Notes — v0.4.1 "the skia.money cut" (servers correction, 2026-11-19)

Patch bump riding the v0.4.0 **Tetrad** train (four receipt-verified settlement
lanes: mantle, base, ethereum, arbitrum). The agent-facing contract did not
move — nothing on the wire changed. What changed is where the API lives:

## The one change that matters

The API base URL is **`https://api.skia.money`**.

The `https://api.talos.xyz` base carried by specs v0.1.0 through v0.4.0 was a
mistake — the operator does not own that domain. The operator owns
**skia.money** (registered via Cloudflare) and is taking the API live at
`api.skia.money` on that zone. The earlier rounds' "servers fix — DO NOT
CHANGE" instruction and its "add, do not replace" handoff note are
**superseded**: replacement is safe precisely because talos was never an owned
or live host, so no integrator can hold a stale talos base URL. The correction
is recorded in-band (servers description + info.description), not silently.

## Also in this cut

- `info.version: 0.4.0 → 0.4.1`; header documents the round-6 pass
  (`docs/ops/openapi-round6-change-list.md`).
- Spec tooling repointed to the v0.4.1 file (`spec:sync-testnet`,
  `spec:sync-error-codes`, error-registry surface comment).
- **`docs/ops/cloudflare-golive-runbook.md`** shipped: the operator's
  first-API walkthrough for taking `api.skia.money` (and `mcp.skia.money`)
  live on Cloudflare — Tunnel wiring, API Shield schema upload, docs hosting,
  WAF/rate-limit posture, gotchas.
- Pre-upload gate green: `spec:check-drift` PASSED; YAML re-parse VALID
  (OpenAPI 3.1.0, 23 paths, 44 schemas, x-error-codes intact, 4 Tetrad lanes).

## Upload artifact

`docs/mvp-spec-v0.4.1.yaml` — self-contained, no external $refs. Do not
upload v0.4.0 or earlier anywhere public (they carry the erroneous talos base).

## Unchanged / queue

- Wire: unchanged (Tetrad facts, SV landings, signing-trap warning, AA33
  sponsorship-ticket note all carried over byte-for-byte).
- MCP: no talos residue (schema endpoint already `mcp.skia.money`); the queued
  **MCP v0.1.3 regen** (sync-x-error-codes fixes, typed registry outputSchema,
  TLD lint) is the next MCP pass.
- Settlement queue unchanged: registry read-path implementation, Mantle-first
  decision, SV queue (SV-1/4/5/6/7-10), 4337 userOp lane smoke.
