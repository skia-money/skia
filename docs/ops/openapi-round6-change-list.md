# Round-6 Go-Live Cut — talos correction + Cloudflare handoff (spec v0.4.0 → v0.4.1)

| | |
| --- | --- |
| **Status** | **EXECUTED 2026-11-19** — `docs/mvp-spec-v0.4.1.yaml` shipped (v0.4.0 untouched, now a historical record, matching the v0.1.0/v0.3.0/v0.3.1 precedent). WIRE UNCHANGED — zero schema/parameter/response-shape edits; this is the servers-correction + go-live handoff cut. `spec:check-drift` GREEN (registry ↔ server emissions ↔ spec block); YAML re-parse VALID (OpenAPI 3.1.0, 23 paths, 44 schemas, x-testnet 4 lanes, x-error-codes intact). |
| **Trigger** | Operator correction: "talos is the mistake, i don't own that domain … i bought skia.money via cloudfare and thought the server would be api.skia.money." The API must go live on the operator-owned Cloudflare zone `skia.money`. |
| **Supersedes** | R5-2 (which retained `https://api.talos.xyz` as "the servers fix — DO NOT CHANGE") and the round-5 handoff note "ADD a servers entry — do not replace the talos one". Both were written under the assumption talos was a real, owned host. It never was: replacement (not addition) is correct precisely because no integrator can hold a stale talos base URL — the domain was never ours and was never live. |
| **Inputs reviewed** | docs/ops/openapi-round5-change-list.md; docs/release-notes-v0.4.0.md (Tetrad + "What's next" queue); repo-wide talos sweep (grep: only historical specs v0.1.0/v0.3.0/v0.3.1, the v0.4.0 header+servers, this history, and the "Project Talos" maker codename in early worklog entries — NO code hardcodes the talos URL); `mini-services/mcp-server` (port 3020, Streamable HTTP, schema v0.2.0) for the MCP hosting section of the runbook. |

---

## R6-1 — New spec file v0.4.0 → v0.4.1

- New file `docs/mvp-spec-v0.4.1.yaml`; `docs/mvp-spec-v0.4.0.yaml` untouched (historical record).
- `info.version: 0.4.1`. Patch bump on the Tetrad release train: the agent-facing contract is unchanged; the only functional metadata that moved is the base URL the operator is about to publish.
- Header comment rewritten for the round-6 pass, including the explicit supersession of R5-2 and why replacement (not addition) is safe.

## R6-2 — servers correction: `api.talos.xyz` → `https://api.skia.money` (the operator's fix, now correct)

- `servers:` is now exactly:
  ```yaml
  servers:
    - url: https://api.skia.money
  ```
  with a description that (a) keeps the standing facts (/api-prefixed paths, version in info.version, Tor hidden service added post-validation), (b) notes the Cloudflare fronting (zone skia.money — operator-owned), and (c) records the correction with its date and reason so the change is self-explaining in the published file.
- `info.description` gains one sentence: the base URL is `https://api.skia.money` and the `api.talos.xyz` base carried by earlier specs was erroneous and is retired — so any agent that cached a pre-v0.4.1 file sees the correction in-band.
- Not touched by the sync scripts (they splice only `x-testnet` / `x-error-codes`).

## R6-3 — Tooling repoint (v0.4.0 → v0.4.1)

- `scripts/sync-x-testnet.ts` (SPEC constant + doc comment).
- `scripts/sync-x-error-codes.ts` (SPEC constant + doc comment + success log line).
- `src/lib/server/error-registry.ts` (surface comment).
- Historical docs (release notes v0.4.0, round-5 change list) intentionally keep their v0.4.0 citations — they describe the file as it shipped.

## R6-4 — Validation receipts (pre-upload gate)

- `bun run spec:check-drift` — PASSED (exit 0; registry ↔ server emissions ↔ spec block).
- YAML re-parse — VALID: openapi 3.1.0, info.version 0.4.1, contact `https://skia.money`, servers `["https://api.skia.money"]`, 23 paths, 44 schemas, `info.x-error-codes` present (61-code generated block intact), `info.x-testnet.settleVerification.lanes` = 4.

## Deliberately NOT changed

- Every wire shape: schemas, parameters, statuses, security schemes — zero edits.
- The generated `x-error-codes` and `x-testnet` blocks (re-validated green; no deployment or registry change this pass, so no re-sync needed).
- MCP artifacts (`docs/mcp-schema-v0.1.2.json`, `docs/extensions/skia-mcp-tools-v0.1.0.yaml`, `mini-services/mcp-server/`) — the queued **MCP v0.1.3 regen** (sync-x-error-codes fixes, typed registry outputSchema, TLD lint) remains the next MCP pass, per release-notes v0.4.0 "What's next"; the MCP schema's own endpoint (`https://mcp.skia.money/api/mcp`, $id `mcp.skia.money/schema/...`) already uses the operator-owned domain, so the MCP layer carries no talos residue.
- `contracts/` — no contract changes this pass.

## Cloudflare handoff notes (operator)

- **Upload `docs/mvp-spec-v0.4.1.yaml`** — it is self-contained (no external $refs), OpenAPI 3.1.0, 23 paths, `servers` pinned to `https://api.skia.money`. It replaces v0.4.0 as the upload artifact; do not upload v0.4.0 or earlier (they carry the erroneous talos base).
- The full operator walkthrough is **`docs/ops/cloudflare-golive-runbook.md`** (DNS/Tunnel wiring for `api.skia.money` and `mcp.skia.money`, API Shield schema upload, docs hosting, WAF/rate-limit posture, gotchas).
- Standing rule after ANY future deployment or error-registry change: re-run `bun run spec:sync-testnet` and `bun run spec:sync-error-codes`, then `bun run spec:check-drift` BEFORE re-uploading — the drift check is the pre-upload gate.
- If a second live hostname ever appears (e.g. a staging lane), ADD a servers entry — never silently edit a published one (wire-stability precedent, and now the talos lesson: corrections are recorded in-band, never silent).
