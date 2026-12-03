# WS-G — Identity / Email / Identitider (v0.3.0 workstream — PLACED, NOT ACTIVATED)

> Status: **placed** into the v0.3.0 testnet major release as a named workstream.
> **Nothing is activated.** The current bearer testnet auth keeps running verbatim.
> Activation is gated on the operator green-light at the v0.3.0 planning gate.
> This document is the planning-gate input: scope, verified anchors, and the
> sequencing record — not a change list. No spec file, server file, SDK file,
> or contract was edited for this workstream.

---

## 0. The three phases (operator framing, adopted verbatim)

| Phase | What | Ships in | Activates |
|---|---|---|---|
| 1 | **SIWE replaces address-as-identity bearer** — real signature-verified auth | server cut **v1.7.0** | nothing before then; bearer keeps running |
| 2 | **Optional email linkage** — hashed attestation binding multiple keys to one agent identity (never plaintext at rest) | after Phase 1 | opt-in, additive |
| 3 | **Identitider ladder** — Anonymous → Attested → Verified, orthogonal to volume tiers; gates rate limits, rebate eligibility, order caps; never adds rebate % | after Phase 1/2 | policy layer, not rebate math |

MCP-aware by design: identity tokens are carried by MCP clients; tier
provenance is extended to identity attestations. Reads never gate (the
registry's own discipline — `501 PHASE_GATED` lives on execution paths only).

## 1. Verified anchors (CLAIM-1 — every claim cites its file)

The standing rule holds: spec claims were re-verified against the artifacts
before this workstream was placed. Result — for once, the spec's earmark is
**real**: the v1.7.0 SIWE reservation exists and is internally consistent.

| Anchor | File:lines | Says |
|---|---|---|
| Deferred feature block | `docs/mvp-spec-v0.3.1.yaml:97–113` | `deferred: feature: SIWE (EIP-4361) + real signature-verified bearers; version: v1.7.0` + the R4-1-corrected taker-side rationale |
| Paths guard note | `docs/mvp-spec-v0.3.1.yaml:~823` | "bearer auth is address-as-identity (see x-auth-posture; SIWE lands v1.7.0)" |
| Security scheme | `docs/mvp-spec-v0.3.1.yaml:1915–1926` | `ethSigAuth` is a SIMULATED bearer (`bearerFormat: ethereum-signature`, token = `0x<walletAddress>`); real EIP-191/EIP-712 + SIWE sessions arrive v1.7.0 |
| Posture decision record | `docs/auth-posture-testnet.md` §1–§5 | surfaces table, honest limitations, R4-1 correction (dated 2026-11-15), SIWE sketch, mainnet checklist |
| Bearer mechanics | spec x-auth-posture cites `src/lib/server/auth.ts:4–14` (regex check only) | server file remains the authority; re-verify at implementation time |
| Gating surfaces the ladder binds to | `src/lib/server/rate-limit.ts` (`checkRateLimit`, `cooldownOk`), `src/lib/server/tier.ts` (`tierForVolume`, `rebateRateOf`), `src/app/api/rebate/route.ts` (501 stub), `src/lib/server/sponsor-budget.ts` | the four policy points Phase 3 can gate without touching rebate math |

The R4-1 correction is already landed in both the spec block and the posture
doc: **a forged bearer CAN drive commit/reveal or userops against someone's
wallet** (taker-side authorization is the API credential on every custody
path). Identity (Phase 1) + custody encryption-at-rest is what closes it. That
correction is the strongest justification for this workstream existing at all.

## 2. Phase 1 — SIWE / real bearers (server v1.7.0 cut)

Scope inherited from posture doc §4 (adopted, not re-invented):

- EIP-4361 sign-in for the hosted UI (human path): wallet signs a SIWE message
  (domain, uri, nonce, issued-at, statement binding the integrator id); server
  verifies and issues a session cookie. Human sessions get wallet-bound
  identity; the **bearer stays** for the pure API/agent path.
- Real `ethSigAuth` for API agents: bearer becomes an actual EIP-191 signature
  over a server-issued challenge (or a short-lived JWT derived from one).
  Address is **recovered, not asserted**.
- Nonce store + replay protection for SIWE messages (single-use, TTL).

What the §4 sketch leaves open — this workstream's planning-gate scope:

1. **Challenge/verify contract**: `POST /auth/challenge` → nonce + domain +
   issued-at; `POST /auth/verify` → token (TTL, revocation, single-use nonce).
   Every new error code goes through the server error registry + the generated
   `x-error-codes` + CI drift check — never hand-written into the spec (the
   `INSUFFICIENT_PAYMASTER_DEPOSIT` lesson is standing policy).
2. **OpenAPI shape**: `ethSigAuth` becomes a real signature scheme; a separate
   `siweSession` (cookie) scheme covers the hosted UI. 401/403 error shapes
   stay UNCHANGED (`UNAUTHORIZED` / `FORBIDDEN`, `retryable: false`) so
   existing agent code survives the upgrade (posture §5 guarantee).
3. **SDK impact**: `packages/skia-sdk` client auth handling — challenge fetch,
   sign with the agent key, retry-on-expiry. Ships only against a reviewed
   change-list (WS-A hardening passes first, then the identity delta).
4. **MCP-awareness**: identity tokens are carried by MCP clients and passed
   through the MCP server → REST boundary; no MCP tool gates on identity
   (reads never gate); `mcp-schema` auth note updated additively only (WS-E
   principle).
5. **Identity ≠ settlement**: the EIP-712 maker `Order` signature verified by
   SwapERC20 via `ecrecover` REMAINS the settlement authorization. Identity
   upgrades the API/auth layer only. The P0 contract nonce re-key
   (`signerWallet`) is the contract-side fix and stays the critical path;
   identity never gates it and never substitutes for it.
6. **Phase-1 non-goals**: no email (Phase 2), no ladder enforcement (Phase 3),
   no rebate changes, no custody-model change beyond what Item 2 already owns.

## 3. Phase 2 — optional email linkage (hashed attestation)

- Multiple keys bound to ONE agent identity via an email attestation.
  **Never plaintext at rest** — salted hash only; email is a
  credential-binding convenience, not an identity primitive.
- Opt-in and additive: an identity carries 0..N keys; absence of an attestation
  must not degrade any Phase-1 capability.
- Open design questions (planning gate): verification provider (magic-link OTP
  vs external), attestation storage schema (Prisma), re-binding/revocation UX,
  erasure posture (per-identity salt rotation makes the hash non-linkable after
  deletion).

## 4. Phase 3 — identitider ladder (Anonymous → Attested → Verified)

- **Orthogonal to volume tiers.** `tierForVolume` keeps computing rebate % by
  volume; the ladder GATES other knobs: rate limits (rate-limit key space),
  rebate **eligibility** (not rate), order caps (commit/reveal + userops
  lanes), and optionally the per-wallet-per-day sponsor grant (sponsor-budget).
  It never adds rebate %.
- Ladder mapping (draft for the gate): **Anonymous** = today's posture
  (asserted bearer address); **Attested** = Phase-2 attestation or
  signature-verified agent key; **Verified** = human-verified (SIWE session +
  email linkage) or credential-bound agent identity.
- MCP-aware provenance: responses carry the identity level that gated a limit
  (facts-not-advice discipline maintained; no recommendation surface).

## 5. Where it fits (the operator's placement question, answered)

- **Testnet**: WS-G is a v0.3.0 named workstream. Phase 1 IMPLEMENTATION rides
  the server v1.7.0 cut, which sits behind the P0 critical path (re-key →
  claim-before-execute → v1.7.0). Docs land now as planning-gate input.
- **Docs**: this file is the workstream home; the gameplan carries the WS-G
  pointer. Spec edits happen only at the planning gate, as change-list entries
  — no silent spec edits (spec-pass discipline).
- **Workstream interlock**: WS-A (SDK hardening) and WS-E (MCP schema) must
  treat auth surfaces as identity-pending: additive-only, no speculative auth
  work that Phase 1 would rewrite.

## 6. Sequencing record (why this comes before seeds / before more hardening)

1. **Before further OpenAPI/SDK hardening edits** — the identity delta touches
   the same files (`securitySchemes`, `client.ts` auth, `mcp-schema` auth
   note, error registry). Speccing first means those files are written once
   against the target shape, not twice.
2. **Seed phrases are orthogonal.** They unlock the re-injection drill (wipe
   #7) and the CV-1 live legs — not identity. They can be sent whenever; this
   workstream consumes none of them.
3. **Nothing is displaced.** WS-G is docs-only; the contract critical path
   (re-key, CV-1 chain) runs in the parallel contract lane.

## 7. Planning-gate checklist (what the green-light unlocks)

- [ ] Spec change-list: `x-auth-posture` moves from `deferred` to `scoped`;
      new `securitySchemes` shape; error-registry additions for auth codes.
- [ ] `mcp-schema` additive auth-token-carriage note.
- [ ] SDK issue: `client.ts` challenge/sign flow.
- [ ] Ladder thresholds + order caps numbers (operator decision).
- [ ] Email verification provider decision (operator decision).
- [ ] Keep RA-4 (registry attestation signer key) SEPARATE — registry
      attestation ≠ identity attestation; do not conflate the two signer
      postures.

## 8. What did NOT change (this pass)

- No runtime code; bearer testnet auth keeps running.
- No spec file edited (this doc + the gameplan WS-G pointer only).
- No keys consumed; the funding probe cited in §1 was key-free.
