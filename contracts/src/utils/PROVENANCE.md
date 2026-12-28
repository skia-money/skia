# PROVENANCE — contracts/src/utils/

Vendored upstream, byte-for-byte. No local modifications.

| File | Source | License | Verification |
|---|---|---|---|
| `SafeTransferLib.sol` | [Vectorized/solady](https://github.com/Vectorized/solady) `v0.1.27` — `src/utils/SafeTransferLib.sol` (blob `5b322124c13b6dcd39e4e66495d258dcf53c3d9e`) | MIT | vendored via `raw.githubusercontent.com/Vectorized/solady/v0.1.27/src/utils/SafeTransferLib.sol`; byte-identity proven by `git hash-object` equality with the upstream blob SHA (2026-12-28) |

## History on this repo (honest note)

An earlier accidental landing of this directory on `main` (swept in with a
workspace snapshot during the evidence commits) was REMOVED by the F4 branch's
cleanup, and F4 initially shipped a hand-rolled `_callBool` wrapper instead
(self-contained per the then-standing no-OpenZeppelin stance). The operator's
2026-12-28 fork-the-audited-core decision reversed that stance; this vendoring
is the DELIBERATE restoration — the primitive is now upstream-audited code
rather than a reimplementation of it.

## Why this file exists (F4 upgrade, 2026-12-28)

- Morpho R1 (liveness, classified non-vulnerability): Skia's SwapERC20
  `_settle` originally used a strict `IERC20.transferFrom` bool-require, which
  reverts on USDT-style tokens that return nothing. The F4 wave fixed the
  semantics with `_callBool` (success AND code present AND (empty returndata
  OR decoded true) — exactly Qwen's specified predicate); this upgrade swaps
  the hand-rolled wrapper for Solady's `trySafeTransferFrom`, which implements
  the identical acceptance semantics in audited code (`extcodesize` checked,
  so a codeless address can never pass).
- SwapERC20 calls `trySafeTransferFrom` and keeps its leg-specific revert
  strings (`SIGNER_TRANSFER_FAILED` / `FEE_TRANSFER_FAILED` /
  `SENDER_TRANSFER_FAILED`), so the relayer error taxonomy
  (`src/lib/server/chain/aa-revert.ts`, `chain/settlement.ts`) is unchanged
  and the F4 battery needed no behavioral changes.
- Deployed-bytecode note: `SafeTransferLib` is an internal library — only the
  referenced function (`trySafeTransferFrom`) is inlined into SwapERC20; the
  unused functions (Permit2, ETH force-send variants, …) are dead-code
  eliminated by solc and ship in no runtime bytecode.
- Real AirSwap SwapERC20 v4.3 uses this same library for its settlement
  transfers (verified against `airswap-protocols/source/swap-erc20/contracts/SwapERC20.sol`
  at `main`, blob `a201838f`), which is precisely the reputation argument for
  forking audited primitives instead of hand-rolling.

## Upstream compatibility

`pragma solidity ^0.8.4` — compiles unchanged under the repo's pinned
`solc = 0.8.28` (foundry.toml). No remappings needed (single self-contained
file, no imports).
