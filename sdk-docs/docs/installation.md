---
title: Installation
description: How to consume @skia-money/sdk today — monorepo imports, declaration builds, and the npm publication gate.
sidebar_position: 2
---

# Installation

## Not on npm (yet)

The package is **not published to npm**. Publication is gated on the mainnet-gate decisions (the CONTRACT-2/3/4 posture — see [Authentication](./authentication.md)); until those clear, consume the SDK from the monorepo. Bun resolves the TypeScript source directly:

```ts
import SkiaClient from "@skia-money/sdk";
// or, from within this repo:
import { SkiaClient } from "../../packages/skia-sdk/src/index";
```

The second form is the literal workspace path today. The first form works once the workspace alias `@skia-money/sdk` is wired into your package's dependencies — workspace-aliased and resolved by bun, with no registry involved.

## Declaration builds

To emit `dist/` with `.d.ts` declarations (for consumers that need types without compiling the TS source themselves):

```bash
cd packages/skia-sdk && bun run build
```

## Runtime surface

TypeScript-first, with a deliberately small dependency set — viem supplies the same crypto primitives the server uses, which is what makes commitment-hash parity by construction. There is no runtime secret handling: the SDK stores and transmits no key material, and signers are injected.

Next step: [Configuration](./configuration.md) — the full `SkiaClient` constructor surface.
