# ERC-4337 Account Stack — Provenance (Step 3)

Philosophy (adopted in Step 2 planning): **"Additive and Staged"** — the 4337
factory/account/paymaster are NEVER written from scratch; they are forks of
the audited upstream stack, with Skia capabilities added in clearly delimited
sections. The EOA settlement path remains untouched and is the permanent
sovereignty escape hatch.

## Upstream source

- Repository: https://github.com/eth-infinitism/account-abstraction
- Tag: `v0.7.0` (the era of the canonical EntryPoint v0.7 singleton)
- License: GPL-3.0 (headers retained in every forked file)

| Skia file | Upstream file | Delta |
|---|---|---|
| `PackedUserOperation.sol` | `contracts/interfaces/PackedUserOperation.sol` | verbatim |
| `IAccount.sol` | `contracts/interfaces/IAccount.sol` | verbatim |
| `IPaymaster.sol` | `contracts/interfaces/IPaymaster.sol` | verbatim |
| `IEntryPoint.sol` | `contracts/interfaces/IEntryPoint.sol` + `IStakeManager.sol` + `INonceManager.sol` | trimmed to the functions Skia calls; signatures byte-identical |
| `AAHelpers.sol` | `contracts/core/Helpers.sol` | kept `_packValidationData(bool,...)`, `calldataKeccak`, `min`, `SIG_VALIDATION_*`; struct + parse variants not used by this fork removed |
| `UserOperationLib.sol` | `contracts/core/UserOperationLib.sol` | verbatim |
| `SkiaAccount.sol` | `contracts/samples/SimpleAccount.sol` (+ `core/BaseAccount.sol` logic inlined) | (1) UUPS/ERC1967 + OpenZeppelin removed — immutable account; (2) TokenCallbackHandler removed; (3) ADDITIVE session-key module (expiry, 24h native-spend cap, target+selector allowlists, approval-drain guard; **v4: per-key maker allowlist + per-token 24h outflow caps — the P0-3 fix — enforced in validateUserOp against fixed-order-shape calldata extraction**); (4) EIP-191 recovery inlined with EIP-2 s-bound |
| `SkiaAccountFactory.sol` | `contracts/samples/SimpleAccountFactory.sol` | direct salted construction instead of ERC1967Proxy+UUPS (no upgrade path); CREATE2 derivation inlined; **v4: ctor pins the canonical relayer as the boot-default session maker** (default-relayer posture); otherwise the audited createAccount/getAddress pattern |
| `SkiaPaymaster.sol` | `contracts/samples/VerifyingPaymaster.sol` + `core/BasePaymaster.sol` | flattened self-contained; ADDITIVE per-account sponsorship telemetry (postOp context = sender, `totalSponsoredWei`, `GasSponsored`); ADDITIVE on-chain sponsorship-policy hook (`ISponsorPolicy` consulted in validatePaymasterUserOp, soft-fail → EP AA34); stake/deposit management retained, admin = SkiaFactory |
| `ISponsorPolicy.sol` | — (Skia-original interface) | the swappable on-chain sponsorship-policy seam (policy-driven, never hardcoded) |
| `SkiaDefaultPolicy.sol` | — (Skia-original default policy) | "settlement-only" sponsorship: target == SwapERC20, ERC20 approvals granted TO SwapERC20, 0-value account self-management, deploy-only ops |

## EntryPoint

Skia does NOT deploy an EntryPoint. The stack binds to the CANONICAL,
universally-deployed EntryPoint v0.7 singleton:

    0x0000000071727De22E5E9d8BAf0edAc6f37da032

Pre-audited (eth-infinitism + one of the most audited contracts in the
ecosystem), same address on Arbitrum Sepolia / Base Sepolia / mainnets —
which also preserves the Step-2 cross-chain determinism story.

## Deterministic deployment (via SkiaFactory)

    universal proxy 0x4e59b44847b379578588920cA78FbF26c0B4956C
      └── SkiaFactory (salt "skia.factory.v1")
            ├── SkiaAccountFactory    salt "skia.accountfactory.v4"  ctor: (IEntryPoint, canonicalRelayer)   ← v4 (P0-3); v1/v2/v3 generations superseded
            ├── SkiaDefaultPolicy     salt "skia.paymasterpolicy.v1" ctor: (SwapERC20)
            └── SkiaPaymaster         salt "skia.paymaster.v2"       ctor: (IEntryPoint, verifyingSigner, policy)

Smart-account addresses are then a pure function of
(owner, salt, factory, entryPoint, defaultMaker) — no chainId anywhere in the
derivation. The v4 defaultMaker is the CANONICAL RELAYER (same address on
every canonical chain), so cross-chain determinism is preserved.

## v4 (P0-3, BUILT 2026-11-15 — pending the repin wave)

The account gains TWO on-chain bounds inside the session-key validation
branch (enforcement survives a compromised off-chain signer):

1. **WHO** — every swap-shaped inner call (selectors swap/swapAnySender,
   fixed-position calldata extraction, verified against real encodings in
   tool-results/verify-p0-3-extraction.mjs) must carry an order signed by a
   maker the OWNER allowlisted for that key (`setSessionMakers`). An
   UNCONFIGURED key falls back to the boot default = canonical relayer
   (injected by the factory; 0 = deny-all). This closes the spec R4-3 blind
   spot ("a raw userops batch can fill ANY maker-signed SwapERC20 order")
   with zero UX change.
2. **HOW MUCH** — per-token rolling 24h outflow budgets (`setSessionTokenCaps`,
   raw units, oracle-free). A swap-shaped call whose sender token has NO
   configured cap FAILS CLOSED — issuing a settlement-capable key REQUIRES
   bounding it.

Owner surfaces: `setDefaultSessionMaker` (boot-default retarget/clear),
`setSessionMakers(key, makers, allowed)`, `setSessionTokenCaps(key, tokens,
caps)`, views `sessionRemainingTokenBudget(key, token)` + `defaultSessionMaker`.
Servers batch all three owner calls + the one-time standing approvals into
ONE sponsored userOp at issuance (src/lib/server/chain/smart-account.ts).

POLICY LIFECYCLE: the paymaster's constructor pins the policy of its era, but
the binding is STORAGE — the owner rebinds policies at any time via
`factory.adminCall(paymaster, setSponsorPolicy(newPolicy))` without moving
the paymaster address (deploy script reuses the artifact and rebinds when the
(e.entryPoint, verifyingSigner) still match). Superseded artifact generations
(accountfactory v1/v2, paymaster v1) remain on-chain, empty and non-canonical;
the registry keeps them in history.

## Verification

```bash
cd contracts && forge build
bun run contracts:verify-account   # EP presence + factory/paymaster + address math + quota checks
```
