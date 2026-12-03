# Cloudflare Go-Live Runbook — api.skia.money (operator's first API deployment)

Operator context: first API deployment; `skia.money` registered via
Cloudflare Registrar (zone already on Cloudflare); goal is the Skia Agentic
Settlement API live at `https://api.skia.money`, MCP server at
`https://mcp.skia.money`. Spec of record: `docs/mvp-spec-v0.4.2.yaml`
(OpenAPI 3.1.0, 23 paths, `/api`-prefixed).

---

## 0. TL;DR checklist

1. Run the API on a persistent machine (VPS / always-on box) — NOT a sandbox.
2. Cloudflare Zero Trust → Tunnel → public hostname `api.skia.money` → `http://localhost:3000`.
3. `curl https://api.skia.money/api/layer-info` — JSON = live.
4. Upload `docs/mvp-spec-v0.4.2.yaml` to API Shield schemas (optional, plan-dependent) + serve it from the API + publish rendered docs.
5. WAF rate-limit rule on the hostname (faucet is an anonymous write).
6. Second tunnel hostname `mcp.skia.money` → `http://localhost:3020`.

## 1. Mental model (read this first)

Uploading the OpenAPI YAML to Cloudflare **does not create working endpoints**.
Three separate pieces, three separate jobs:

| Piece | What it is | Where it lives |
| --- | --- | --- |
| **Contract** | `mvp-spec-v0.4.2.yaml` — describes the 23 endpoints; used for validation, docs, codegen | repo + served by the API + (optionally) API Shield |
| **Engine** | the running Next.js server (quote/commit/reveal/wallets/userops), Prisma/SQLite, chain RPC, signer keys | a machine you control, running 24/7 |
| **Address + armor** | DNS name, TLS, WAF, rate limits, schema validation | Cloudflare (the zone you already own) |

Cloudflare is excellent at the third piece and good at hosting auxiliary
pieces of the first; it cannot be the second — the engine needs the repo's
keys, database, and Foundry-deployed contract state.

## 2. Step 1 — run the API on a persistent machine

Any small Linux box with outbound internet works (Hetzner/DigitalOcean/etc.).
Cloudflare Tunnel means **no inbound ports, no public IP required**.

```bash
# on the origin machine
git clone <your-repo> skia && cd skia
bun install
bunx prisma generate && bun run db:push
cp .env.example .env   # fill: DATABASE_URL, SKIA_EVM_NETWORK=<lane>, role keys, RPC overrides
bun run build          # produces .next/standalone
bun run start          # standalone server on port 3000; verify http://localhost:3000/api/layer-info
```

Operational notes:

- Use a process supervisor (systemd unit or `pm2`/`tmux`) so it survives
  reboots. `bun run start` is the production entry (`server.log` is its log).
- Per-lane gas grants and RPC overrides follow the Tetrad runbook
  (`docs/release-notes-v0.4.0.md`), with ONE correction (fee-truth, external
  12-tx measurement 2026-11-19, spec v0.4.3): Mantle Sepolia priced flat at
  ~50 gwei with l1Fee = 0 that day — approve+swap ≈ 0.0073 MNT, so the old
  "0.2 MNT taker grant" posture is ~34× over-provision. KEEP the RPC override
  (`SKIA_EVM_RPC_MANTLE_SEPOLIA=https://mantle-sepolia.drpc.org` — official
  Mantle RPC caps estimate allowance) but treat Mantle fees as VOLATILE: size
  grants for the bad case and re-measure periodically. See
  `docs/release-notes-v0.4.3.md` and the spec v0.4.3 canonicalChains.note.
- **Never** commit or paste the role keys anywhere Cloudflare-side; they stay
  in `.env` on the origin (mode 600). Mainnet key ceremony is a separate,
  stricter ritual (see `mainnetAddressPolicy` notes in the release notes).

## 3. Step 2 — wire `api.skia.money` with a Cloudflare Tunnel (recommended)

