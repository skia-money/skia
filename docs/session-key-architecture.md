# Session-Key Architecture — Design Note (PHASE 3, design only — no implementation)

Status: DESIGN. The v1 model described in §2 SHIPPED in Step 3 (live on
Arbitrum Sepolia); the **v1.5 (v4-generation) P0-3 bounds in §2.1 are BUILT
(2026-11-15) pending the repin wave**; §3–§8 define the v2 generation and are
deliberately NOT implemented yet. Owner of this document: Skia core.

Governing principle (non-negotiable):

> **"Users choose restrictions, not Skia."**
> Skia ISSUES the machinery (account, policy modules, revocation rails) and
> NEVER the policy. A session key's permissions are chosen by the account
> OWNER (or by the agent's own operator, via signed policy tickets Skia
> merely countersigns for sponsorship). Skia's on-chain defaults exist only
> where Skia itself is the risk carrier (gas sponsorship), and they are
> swappable policy contracts — never hardcoded.

---

## 1. Threat model (why session keys exist)

AI agents need to ACT without a human pressing "confirm" per trade. Handing
an agent the root owner key concentrates catastrophic risk (key leak → total
drain). Session keys bound the blast radius:

| Risk | Bound by |
|---|---|
| Key leak | expiry (hours), one-key revocation |
| Runaway agent logic | per-window spend caps, selector allowlists |
| Malicious target | target allowlists + Skia's on-chain sponsorship policy |
| Approval drain | approvals owner-only; session keys cannot widen allowances |
| Censorship/custody | root owner ALWAYS outranks every session key (sovereignty) |

## 2. v1 (SHIPPED, Step 3) — on-chain policy on SkiaAccount

What exists today, for reference:

- **Storage**: on the account (`sessionPolicies[key] = { expiry, dailyLimitWei,
  spentTodayWei, windowStart }` + per-key target/selector allowlist mappings).
  Issued by the OWNER via a sponsored userOp (`setSessionPolicy`), enforced in
  `validateUserOp` AT the EntryPoint (no bundler/paymaster trust needed).
- **Limits**: absolute expiry (unix), rolling-24h native-value cap, per-key
  target+selector allowlists, approval-drain guard (approvals may only widen
  toward allowlisted targets; v3-generation accounts fix the guard's mask —
  v2-generation accounts fail closed on session approvals, and Skia's backend
  policy defuses this by granting the settlement allowance ONCE via the owner
  op and issuing session keys with swap-only selectors).
- **Revocation**: `revokeSessionKey(key)` — owner, on-chain, instant (expiry=0).
- **Skia's role**: Skia's API issues keys with ITS recommended agentic policy
  (trade-only: swap/swapAnySender on the deployed set, 24h, 0.001 ETH native
  cap) because TODAY the owner is Skia's server (testnet custodial). The
  moment owners are external, the same on-chain surface serves THEIR choices.

v1 limitations that motivate v2: native-value caps only (no token-notional
caps — the account is deliberately price-oracle-free), fixed 24h window
shape, allowlists are flat (no per-target selector pairing), no off-chain
delegation ergonomics (gasless revoke by the USER), no key metadata/labels
on-chain, and policy changes require an on-chain op per key.

## 2.1 v1.5 (v4-generation P0-3 bounds — BUILT 2026-11-15, pending repin)

The prototype review round (Skia Agent Console / Claude) exposed the last v1
hole: a session key could fill an order signed by ANY maker (the target+selector
allowlist never sees `order.signerWallet` — spec v0.3.1 R4-3 CAUTION admits
this), and nothing on-chain bounded TOKEN outflow. v1.5 closes both ON-CHAIN
(SkiaAccount.validateUserOp — survives a compromised off-chain signer and any
client-side failure), as one additive cut:

