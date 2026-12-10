/**
 * scripts/check-spec-prose.ts — mechanized truth assertions for the
 * HAND-MAINTAINED prose blocks of the ACTIVE spec.
 *
 * Why this exists (round-10, external review qwen4max): the drift that killed
 * INSUFFICIENT_PAYMASTER_DEPOSIT was mechanized away for error codes and
 * x-testnet (generated blocks + spec:check-drift), but path descriptions and
 * schema notes stayed hand-maintained — and that is exactly where v0.4.4
 * contradicted itself: the generated error table said SkiaAccount v4 (caps
 * mandatory at issuance), the prose said shape-only / v2-queued. The
 * session-key prose is the CENTRAL PRODUCT CLAIM. This check pins the
 * regenerated truth so the same drift class cannot reappear silently:
 *
 *   - session-key prose MUST describe the v4 capability (makers + tokenCaps +
 *     native cap, _enforceOrderConstraints in validateUserOp) WITH the honest
 *     v3-generation caveat, and MUST NOT carry the stale "queued" claim;
 *   - the wire fields the server actually accepts/returns (dailyTokenLimit,
 *     policy.makers, policy.tokenCaps, QuoteResponse.settlementMode) MUST be
 *     in the schema;
 *   - chain facts that are probe-verified (monad/hyperevm in the enum,
 *     robinhood mainnet existing) MUST be present, and the retired false fact
 *     ("no mainnet exists") MUST be absent;
 *   - registry tag says LIVE; RouteClass phase matches the machine-readable
 *     x-phase-gating map; pendingLanes matches the receipted verification
 *     state; SV-5 stays closed.
 *   - v0.4.7 (round-12 invoice pass): the invoice locks are mechanized — the
 *     exact sentences that must never drift: D-INV-1 domain ("Skia
 *     InvoiceClaim" + settleChainId binding), two clocks (timestamp never
 *     block number), fold precedence (principal-only payments/credit notes,
 *     non-compounding read-time late fee, fees never consume payments), the
 *     attempt/idempotency contract (same key -> same attempt, fresh nonce
 *     never reused, chainId from day one), the issuance-gate fallback contract
 *     (encodes-not-enforces reconciliation, no-attestation/stale flags), the
 *     DEFAULT-is-asserted disclosure, the 9-kind event taxonomy with derived
 *     RESOLVE, the 12 reserved invoice error rows, and the x-invoice-deferred
 *     block (nothing leaks forward). v0.4.7 same-day AMENDMENT (operator-
 *     relayed Kimi + Gemini notes): the ACTIVE-CHAIN rule (one active
 *     settlement chain, INVOICE_CHAIN_NOT_ACTIVE refusal, attempt chain
 *     inheritance), the idempotency SCOPE + TERMINAL-RETRY rule (per-invoice
 *     key scope, a key never resurrects, permanent rows), and the day-one
 *     MULTI-CURRENCY metric column (paymentCurrency) are mechanized too.
 *   - v0.4.7 AMENDMENT 2 (work-order step 5, the R-4 gate SHIPS): the gate's
 *     teeth are mechanized — the counterparty declaration (issuer-declared
 *     counterpartyJurisdictions, ISO-3166 alpha-2), the no-declaration refusal
 *     shape (an absent declaration is NOT a clear), the governance-cadence
 *     staleness ruling, and the reserved-row posture flip (the invoice group
 *     is now FULLY LIVE — the registry carries zero reserved rows).
 *
 *   bun run spec:check-prose
 *
 * Exit 0 = all assertions pass; exit 1 = any assertion fails (CI-gateable).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

const ROOT = path.resolve(import.meta.dir, "..");
const SPEC = path.join(ROOT, "docs", "mvp-spec-v0.4.8.yaml");

const raw = readFileSync(SPEC, "utf8");
interface SchemaNode {
  required?: string[];
  description?: string;
  properties?: Record<string, SchemaNode>;
  enum?: string[];
}
interface SpecDoc {
  info: { version: string; description: string };
  tags?: { name: string; description: string }[];
  paths?: Record<string, Record<string, unknown>>;
  components?: { schemas?: Record<string, SchemaNode> };
}
const doc = parse(raw) as unknown as SpecDoc;

const failures: string[] = [];
let passed = 0;

function assert(cond: boolean, label: string): void {
  if (cond) {
    passed++;
  } else {
    failures.push(label);
  }
}

function assertIncludes(hay: string | undefined, needle: string, label: string): void {
  assert(hay !== undefined && hay.includes(needle), label);
}

function assertExcludes(hay: string | undefined, needle: string, label: string): void {
  assert(hay !== undefined && !hay.includes(needle), label);
}

/* ---- version pin ------------------------------------------------------ */
assert(doc.info?.version === "0.4.8", "info.version is 0.4.8");

