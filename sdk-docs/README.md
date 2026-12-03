# @skia-money/sdk-docs

Docusaurus documentation site for `@skia-money/sdk`, deployed at **sdk.skia.money**.

The GENERAL developer docs live separately at **docs.skia.money** (Mintlify, built from `docs/` in the repo root); the two sites cross-link. The API reference is generated from the OpenAPI spec of record (`docs/mvp-spec-v0.4.7.yaml`). The SDK narrative on this site (quickstart posture, chains, stablecoins, edge payments, custody and auth) is grounded in `packages/skia-sdk/README.md` — where this site and the SDK README disagree, the README wins and the site gets fixed.

## Local run

```bash
npm install
npm run dev     # dev server (default http://localhost:3000)
npm run build   # static build → build/
```

Node >= 20 (`engines` in package.json).

## Deployment

Two supported options:

| Option | Setup |
| --- | --- |
| GitHub Pages | `organizationName` / `projectName` are already set for a PROJECT site (github.com/skia-money/sdk-docs); run `docusaurus deploy` (`npm run deploy`). NOTE — a project site requires `url: "https://skia-money.github.io"` and `baseUrl: "/sdk-docs/"` in docusaurus.config.js. |
| Cloudflare Pages | Connect the repo; build command `npm run build`; output directory `build/`; custom domain `sdk.skia.money`. The current `url` / `baseUrl` in docusaurus.config.js assume this path. |

`url`, `baseUrl`, `organizationName`, and `projectName` are placeholders — adjust when the operator wires DNS.

## Status

The scaffold is ready-to-build. Dependencies are NOT installed in this sandbox (no network installs happen here) — run `npm install` on the machine that has network access after the repo is pushed to GitHub, then `npm run build` to verify.

Known follow-ups beyond the scaffold:

- The root route `/` has no index doc yet (docs are served at `/intro`, `/installation`, ...). Promote a landing page when content work resumes — e.g. give `docs/intro.md` a `slug: /` or add a dedicated `docs/index.md`.
- The docs mirror SDK v0.2.1 while the wire (spec v0.4.7, round-13 amendment E) carries twelve app-chain keys. The gap is documented in the [Advanced usage](docs/advanced-usage.md) wire-drift section and tracked in `docs/ops/sdk-hardening-drift.md`; it is not silently papered over anywhere.