| Bound | Mechanism | Default posture (zero UX change) |
|---|---|---|
| **WHO** (maker) | `setSessionMakers(key, makers, allowed)` — per-key, owner-set; enforced on every swap-shaped inner call (selectors swap/swapAnySender, fixed-position calldata extraction verified 6/6 in tool-results/verify-p0-3-extraction.mjs) | UNCONFIGURED key → boot default = CANONICAL RELAYER (injected by the factory ctor; `setDefaultSessionMaker` retargets, 0 = deny-all). Explicit configuration always wins. |
| **HOW MUCH** (token) | `setSessionTokenCaps(key, tokens, caps)` — per-token rolling 24h outflow budgets in RAW units (oracle-free); the sender outflow (what the account GIVES) is charged per settlement | **FAIL CLOSED**: a swap-shaped call for a token without a configured cap is rejected — issuing a settlement-capable key REQUIRES binding caps (server issuance always does). |

Why default-RELAYER and not allow-all/deny-all: allow-all preserves the blind
spot until the owner opts in (security regression); deny-all breaks every
basic swap for session keys on day one (UX regression); boot-default-relayer
is neither sole-counterparty hard-coding nor a regression — the owner can
add/remove/replace freely (`setSessionMakers`), the boot value is a DEFAULT,
not a rule ("users choose restrictions, not Skia").

Coordinated surfaces in the same wave: factory ctor gains `defaultMaker`
(salt preimage → `skia.accountfactory.v4`; account addresses change for the
same (owner, salt) — v3-generation accounts are immutable and must be
re-provisioned to receive the fix), server issuance batches
setSessionPolicy + setSessionMakers + setSessionTokenCaps + the one-time
standing approvals into ONE sponsored userOp, the session-keys API gains
`dailyTokenLimit` (default 250.0/token/24h) and persists `makers` +
`tokenCaps` for audit.

## 3. v2 permission model — root owner vs. session keys

```
ROOT OWNER (never leaves the user's control)
  ├─ can do EVERYTHING the account can do (execute/executeBatch, any target)
  ├─ issues/revokes session keys and their policies (the ONLY grantor)
  ├─ can veto any session key op retroactively (cancelUpTo-style nonce walls)
  └─ CAN NEVER BE OVERRIDDEN by a session key — enforced by the account, not
     by Skia (a session key's validation branch is strictly a SUBSET of owner
     powers, by construction in validateUserOp)

SESSION KEY (delegated, ephemeral)
  ├─ MAY: submit userOps THROUGH the EntryPoint only (never direct calls)
  ├─ MAY: execute/executeBatch over the account — every inner call checked
  │       against ITS OWN policy (targets × selectors × caps × expiry)
  ├─ MAY NOT: touch the account's admin surface (policy issuance, owner
  │           changes, EntryPoint deposits/withdrawals) — excluded by the
  │           policy grammar, not by convention
  └─ MAY NOT: escalate (no policy-granting, no self-prolongation; expiry is
              monotone — a refresh can shorten, never extend)
```

Escalation-immunity rule for v2 (to implement): the policy grammar itself
must reject any call whose SELECTOR ∈ {setSessionPolicy, revokeSessionKey,
upgradeTo, addDeposit, withdrawDepositTo} regardless of the allowlist, and
target == account with any selector outside the self-management whitelist is
invalid. (v1 approximates this with the protected-target check.)

## 4. Policy storage — on-chain vs. off-chain signed (hybrid by default)

| Layer | What lives there | Why |
|---|---|---|
| **On-chain (authoritative)** | expiry, spending caps, enforcement grammar, revocation bit | enforcement MUST NOT depend on any server — self-sovereign accounts outlive Skia; EntryPoint-level enforcement survives Skia's death |
| **Off-chain (signed ticket)** | rich context: labels, purpose strings, per-token notional caps priced off-chain, agent identity/metadata | cheap, expressive, revocable at the SPONSORSHIP layer without an op; Skia countersigns only what the owner signed |
| **SkiaPaymaster policy contract** | WHAT Skia is willing to sponsor (today: settlement-only) | Skia's own risk surface, swappable via the factory admin lane |