/* ---- session keys: the central product claim -------------------------- */
const sessionPath = doc.paths?.["/api/wallets/smart/{address}/session-keys"]?.post as
  | {
      description?: string;
      requestBody?: { content: { "application/json": { schema: { properties?: Record<string, SchemaNode> } } } };
    }
  | undefined;
const sessionDesc = sessionPath?.description ?? "";
assertIncludes(sessionDesc, "setSessionMakers", "session-key prose names setSessionMakers (v4 capability)");
assertIncludes(sessionDesc, "setSessionTokenCaps", "session-key prose names setSessionTokenCaps (v4 capability)");
assertIncludes(sessionDesc, "_enforceOrderConstraints", "session-key prose names _enforceOrderConstraints (the on-chain enforcement point)");
assertIncludes(sessionDesc, "GENERATION", "session-key prose carries the generation caveat");
assertIncludes(sessionDesc, "v3-generation", "session-key prose states the deployed fleet is v3-generation (shape-only)");
assertIncludes(sessionDesc, "REQUIRED", "session-key prose marks the v4 repin wave REQUIRED");
assertExcludes(sessionDesc, "Session-key v2 option (queued)", "stale 'session-key v2 queued' claim is gone from the path prose");
assertExcludes(sessionDesc, "NOT contract-enforceable: _sessionCallAllowed cannot", "stale unqualified 'NOT contract-enforceable' claim is re-scoped to v3");

const reqProps = sessionPath?.requestBody?.content?.["application/json"]?.schema?.properties ?? {};
assert("dailyTokenLimit" in reqProps, "session-key REQUEST schema documents dailyTokenLimit (the field the server actually accepts)");
assertIncludes(
  String((reqProps.dailyTokenLimit as { description?: string } | undefined)?.description ?? ""),
  "SESSION_TOKEN_CAPS_REQUIRED",
  "dailyTokenLimit description explains the caps error is unreachable via REST"
);
assertIncludes(
  String((reqProps.dailyLimitEth as { description?: string } | undefined)?.description ?? ""),
  "dailyTokenLimit",
  "dailyLimitEth description defers token-notional truth to dailyTokenLimit"
);

const issued = doc.components?.schemas?.SessionKeyIssued;
assert(Array.isArray(issued?.required) && (issued?.required ?? []).includes("dailyTokenLimit"), "SessionKeyIssued required includes dailyTokenLimit (server emits it)");
assert("makers" in (issued?.properties?.policy?.properties ?? {}), "SessionKeyIssued.policy documents makers (server emits [canonical relayer])");
assert("tokenCaps" in (issued?.properties?.policy?.properties ?? {}), "SessionKeyIssued.policy documents tokenCaps (server emits per-token caps)");
assertIncludes(
  issued?.properties?.policy?.properties?.makers?.description ?? "",
  "canonical relayer",
  "policy.makers description names the default-relayer posture"
);
assertExcludes(
  issued?.properties?.policy?.properties?.note?.description ?? "",
  "the allowlist is SHAPE-ONLY (target + selector",
  "policy.note no longer leads with the v1-era shape-only claim"
);

/* ---- QuoteResponse.settlementMode (the promised quote-time signal) ---- */
assert("settlementMode" in (doc.components?.schemas?.QuoteResponse?.properties ?? {}), "QuoteResponse carries settlementMode (the prose promised it; server now emits it)");

/* ---- chain facts (probe-verified, never asserted on faith) ------------- */
const chainId = doc.components?.schemas?.SkiaChainId;
assert((chainId?.enum ?? []).includes("monad"), "SkiaChainId enum includes monad");
assert((chainId?.enum ?? []).includes("hyperevm"), "SkiaChainId enum includes hyperevm");
assertIncludes(chainId?.description, "143", "SkiaChainId description carries monad mainnet id 143");
assertIncludes(chainId?.description, "10143", "SkiaChainId description carries monad testnet id 10143");

const supportedChainDesc = doc.components?.schemas?.SupportedChain?.properties?.chainIdNumeric?.description ?? "";
assertExcludes(supportedChainDesc, "no mainnet exists", "RETIRED false fact: 'no mainnet exists' must not appear for robinhood");
assertIncludes(supportedChainDesc, "4663", "robinhood mainnet id 4663 recorded (probe-verified)");

/* ---- posture tags + phase consistency --------------------------------- */
const registryTag = (doc.tags ?? []).find((t) => t.name === "Registry");
assertIncludes(registryTag?.description, "LIVE since v0.4.4", "Registry tag says LIVE (not a forward contract)");
assertExcludes(registryTag?.description, "Phase-2 forward contract", "Registry tag no longer reads 'Phase-2 forward contract'");

