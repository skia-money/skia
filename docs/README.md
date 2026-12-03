# Skia Documentation Architecture — pipeline runbook

This folder is the **Mintlify deployment root** for `docs.skia.money`. It is one
of four surfaces fed from this repo (the single source of truth). This runbook
is the wiring guide: what feeds what, how to connect each service, and the
content rules that keep the docs honest.

---

## 1. The map

| Host | Serves | Built from | Wired by |
| --- | --- | --- | --- |
| `skia.money` | Landing page | operator's site | Cloudflare zone (already live) |
| `docs.skia.money` | General developer docs (this site) | `docs/` (Mintlify) | Mintlify ↔ GitHub ↔ Cloudflare |
| `sdk.skia.money` | SDK-specific docs | `sdk-docs/` (Docusaurus) | GitHub ↔ Docusaurus build ↔ Pages |
| `api.skia.money` | The API runtime | the Next.js server (repo root) | GitHub ↔ Fly.io |
| `mcp.skia.money` | MCP server (Streamable HTTP) | `mini-services/mcp-server/` | same host as the API, port 3020 |

Developer journey (what a new integrator sees):

1. Discovers Skia at `skia.money`.
2. Reads concepts here (`docs.skia.money` — Introduction, Quickstart, Core Concepts).
3. Wants the SDK → follows the SDK guide, which links to `sdk.skia.money` (Docusaurus) for the full reference.
4. Needs exact wire details → the generated API Reference here, built straight from the spec of record.
5. Calls `api.skia.money` (and agents can drive everything through `mcp.skia.money`).

## 2. Source-of-truth rules (do not break these)

- **The spec of record is `docs/mvp-spec-v0.4.7.yaml`** (OpenAPI 3.1.0). It is
  the ONLY OpenAPI document — there is deliberately no duplicate copy. The
  Mintlify API Reference renders it in place (`"openapi": "/mvp-spec-v0.4.7.yaml"`
  in `docs.json`), and the Docusaurus site links back here for the reference.
- **Versioning discipline**: a new spec version is a new file
  (`mvp-spec-v0.4.8.yaml`, ...), never an in-place rewrite. When the version
  bumps, update ONE line in `docs.json` (the `openapi` path) and one link in
  `docs/README.md` + the SDK docs. The Mintlify API reference regenerates on
  merge.
- **Wire changes are additive only** — no rename, no removal, no shape edit on
  existing fields. Corrections to docs are **in-band, never silent** (same rule
  as the spec itself).

## 3. Mintlify — `docs.skia.money` (this folder)

What is here:

```
docs/
├── docs.json               # the Mintlify manifest (mint.json was renamed docs.json — same role)
├── favicon.svg
├── mvp-spec-v0.4.7.yaml    # lives here already — the spec of record, rendered as the API Reference
├── introduction.mdx · quickstart.mdx · architecture.mdx
├── concepts/ (invoices · settlements · sponsorships · attestations)
├── sdk/ (typescript · python)
├── mcp-server.mdx
├── examples/ (invoice-lifecycle · agent-session)
└── api-reference/overview.mdx   # narrative companion to the generated endpoint pages
```

Wiring steps (operator):

1. Push the repo to GitHub.
2. In the Mintlify dashboard: **connect the GitHub repo**, and set the
   **deployment root directory to `docs/`** (monorepo mode — Mintlify then
   serves only this folder and reads `docs.json` from its root).
3. First deploy lands on a `*.mintlify.app` preview URL. Verify rendering
   BEFORE touching DNS.
4. Dashboard → **Custom Domains** → add `docs.skia.money`. Mintlify shows the
   exact CNAME target for the record — create it in the Cloudflare zone
   (`skia.money`), proxied per Mintlify's guidance. Certificate provisioning is
   automatic.
5. Content check: Introduction, one concept page, and two generated API pages.

Local preview (optional, on a machine with network access):

```bash
cd docs && npx mintlify dev
```

Note on the manifest: Mintlify's current manifest is **`docs.json`** (the
schema was renamed from `mint.json`; `mint.json` remains accepted legacy).
This repo uses the current `docs.json` schema — same file, same role, future
-proof.

## 4. Docusaurus — `sdk.skia.money` (`sdk-docs/`)

The SDK-specific reference (installation, configuration, authentication, error
handling, advanced usage, migration guides) is scaffolded and ready to build:

```bash
cd sdk-docs && npm install && npm run dev    # local
npm run build                                 # output: build/
```

Deploy options (pick one):

- **Cloudflare Pages** (recommended — same zone you already own): connect the
  GitHub repo, build command `npm run build`, output directory `build/`, then
  attach the custom domain `sdk.skia.money` in the Pages project.
- **GitHub Pages**: `organizationName`/`projectName` are already in
  `docusaurus.config.js` (placeholder semantics noted inline); `npm run deploy`
  once the repo lives under the GitHub org.

Every SDK page cross-links back to `docs.skia.money` for concepts and the API
reference — the two sites are deliberately split: Mintlify = protocol +
API, Docusaurus = package-level SDK reference.

## 5. API runtime — `api.skia.money`

- Primary plan: **Fly.io** connected to the GitHub repo (their step in the
  go-live sequence). The repo builds as a Next.js standalone server.
- The older posture — always-on VPS behind a Cloudflare Tunnel — remains fully
  documented in `docs/ops/cloudflare-golive-runbook.md` and is the fallback if
  Fly.io is not desired.
- WAF/rate-limit armor for the hostname is covered in the same runbook (the
  faucet is an anonymous write; keep the rate-limit rule).
- Planned per that runbook: serve the spec from the runtime itself
  (`GET /api/openapi.yaml`) so agents fetch truth from the live host.

## 6. MCP server — `mcp.skia.money`

`mini-services/mcp-server/` is a Bun, stateless Streamable-HTTP server
(port 3020, protocol `2025-06-18`), fronting the same origin API. Discovery:
`GET /` and `GET /schema` (machine-readable tools schema); health: `GET /health`.
Wire it on the same tunnel/host plan as the API. Content for integrators lives
at `mcp-server.mdx` on this site.

## 7. Division of labor (go-live sequence)

Operator (dashboard-side):

1. Cloudflare DNS is live (done — `skia.money` zone on Cloudflare).
2. Push the repo to GitHub.
3. Connect Mintlify → set root directory `docs/` → verify preview → add
   `docs.skia.money` custom domain + CNAME.
4. Connect Fly.io to the repo → `api.skia.money`.
5. Connect Docusaurus build (Pages) → `sdk.skia.money`.
6. Point `mcp.skia.money` at the MCP mini-service host.

Repo-side (already in place):

- Mintlify manifest + all MDX content (this folder).
- The spec of record + generated error-code block (77 rows, 6 groups).
- `sdk-docs/` Docusaurus scaffold (install/build happens outside the sandbox).
- `mini-services/mcp-server/` + schema served live.

## 8. Content rules for this folder

- Adding a page: create the `.mdx` file AND add it to a group in `docs.json`
  navigation. Mintlify renders exactly what navigation declares.
- No invented error codes, endpoints, or fields — the MCP-2 rule holds for
  docs too: if a code exists, it is in the generated `x-error-codes` block;
  if a path exists, it is in the spec of record.
- Keep the disclosure voice: custody, auth posture, simulated lanes, and
  ledger-trust boundaries are stated plainly, never hidden.
- Money on the invoice surface is integer atomic-unit arithmetic; docs never
  show floats touching money.