v2 composition rule: an op is executable iff (on-chain policy passes) AND
(userOp signature verifies). An op is SPONSORED iff additionally (off-chain
quota passes) AND (SkiaPaymaster's bound policy passes). Two independent
gates, two independent failure modes, no shared trust.

Off-chain ticket format (sketch, NOT implemented): EIP-712 typed data over
`SessionTicket{key, account, expiry, caps, targets[], selectors[], nonce}`
signed by the owner; Skia's sponsorship service verifies the owner signature
BEFORE countersigning the paymaster ticket. This gives "user chooses
restrictions" a concrete artifact even before v2 on-chain modules ship.

## 5. Spending limits & expiration models

Native (v1, kept): rolling 24h wei cap. **Token (v1.5, shipped in the v4
generation): rolling 24h RAW-UNIT outflow cap per token, enforced on-chain
against the order's sender amount — the §5 oracle-free design kept verbatim
(the binding is "amount of the sell token per window", never USD).**

Token-NOTIONAL caps (v2): cap the SOLD notional per swap priced off-chain —
computed OFF-CHAIN at ticket time (Skia's quote is the price source, capped by
the owner's signed notional), then enforced on-chain by a lightweight check that
the batch's sell-token amount ≤ remaining allowance. Deliberately
ORACLE-FREE: the binding is "amount of the sell token per op", not USD —
USD framing stays in the owner's signed ticket. (v1.5's raw-unit cap is the
on-chain floor beneath this; a v2 ticket can only TIGHTEN it.)

Expiration models (v2 grammar, user-selectable per key):

| Model | Semantics | Use case |
|---|---|---|
| Absolute | dead at unix T | "this agent until Friday" |
| Sliding | alive for N seconds after EACH use | long-lived low-risk agent |
| Op-count | N operations total | one-shot arbiter flows |
| Split-window | different caps per calendar window (e.g. 5 ops/day) | recurring strategies |

All models compile down to the same on-chain primitive: a monotone
`remaining(key) → uint256` with a rollover rule. Expiry is also enforced
through the EntryPoint's own validationData.validUntil (v1 behavior, kept).

## 6. Revocation flow (v2)

1. **Owner kill switch** (on-chain, instant): `revokeSessionKey(key)` —
   sponsored op, works even when Skia is offline (the user signs locally with
   the root owner; any bundler can relay it).
2. **User emergency brake via Skia API** (off-chain, instant-in-effect):
   Skia stops counter-signing sponsorship tickets for the key AND — when the
   user is custodial-testnet — the server refuses to co-sign. Explicitly a
   CONVENIENCE layer, not the security boundary.
3. **Natural expiry** — no action needed; `validationData.validUntil` makes
   the EntryPoint itself reject stale keys.
4. **Compromise containment**: a leaked session key can never touch the
   owner key, can never re-issue itself, and its damage ceiling = min(
   remaining caps) — the reason caps are on-chain, not in a DB.

## 7. What Skia must NEVER do (assertions encoded in design)

- Hold or derive a user's ROOT owner key in the v2 non-custodial mode
  (testnet custodial keys remain, loudly labeled).
- Choose default session policies for EXTERNAL owners — Skia's defaults ship
  as PRESETS the user picks and edits ("restricted trader", "read-only plus
  swap", "unlimited for 1h"), never silently applied.
- Make any session-key capability depend on Skia's liveness (the on-chain
  grammar and the EntryPoint enforce everything critical).
- Hardcode sponsorship policy into the paymaster or settlement path
  (ISponsorPolicy stays the single swappable seam).

## 8. Implementation sequencing (when v2 is called)

1. v2 account generation (SkiaAccount v4 generation): policy grammar
   (§3 immunity rule + §5 models) — artifact pin moves, addresses change;
   the factory's CREATE2 keeps them deterministic cross-chain.
2. ERC-7579-style module split: session enforcement as a MODULE rather than
   account code, so accounts and policies version independently (design
   review first: module trust model must not weaken the account).
3. Off-chain ticket flow (§4) + Skia API: `POST …/session-keys` accepts the
   OWNER-signed ticket (external owners) or a preset selection (testnet).
4. Migration: v1 keys expire naturally (≤24h); owners re-issue under v2.
   No state migration needed — policies are per-key, not global.