const routeClassDesc = doc.components?.schemas?.RouteClass?.description ?? "";
assertIncludes(routeClassDesc, "Phase 4 adds COLLATERALIZE", "RouteClass phase matches the machine-readable x-phase-gating map (Phase 4)");
assertExcludes(raw, "Phase 3 adds COLLATERALIZE", "no 'Phase 3 adds COLLATERALIZE' contradiction remains anywhere in the spec");

/* ---- verification ledger ---------------------------------------------- */
// pendingLanes is nested (x-testnet block) — find it structurally, not by raw
// slice (comments mentioning graduated lanes must not trip the assertion).
function findKey(node: unknown, key: string): unknown {
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findKey(item, key);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (node && typeof node === "object") {
    const rec = node as Record<string, unknown>;
    if (key in rec) return rec[key];
    for (const value of Object.values(rec)) {
      const hit = findKey(value, key);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}
const pendingLanes = findKey(doc, "pendingLanes");
assert(Array.isArray(pendingLanes), "pendingLanes parses as a list");
assertExcludes(JSON.stringify(pendingLanes ?? []), "robinhood-testnet", "pendingLanes no longer lists robinhood (settle-verified with receipts)");
assertIncludes(JSON.stringify(pendingLanes ?? []), "ink-sepolia", "pendingLanes still lists ink (readiness-verified, funding pending)");
assertExcludes(raw, "x-verification: pending", "SV-5 pending language is gone (closed on the round-3 two-wallet receipt)");
assertIncludes(raw, "two-wallet receipt", "SV-5 closure cites the two-wallet receipt");
assertIncludes(raw, "DIRECT-RPC handleOps", "sponsored-lane scope stays honest (ERC-7562 / public-bundler lane queued)");

/* ---- formula generation note ------------------------------------------ */
assertIncludes(raw, "GENERATION", "accountAddressFormula carries the v3/v4 generation note");
assertIncludes(raw, "initialDefaultMaker", "v4 account ctor signature documented (entryPoint, owner, initialDefaultMaker)");

/* ---- capability graph (v0.2.0 extension — the 2026-11-23 dossier) ------ */
const exposure = doc.components?.schemas?.Exposure;
assert((exposure?.enum ?? []).includes("OTHER"), "Exposure enum carries OTHER (stock tokens are not USD/EUR/BTC/ETH exposure)");
assertIncludes(exposure?.description, "referenceAsset", "Exposure description pins the OTHER/referenceAsset rule");

const regAsset = doc.components?.schemas?.RegistryAsset?.properties ?? {};
assert("legalClass" in regAsset, "RegistryAsset carries legalClass (the precision axis)");
assert("legalClassSource" in regAsset, "RegistryAsset carries legalClassSource (verified = citation-backed)");
assert("jurisdictionRestrictions" in regAsset, "RegistryAsset carries jurisdictionRestrictions (Reg S encoded as data)");
assert("oracleProvenance" in regAsset, "RegistryAsset carries oracleProvenance (the Tydro rule — provenance is a moment)");
assert("opinion" in regAsset, "RegistryAsset carries opinion (the namespaced advisory object)");
assert("verificationRefs" in regAsset, "RegistryAsset carries verificationRefs (the audit trail is first-class)");
assertIncludes(
  regAsset.oracleProvenance?.description ?? "",
  "verifyCadenceSeconds",
  "oracleProvenance description names its own cadence clock"
);
assertIncludes(
  regAsset.jurisdictionRestrictions?.description ?? "",
  "does NOT ENFORCE",
  "jurisdictionRestrictions carries the encodes-not-enforces posture statement"
);
assertIncludes(
  regAsset.opinion?.description ?? "",
  "NEVER an input to quote construction",
  "opinion description pins the facts-not-advice boundary"
);

const regRoute = doc.components?.schemas?.RegistryRoute?.properties ?? {};
assert("venue" in regRoute, "RegistryRoute carries venue (trust-chain identity)");
assert("venueRelationship" in regRoute, "RegistryRoute carries venueRelationship (whitelabel != native trust)");
assert("capabilityState" in regRoute, "RegistryRoute carries capabilityState (labels, not risky-booleans)");
assert("activationTier" in regRoute, "RegistryRoute carries activationTier (the F0-F4 ladder)");
assertIncludes(regRoute.activationTier?.description ?? "", "FLAGS GATE ACTIVATION, NOT EXISTENCE", "activationTier description pins the declare-now/execute-later rule");
assertIncludes(regRoute.executableNow?.description ?? "", "AND the activation tier", "executableNow description covers the tier gate");

const infoDesc = doc.info?.description ?? "";
assertIncludes(infoDesc, "schema v0.2.0", "info.description states registry schema v0.2.0");
assertExcludes(infoDesc, "schema v0.1.0, RFC", "stale v0.1.0 registry claim gone from info.description");

/* ---- invoice surface (v0.4.7 round-12 — THE LOCKS, mechanized) --------- */
const invoiceTag = (doc.tags ?? []).find((t) => t.name === "Invoice");
assert(invoiceTag !== undefined, "Invoice tag exists");
assertIncludes(invoiceTag?.description, "FORWARD CONTRACT", "Invoice tag records the round-12 forward-contract posture (history)");
assertIncludes(invoiceTag?.description, "SERVED by round-13", "Invoice tag states the SERVED ruling (round-13 (A) — the forward contract was honored)");
assertIncludes(invoiceTag?.description, "swap-sponsored stays 501 PHASE_GATED", "Invoice tag scopes the surviving 501 to swap-sponsored ONLY (round-13 (A))");
assertIncludes(invoiceTag?.description, "X Layer mainnet release", "Invoice tag names the ship vehicle (X Layer mainnet release)");
assertIncludes(invoiceTag?.description, "the only new trust assumption", "Invoice tag discloses the ledger as the only new Phase-1 trust assumption");
assertExcludes(raw.slice(0, raw.indexOf("paths:")), "not yet served", "the stale 'not yet served' section header is gone (round-13 (A))");

const INV_PATHS = [
  ["/v1/invoices", "post"],
  ["/v1/invoices/{invoiceId}/ack", "post"],
  ["/v1/invoices/{invoiceId}/dispute", "post"],
  ["/v1/invoices/{invoiceId}/credit-notes", "post"],
  ["/v1/invoices/{invoiceId}/payments", "post"],
  ["/v1/invoices/{invoiceId}/payments/{attemptId}/order", "post"],
  ["/v1/invoices/{invoiceId}/receivable", "get"],
  ["/v1/receivables", "get"],
] as const;
assert(INV_PATHS.length === 8, "the /v1 invoice surface is EIGHT paths (round-13 (B): the bind endpoint joined the contract)");
for (const [p, m] of INV_PATHS) {
  assert(doc.paths?.[p]?.[m] !== undefined, `invoice path ${m.toUpperCase()} ${p} exists (the 8-endpoint surface)`);
}

const bindDesc = String((doc.paths?.["/v1/invoices/{invoiceId}/payments/{attemptId}/order"]?.post as { description?: string } | undefined)?.description ?? "");
assertIncludes(bindDesc, "ORDER_SIGNED WIRE PATH", "bind path pins ORDER_SIGNED's wire path (round-13 (B), B-2 — the declared surface drives the state machine)");
assertIncludes(bindDesc, "STALE-TEMPLATE guard", "bind path pins the stale-template guard (outstanding only shrinks)");
assertIncludes(bindDesc, "template law answers 400", "bind path pins the two-tier convention's template-law tier (round-13 (C), B-3)");
assertIncludes(bindDesc, "no third status tier", "bind path pins the 410 -> 409 realignment (round-13 (C): no third tier)");
assertIncludes(bindDesc, "one law, two mounts", "bind path declares the app-lane twin (same handler)");

const issueDesc = String((doc.paths?.["/v1/invoices"]?.post as { description?: string } | undefined)?.description ?? "");
assertIncludes(issueDesc, "D-INV-1", "issue path pins the D-INV-1 domain ruling");
assertIncludes(issueDesc, "does NOT ENFORCE", "issue path carries the encodes-not-enforces reconciliation (R-4 — the registry stays declarative)");
assertIncludes(issueDesc, "no-attestation", "issue path pins the absent-metadata fallback (allow + flag, Gemini watchout 4)");
assertIncludes(issueDesc, "idempotent by claimHash", "issue path pins same-claim replay idempotency");
assertIncludes(issueDesc, "INVOICE_CHAIN_NOT_ACTIVE", "issue path pins the ACTIVE-CHAIN refusal (Gemini sharp check 1, v0.4.7 amendment)");
assertIncludes(issueDesc, "exactly ONE active settlement chain", "issue path pins the single-active-chain operating posture (no per-request cross-chain routing in Phase 1)");
assertIncludes(issueDesc, "counterpartyJurisdictions", "issue path pins the issuer-declared counterparty declaration (R-4 step 5, Amendment 2 D)");
assertIncludes(issueDesc, "an ABSENT declaration is itself a refusal", "issue path pins the no-declaration refusal shape (the gate cannot clear what it cannot check)");
assertIncludes(issueDesc, "ISO-3166 alpha-2", "issue path pins the declaration shape (ISO-3166 alpha-2, malformed = 400 INVALID_PARAM)");
assertIncludes(issueDesc, "GOVERNANCE_TTL_SECONDS", "issue path pins the cadence ruling (Amendment 2 E — the governance clock on jurisdiction provenance)"
);
assertIncludes(issueDesc, "SERVED (round-13", "issue path states the SERVED posture (round-13 (A) — no stale design-intent preface)");
assertExcludes(issueDesc, "501 PHASE_GATED until served", "the stale issue-path 501 preface is gone (round-13 (A))");
assertIncludes(issueDesc, "keccak256(0x19 ‖ 0x01 ‖ domainSeparator ‖ structHash)", "issue path pins the claimHash formula (round-13 (F), G-1 — the EIP-712 digest itself)");

const issue422 = String(((doc.paths?.["/v1/invoices"]?.post as { responses?: Record<string, { description?: string }> } | undefined)?.responses?.["422"]?.description) ?? "");
assertIncludes(issue422, "no counterparty declaration", "issue 422 response covers BOTH refusal shapes (overlap + no-declaration)");

const issueReq = doc.components?.schemas?.IssueInvoiceRequest;
assert("counterpartyJurisdictions" in (issueReq?.properties ?? {}), "IssueInvoiceRequest carries counterpartyJurisdictions (the R-4 declaration field, Amendment 2 D)");
assertIncludes(issueReq?.properties?.counterpartyJurisdictions?.description ?? "", "ISSUER-DECLARED", "counterpartyJurisdictions pins the issuer-declared posture (same disclosed class as DEFAULT R-5)");
assertIncludes(issueReq?.properties?.counterpartyJurisdictions?.description ?? "", "SERVICE change, never a schema surgery", "counterpartyJurisdictions pins the Phase-2 attested-identity upgrade path");

const ackDesc = String((doc.paths?.["/v1/invoices/{invoiceId}/ack"]?.post as { description?: string } | undefined)?.description ?? "");
assertIncludes(ackDesc, "NO second EIP-712 type", "ack path pins vote #1 (countersign same digest, no second type)");
assertIncludes(ackDesc, "LEDGER-TRUST BOUNDARY", "ack path discloses the decision-word ledger-trust boundary");

const disputeDesc = String((doc.paths?.["/v1/invoices/{invoiceId}/dispute"]?.post as { description?: string } | undefined)?.description ?? "");
assertIncludes(disputeDesc, "SUPERSEDES", "dispute path pins supersede-never-sum");
assertIncludes(disputeDesc, "NOT a payment blocker", "dispute path pins the flag-not-blocker rule (payments settle the undisputed remainder)");

const creditDesc = String((doc.paths?.["/v1/invoices/{invoiceId}/credit-notes"]?.post as { description?: string } | undefined)?.description ?? "");
assertIncludes(creditDesc, "the ONLY second EIP-712 type", "credit-note path pins vote #2 (the only second type)");
assertIncludes(creditDesc, "LOCKED BEFORE CODE", "credit-note path pins the fold precedence lock (R-3, the Gemini condition)");
assertIncludes(creditDesc, "RESOLVE is NEVER client-posted", "credit-note path pins derived-RESOLVE (no arbitrator, no resolve endpoint)");

const payDesc = String((doc.paths?.["/v1/invoices/{invoiceId}/payments"]?.post as { description?: string } | undefined)?.description ?? "");
assertIncludes(payDesc, "BYTE-IDENTICAL", "payments path pins the existing commit/reveal lanes byte-identical (additive-only rule)");
assertIncludes(payDesc, "returns the SAME attempt", "payments path pins the R-1 idempotency rule (same key -> same attempt)");
assertIncludes(payDesc, "never reused", "payments path pins the R-2 fresh-nonce-never-reused rule");
assertIncludes(payDesc, "FROM DAY ONE", "payments path pins chainId recorded from day one (Gemini watchout 1)");
assertIncludes(payDesc, "maxHops: 1", "payments path pins swap-convert desk-quoted conversion (R-6, maxHops 1)");
assertIncludes(payDesc, "F1 battery", "payments path pins the F1 battery as the leg-construction receipt gate");
assertIncludes(payDesc, "ACTIVE-CHAIN INHERITANCE", "payments path pins the attempt-settles-on-claim-chain rule (Gemini sharp check 1, v0.4.7 amendment)");
assertIncludes(payDesc, "TERMINAL-RETRY RULE", "payments path pins the idempotency terminal-retry rule (Gemini sharp check 2, v0.4.7 amendment)");
assertIncludes(payDesc, "scoped PER INVOICE", "payments path pins the per-invoice idempotency key scope");
assertIncludes(payDesc, "never resurrects", "payments path pins the a-key-never-resurrects rule (terminal attempts replay, never re-execute)");
assertIncludes(payDesc, "MULTI-CURRENCY METRIC FROM DAY ONE", "payments path pins the day-one multi-currency settlement-usage metric (Kimi, v0.4.7 amendment)");
assertIncludes(payDesc, "AMOUNT LAW", "payments path pins the amount law (round-13 (D), B-4 — outstanding at intent creation, or the pinned partial)");
assertIncludes(payDesc, "partial payment intents EXIST", "payments path pins partial intents (PARTIALLY_PAID reachable through the declared lane, B-4)");
assertIncludes(payDesc, "THE DUST LEG IS RECEIPTED AND PINNED", "payments path pins the receipted dust leg (round-13 (D) — INVALID_AMOUNT refuted the zero-value sender leg)");
assertIncludes(payDesc, "bind endpoint POST /v1/invoices/{invoiceId}/payments/{attemptId}/order", "payments path names the bind endpoint (ORDER_SIGNED's declared wire path, B-2)");
const payParams = JSON.stringify((doc.paths?.["/v1/invoices/{invoiceId}/payments"]?.post as { parameters?: unknown[] } | undefined)?.parameters ?? []);
assertIncludes(payParams, "IdempotencyKey", "payments POST declares the Idempotency-Key header parameter (round-13 (I), G-4)");

const invClaim = doc.components?.schemas?.InvoiceClaim;
const invClaimReq = invClaim?.required ?? [];
for (const f of ["dueAt", "gracePeriodSeconds", "lateFeeBpsPerDay", "settleChainId", "feeBearer", "amount"]) {
  assert(invClaimReq.includes(f), `InvoiceClaim required includes ${f}`);
}
assertIncludes(invClaim?.description, "Skia InvoiceClaim", "InvoiceClaim pins the D-INV-1 domain name");
assertIncludes(invClaim?.description, "NEVER a block number", "InvoiceClaim pins the two-clocks rule (timestamp, never block number)");
assertIncludes(invClaim?.description, "REJECTED", "InvoiceClaim records the program-constant-domain rejection (R-7)");
assertIncludes(invClaim?.properties?.lateFeeBpsPerDay?.description ?? "", "NEVER enforced on-chain", "lateFeeBpsPerDay pins the red-flag rule (derived off-chain, never enforced on-chain)");

assertIncludes(doc.components?.schemas?.CreditNotice?.description, "ONLY second EIP-712 type", "CreditNotice pins vote #2 at the schema level");

const evtType = doc.components?.schemas?.InvoiceEventType;
for (const k of ["ISSUE", "ACK", "REJECT", "DISPUTE", "CREDIT_NOTE", "RESOLVE", "PAYMENT", "VOID", "DEFAULT"]) {
  assert((evtType?.enum ?? []).includes(k), `InvoiceEventType enum carries ${k} (the 9-kind taxonomy)`);
}
assertIncludes(evtType?.description, "NEVER client-posted", "InvoiceEventType pins derived-RESOLVE (ledger-recorded, never posted)");
assertIncludes(evtType?.description, "one-pattern rule", "InvoiceEventType pins the one-pattern rule (signature + event)");

const attemptStatus = doc.components?.schemas?.PaymentAttemptStatus;
for (const k of ["INTENT_CREATED", "ORDER_SIGNED", "SUBMITTED", "RECEIPTED", "FAILED", "EXPIRED"]) {
  assert((attemptStatus?.enum ?? []).includes(k), `PaymentAttemptStatus enum carries ${k}`);
}

const attempt = doc.components?.schemas?.PaymentAttempt;
const attemptReq = attempt?.required ?? [];
for (const f of ["attemptSeq", "idempotencyKey", "nonce", "chainId", "templateId"]) {
  assert(attemptReq.includes(f), `PaymentAttempt required includes ${f}`);
}
assertIncludes(attempt?.description, "returns the SAME attempt", "PaymentAttempt pins the idempotency contract (R-1)");
assertIncludes(attempt?.description, "NEVER reused", "PaymentAttempt pins the nonce discipline (R-2)");
assertIncludes(attempt?.description, "FROM DAY ONE", "PaymentAttempt pins chainId from day one (Gemini watchout 1)");
assertIncludes(attempt?.description, "scoped PER INVOICE", "PaymentAttempt pins the per-invoice key scope (Gemini sharp check 2, v0.4.7 amendment)");
assertIncludes(attempt?.description, "NEVER re-executes", "PaymentAttempt pins the terminal-retry rule (terminal attempts replay, never re-execute)");
assert("paymentCurrency" in (attempt?.properties ?? {}), "PaymentAttempt carries paymentCurrency (the day-one multi-currency metric column, Kimi/R-6)");
assert("intentAmount" in (attempt?.properties ?? {}), "PaymentAttempt carries intentAmount (the pinned partial target, round-13 (D) B-4)");

const intentReq = doc.components?.schemas?.PaymentIntentRequest;
assert("amount" in (intentReq?.properties ?? {}), "PaymentIntentRequest carries the optional amount (partial intents, round-13 (D) B-4)");
assertIncludes(intentReq?.properties?.amount?.description ?? "", "<= outstanding AT INTENT CREATION", "PaymentIntentRequest.amount pins the <= outstanding-at-intent-creation bound");

const invStatus = doc.components?.schemas?.InvoiceStatus;
for (const k of ["ISSUED", "ACKNOWLEDGED", "PARTIALLY_PAID", "SETTLED", "REJECTED", "VOIDED", "DEFAULTED"]) {
  assert((invStatus?.enum ?? []).includes(k), `InvoiceStatus enum carries ${k} (the fold states)`);
}
assertIncludes(invStatus?.description, "NEVER STORED", "InvoiceStatus pins derived-fold-never-stored");
assertIncludes(invStatus?.description, "ASSERTED", "InvoiceStatus pins DEFAULT as asserted (R-5)");
assertIncludes(invStatus?.description, "NOT cryptographic proof", "InvoiceStatus pins the not-proof disclosure (Gemini watchout 5)");
assertIncludes(invStatus?.description, "VOID GUARD", "InvoiceStatus pins the VOID guard (round-13 (G), G-2 — refused once paidToDate > 0)");
assertIncludes(invStatus?.description, "REFUSED once paidToDate", "InvoiceStatus pins the paidToDate > 0 refusal text");
assertIncludes(invStatus?.description, "LATE-FEE CLOCK", "InvoiceStatus pins the DEFAULT fee freeze (round-13 (H), G-3)");
assertIncludes(invStatus?.description, "FREEZES at the DEFAULT event's recordedAt", "InvoiceStatus pins the freeze point (ledger-recorded provenance)");

const receivable = doc.components?.schemas?.Receivable;
assertIncludes(receivable?.description, "reduce PRINCIPAL ONLY", "Receivable pins the R-3 fold precedence (principal-only payments and credit notes)");
assertIncludes(receivable?.description, "FEES NEVER CONSUME PAYMENTS", "Receivable pins fees-never-consume-payments (Phase 1)");
assertIncludes(receivable?.description, "NON-COMPOUNDING", "Receivable pins the non-compounding read-time late fee");
assertIncludes(receivable?.description, "LOCKED BEFORE CODE", "Receivable pins that the fold precedence was locked before code");
assertIncludes(receivable?.description, "SUPERSEDES", "Receivable pins the dispute supersede rule");
assertIncludes(receivable?.description, "LATE-FEE CLOCK AT DEFAULT", "Receivable pins the DEFAULT freeze on the read-time accrual (round-13 (H), G-3)");
assertIncludes(receivable?.description, "min(now, T_default)", "Receivable pins the freeze formula (whole days only up to min(now, T_default))");

const orderTpl = doc.components?.schemas?.OrderTemplate;
assertIncludes(orderTpl?.description, "F1 battery", "OrderTemplate pins the F1-battery receipt gate for the leg construction");
assertIncludes(orderTpl?.description, "INVALID_AMOUNT", "OrderTemplate pins the receipted dust leg (sender.amount > 0 on-chain — round-13 (D) B-4)");
assertIncludes(orderTpl?.properties?.signerAmount?.description ?? "", "TARGET + 1 atomic-unit dust leg", "OrderTemplate.signerAmount pins the target law (the 'exactly face' sentence is superseded)");
assertIncludes(orderTpl?.properties?.senderAmount?.description ?? "", "DUST LEG", "OrderTemplate.senderAmount pins the round-trip dust leg");
assertIncludes(doc.components?.schemas?.IssueInvoiceResponse?.properties?.claimHash?.description ?? "", "0x19 ‖ 0x01", "IssueInvoiceResponse.claimHash pins the digest formula (round-13 (F) G-1)");
assertIncludes(doc.components?.schemas?.CreditNotice?.properties?.claimHash?.description ?? "", "0x19 ‖ 0x01", "CreditNotice.claimHash pins the digest formula (round-13 (F) G-1)");
assert((orderTpl?.required ?? []).includes("nonce"), "OrderTemplate required includes nonce (fresh per attempt)");
assert((orderTpl?.required ?? []).includes("expiry"), "OrderTemplate required includes expiry (the 10-minute clock)");

/* ---- x-phase-gating + defer list + reserved error rows ----------------- */
const phaseJson = JSON.stringify(doc.info?.["x-phase-gating"] ?? {});
assertIncludes(phaseJson, "invoice-1", "x-phase-gating carries the invoice-1 row");
assertIncludes(phaseJson, "SERVED (round-13", "the invoice-1 phase row states the SERVED posture (round-13 (A))");

const chainIdParam = doc.components?.parameters?.ChainIdParam;
assertIncludes(chainIdParam?.description ?? "", "Thirteen keys are wire-accepted", "ChainIdParam states THIRTEEN keys (round-13 (E) B-6, updated round-14 — the count tracks SkiaChainId)");
assertIncludes(chainIdParam?.description ?? "", "nine live", "ChainIdParam states NINE live (round-14: matches SkiaChainId; the x-testnet unichain row rides the next spec:sync-testnet run)");
assertIncludes(chainIdParam?.description ?? "", "four dormant", "ChainIdParam states FOUR dormant (taiko/bsc/polygon/hyperevm)");
assertIncludes(raw, "D-INV-1 INVOICE-CLAIM", "CV-1's re-bind list names the D-INV-1 invoice-claim domain (round-13 (F) G-1 — pre-rekey claimHashes break, disclosed)");

const listDesc = String((doc.paths?.["/v1/receivables"]?.get as { description?: string } | undefined)?.description ?? "");
assertIncludes(listDesc, "CURSOR CAVEAT", "receivables list discloses the lexicographic-cursor caveat (round-13 (I) G-5 — not insertion-monotonic)");

const deferred = doc.info?.["x-invoice-deferred"]?.deferred;
assert(Array.isArray(deferred) && (deferred ?? []).length >= 10, "x-invoice-deferred carries the full defer list (>= 10 rows)");
const deferredJson = JSON.stringify(deferred ?? []);
assertIncludes(deferredJson, "PUBLIC bundler (ERC-7562)", "defer list pins the sponsored-path public-bundler gate for SECURED");
assertIncludes(deferredJson, "NEVER in the current contract set", "defer list pins on-chain late-fee enforcement as NEVER");
assertIncludes(deferredJson, "bilateral CreditNote", "defer list pins the no-arbitrator rule (bilateral only)");

const invErrGroup = (doc.info?.["x-error-codes"] as Record<string, Array<{ code: string; entryStatus: string; when?: string }>> | undefined)?.invoice;
assert(Array.isArray(invErrGroup) && invErrGroup.length === 15, "x-error-codes carries the 15-row invoice group (12 forward-contract codes + the lane emissions the step-3/4 service made real: STATE_INVALID@400 template-law tier, LEDGER_INTERNAL, SIGNING_REQUIRES_CUSTODIAL_WALLET)");
assertIncludes(JSON.stringify(invErrGroup ?? []), "INVOICE_JURISDICTION_RESTRICTED", "invoice error group carries the R-4 gate refusal");
assertIncludes(JSON.stringify(invErrGroup ?? []), "INVOICE_IDEMPOTENCY_CONFLICT", "invoice error group carries the idempotency conflict");
assertIncludes(JSON.stringify(invErrGroup ?? []), "INVOICE_CHAIN_NOT_ACTIVE", "invoice error group carries the ACTIVE-CHAIN refusal (Gemini sharp check 1, v0.4.7 amendment)");
assert(
  (invErrGroup ?? []).every((e) => e.entryStatus === "live"),
  "invoice rows are ALL LIVE since work-order step 5 (the R-4 gate shipped — the registry's LAST reserved row INVOICE_JURISDICTION_RESTRICTED is promoted; ZERO reserved rows remain); every row has a prose parent (round-13 (B): the three lane emissions are named — B-5 closed)",
);
const jurisdictionRow = (invErrGroup ?? []).find((e) => e.code === "INVOICE_JURISDICTION_RESTRICTED");
assertIncludes(jurisdictionRow?.when ?? "", "an absent declaration is NOT a clear", "the R-4 refusal row names both refusal shapes (overlap + the no-declaration rule)");

assertIncludes(infoDesc, "UNCHANGED swap() rail", "info.description pins the invoice-resolves-into-Orders thesis");
assertIncludes(infoDesc, "ERC-7562", "info.description pins the Phase-2 sponsored-path gate (public bundler, ERC-7562)");
assertIncludes(raw, "TWO NAMESPACE RULING", "servers note records the /v1 contract + /api app-lane namespace ruling (round-13 (B) — the mount points are picked, B-2)");
assertIncludes(raw, "invoice forward contract) An acknowledged invoice's receivable view is a PURE FOLD", "x-mvp-validation-checklist carries the invoice fold item");

/* ---- report ------------------------------------------------------------ */
if (failures.length > 0) {
  console.error(`\n✗ spec:check-prose — ${failures.length} FAILED, ${passed} passed:\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`✓ spec:check-prose — ${passed}/${passed} prose-truth assertions PASS over docs/mvp-spec-v0.4.8.yaml`);
