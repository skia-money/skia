# fern/ — SDK-generation evaluation workspace (skeleton)

Evaluation follow-up to the handwritten-SDK review: this directory holds a
FERN WORKSPACE SKELETON so the generated-SDK option can be compared against
the handwritten `packages/skia-sdk` on real evidence. It is NOT the runtime
SDK lane; nothing here ships until the operator decides.

## Layout

- `fern.config.json` — org + pinned CLI version (`npm install -g "fern-api@$(jq -er .version fern/fern.config.json)"`, the Megatron-LM convention).
- `generators.yml` — points at the SSOT spec **in place** (`../docs/mvp-spec-v0.4.7.yaml`); the spec is never copied, so there is no duplicate source of truth to drift.
- Output goes to `../sdks/fern-typescript` (gitignore that path before the first real generation).

## Verification evidence (2026-12-07, desk-side)

Run with the pinned CLI (`fern-api@5.241.0`):

- `fern check --warnings` — the committed SSOT spec PARSES CLEAN: 0 errors,
  2 warnings (both the same benign static-vs-param route ambiguity:
  `/api/wallets/smart/{address}` vs `/api/wallets/{address}/orders`).
- `fern generate --local --group sdk` — the generator pin
  (`fernapi/fern-typescript-sdk:3.48.2`) resolves and executes; the SDK emit
  itself was NOT completed in the sandbox because the generator runs in a
  Docker container and Docker is unavailable there. Desk-side with Docker:
  expect a one-command completion.
- NOT yet generate-verified end to end; the TypeScript generator pin is
  provisional until a real artifact is produced and diffed against
  `packages/skia-sdk`.

## Material finding for the decision

The OSS fern repo (fern-api/fern) is ARCHIVED and unmaintained ("This
open-source project is no longer maintained" banner). The npm CLI
(`fern-api`) is still actively released (5.241.0 works; 5.242.0 advertised),
and generator execution runs Fern's container registry — i.e. the SDK lane
is effectively SaaS-gated. That cuts against the repo's
sovereignty/no-black-box instincts (the handwritten SDK needs no third-party
runtime to build). The evaluation should weigh: generated multi-language SDKs
+ docs + this spec feedback loop vs. a third-party registry in the build path.

## Conventions (mirroring real-world fern repos)

- Never generate in pull-request CI; `fern generate --local --group sdk`
  desk-side (pimabill/billing convention).
- The spec stays the single source of truth; `generators.yml` references it
  relatively. A future spec-round rename (v0.4.8) must update this pointer.

## Decision points for the operator

1. Keep fern as a periodic eval lane (check + diff) or delete the skeleton.
2. If kept: register the `skia-money` org on the Fern platform (SaaS) or
   accept the unmaintained-CLI risk and pin hard.
3. If generated SDKs are adopted for any language, wire the output path +
   gitignore + a desk-side release script — never PR-CI generation.