Dashboard path (zero CLI on Cloudflare's side; one small agent on the origin):

1. **Zero Trust** (in the skia.money account) → **Networks → Tunnels** →
   **Create a tunnel** → choose **Cloudflared** → name it `skia-api`.
2. The wizard shows a one-line install command with a token — run it on the
   origin machine (installs the `cloudflared` connector).
3. In the tunnel's **Public Hostnames** tab → **Add**:
   - Subdomain `api`, domain `skia.money`, path (empty)
   - Service: `HTTP`, URL `localhost:3000`
   - Save. Cloudflare **auto-creates the DNS record** (proxied CNAME to the
     tunnel) and the edge TLS cert — nothing to do in DNS manually.
4. Repeat for MCP: **Add** subdomain `mcp`, domain `skia.money`, service
   `HTTP`, URL `localhost:3020` (the MCP mini-service, Step 6).

Why Tunnel over a plain DNS A record: the origin IP stays private, TLS is
terminated at the edge, no cert management, and you get access logs + the
option to layer Zero Trust policies later. A plain proxied A record works too
if the origin already has a public IP — set SSL/TLS mode to **Full (strict)**
and terminate real TLS at the origin.

## 4. Step 3 — verify from outside

```bash
curl -s https://api.skia.money/api/layer-info | head -c 400   # discovery, anonymous
curl -s https://api.skia.money/api/quote?baseToken=USDC&quoteToken=DAI \
     -H 'Authorization: Bearer 0x<wallet>' | head -c 400      # sovereign quote
```

Expect JSON (not HTML error pages). If you get a Cloudflare 5xx, check the
tunnel connector status (Zero Trust → Tunnels) and the origin's
`server.log`. Then run one full E2E lane from the Tetrad runbook
(`bun tool-results/settle-e2e-public-2026-11-19.mjs <lane>` from the origin)
to confirm settlement works through the public hostname.

## 5. Step 4 — put the YAML where it counts

Three distinct "uploads", in increasing effort:

1. **Serve the contract from the API itself (do this).** Add one route
   (`GET /api/openapi.yaml`) that returns
   `docs/mvp-spec-v0.4.2.yaml` as `text/yaml`. The contract becomes
   discoverable at `https://api.skia.money/api/openapi.yaml` — agents and
   teammates fetch truth from the live host, never from a stale copy.
2. **API Shield schema validation (optional hardening).** Dashboard → zone
   `skia.money` → **Security → API Shield → Schemas** → upload
   `docs/mvp-spec-v0.4.2.yaml` → associate with hostname `api.skia.money`.
   Start in **passive/observe** mode, review the endpoint traffic map, then
   flip **active** validation so malformed requests are dropped at the edge,
   before your origin sees them. Availability depends on your plan tier — if
   your plan lacks it, skip without losing anything essential.
3. **Rendered docs (nice-to-have).** Cheapest good option: a Cloudflare Pages
   project (drag-and-drop) containing a single Scalar or Redoc HTML page that
   loads the YAML from `api.skia.money/api/openapi.yaml`. Five minutes, gives
   you `docs.skia.money` (or a Pages preview URL) humans can read. For quick
   local preview while iterating: paste the YAML into editor.scalar.com.

## 6. Step 5 — armor the hostname

- **Rate limiting**: zone → **Security → WAF → Rate limiting rules** →
  e.g. 60 requests/min per IP on `http.request.uri.path contains "/api/"`.
  Rationale: `POST /api/wallets/{address}/faucet` is an anonymous write that
  triggers real on-chain relayer transfers (disclosed griefing vector in the
  auth posture, `x-auth-posture`) — rate caps are the first-line brake.
- **Bot fight mode**: Security → Bots (on).
- **TLS minimum version** 1.2 (SSL/TLS → Edge certificates).
- Cloudflare proxy timeouts are ~100 s — fine for quote/commit/reveal
  (seconds), but keep long background work (faucet relays, userOps) inside
  that envelope or make them async.

## 7. Step 6 — `mcp.skia.money` (the MCP server)

The MCP server already exists: `mini-services/mcp-server/` — Bun, stateless
Streamable HTTP on **port 3020**, protocol 2025-06-18, serving the corrected
tools schema (v0.2.0 tool set). It talks to the same origin API.

```bash
cd mini-services/mcp-server && bun run start   # supervisor-managed like the API
```

Wire it with the **same tunnel** (Step 2, second public hostname,
`mcp` → `localhost:3020`). Verify:

```bash
curl -s https://mcp.skia.money/ -X POST -H 'Content-Type: application/json' \
  -H 'Accept: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

Then point an MCP client at `https://mcp.skia.money` (Streamable HTTP).
Upcoming `MCP v0.1.3 regen` (release-notes v0.4.0 queue) refreshes the schema
JSON: error-code sync fixes, typed registry outputSchema, TLD lint — the
talos-domain item is already satisfied (schema endpoint + $id already use
mcp.skia.money; the REST spec carried the only talos residue, fixed in v0.4.1).

## 8. Gotchas

- **The sandbox is not a host.** Everything above assumes the API runs on a
  machine you keep alive; the dev sandbox can't receive public traffic.
- **Tor is orthogonal.** The spec's Tor hidden service originates at the
  origin machine (cloudflared can't front `.onion`); run the onion service on
  the origin box separately when that lane is activated.
- **One network at a time.** The runtime is singular (`SKIA_EVM_NETWORK`);
  multi-backed runtime is a future wire change (SV-7), not a Cloudflare one.
- **Corrections are in-band, never silent.** v0.4.1 replaced talos with
  skia.money and *said so* in the file. Future server changes follow the same
  rule: edit + record (change list + description), never silently.

## 9. Where the MCP artifacts live (options + tradeoffs)

There is no "MCP schema upload" dashboard like API Shield — the MCP schema is
served by the MCP server at runtime and versioned like code. Options:

| Option | Role | Pros | Cons | Verdict |
| --- | --- | --- | --- | --- |
| **Private git repo** | source of truth for `mcp-schema-vX.Y.Z.json`, tools extension, server code | versioning, review, rollback; pairs with the change-list discipline | none material | **Store here (already does)** |
| **Served live by the MCP server** (`GET /schema/v0.1.3.json` on `mcp.skia.money`) | runtime discoverability; matches the schema `$id` | clients fetch truth from the live host | requires the server up | **Do this at v0.1.3** |
| **Cloudflare Workers (agents SDK) remote MCP** | alternative runtime at the edge | managed OAuth, edge-scale | re-platform: the current Bun server calls the origin API; Workers adds a rewrite + new auth design | later, if multi-tenant demand appears |
| **npm package** (`npx skia-mcp`) | local stdio distribution for counterparties | zero-host for consumers; keys stay client-side | public code or private-registry cost; version churn | only when a counterparty asks |
| **GitHub Releases / asset hosting** | point-in-time schema archives for integrators | immutable links per version | duplication vs repo | optional tagging nicety |

Recommended posture: repo = source of truth → server serves the current
schema live → tag a release per schema version. The REST spec upload story is
different (API Shield + Pages docs) and covered in Step 4.

## 10. Post-go-live queue (unchanged from release-notes v0.4.0)

1. Registry read-path implementation (`/api/registry`, Phase-2 forward contract).
2. Mantle-first decision (operator's call; funding + verification lean Mantle).
3. MCP v0.1.3 regen, then the SV queue (SV-1/4/5/6/7-10) and the 4337 userOp
   lane smoke on m/b/e.
