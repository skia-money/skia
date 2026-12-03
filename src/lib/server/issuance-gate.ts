/**
 * src/lib/server/issuance-gate.ts — THE R-4 ISSUANCE GATE (work order step 5,
 * operator go-ahead: "step 5 — the R-4 issuance gate (the one remaining
 * reserved row becomes live)").
 *
 * Spec law: docs/mvp-spec-v0.4.7.yaml — POST /v1/invoices (operationId
 * issueInvoice) ISSUANCE GATE paragraph + the IssueInvoiceResponse
 * restrictionCheck enum [attested | no-attestation | stale], LOCKED BEFORE
 * CODE. Intake R-4 (docs/ops/invoice-thesis-intake-2026-11-29.md §1.4):
 *
 *   THE ENCODE-NOT-ENFORCE RECONCILIATION: the Capital State Registry ENCODES
 *   restrictions; it does NOT ENFORCE them (Task 53 pinned prose — unchanged).
 *   THIS gate is application-layer policy in the invoice service that CONSUMES
 *   the encoded data and refuses; the registry stays declarative.
 *
 * THE GATE CONTRACT (locked fallback, Gemini watchout 4 — every branch LOUD):
 *   - registry read fails            -> allow + restrictionCheck "no-attestation"
 *   - asset row absent               -> allow + restrictionCheck "no-attestation"
 *   - jurisdictionRestrictions ABSENT-> allow + restrictionCheck "no-attestation"
 *   - restrictions PRESENT, provenance past its cadence
 *                                    -> treat as absent + restrictionCheck "stale"
 *   - restrictions PRESENT + fresh + counterparty codes declared
 *         overlap found               -> REFUSE 422 INVOICE_JURISDICTION_RESTRICTED
 *         no overlap                  -> allow + restrictionCheck "attested"
 *   - restrictions PRESENT + fresh + NO counterparty codes declared
 *                                    -> REFUSE 422 INVOICE_JURISDICTION_RESTRICTED
 *       (the derived-detail ruling recorded with this step: the counterparties'
 *       jurisdiction codes are ISSUER-DECLARED at ISSUE time — the request's
 *       optional `counterpartyJurisdictions` field. On a RESTRICTED currency
 *       the gate cannot clear what it cannot check: an absent declaration is
 *       NOT a clear. Same disclosed posture as DEFAULT (R-5, issuer-declared)
 *       and the decision word (the ledger-trust boundary) — Phase 1 rehearsal
 *       value only; X Layer stables carry no restrictions, so the live active
 *       chain always walks the no-attestation branch. Phase 2 replaces the
 *       issuer declaration with attested counterparty identity — a SERVICE
 *       change, never a schema surgery.)
 *
 * CADENCE RULING (recorded with this step): RegistryJurisdiction carries asOf
 * but no cadence of its own. The gate clocks it on the GOVERNANCE cadence
 * (GOVERNANCE_TTL_SECONDS, 30d — the registry's RA-5 SLO table: legal-class
 * data re-attests on the governance clock, not the volatile one). Consistent
 * with R-CG4: an attestation nobody re-verifies degrades to absent, it does
 * not silently rot.
 *
 * THE GATE IS PURE: the registry read is INJECTED (default: the in-process
 * buildRegistryResponse snapshot — the registry has no I/O transport today;
 * when it grows one, the injected reader is the seam). No wall clock enters
 * the decision except through nowSeconds. Deterministic, property-tested by
 * scripts/issuance-gate-property-test.ts (gate `invoice:issuance-gate`).
 */
import {
  buildRegistryResponse,
  GOVERNANCE_TTL_SECONDS,
  type RegistryQuery,
  type RegistryResponse,
} from "@/lib/server/capital-registry";
import { LedgerError } from "@/lib/server/invoice-ledger";
import type { ChainId } from "@/lib/wallet-types";

/** The jurisdictionRestrictions staleness clock (the cadence ruling above). */
export const R4_JURISDICTION_VERIFY_CADENCE_SECONDS = GOVERNANCE_TTL_SECONDS;

/** The restrictionCheck outcomes the spec pins on IssueInvoiceResponse. */
export type RestrictionCheck = "attested" | "no-attestation" | "stale";

export interface GateAllow {
  outcome: "allow";
  restrictionCheck: RestrictionCheck;
  /** The LOUD note — degradation is never silent (the flag rides the response). */
  note: string;
}

export interface GateRefusal {
  outcome: "refuse";
  /** "overlap" = declared codes meet the encoded restrictions; "no-declaration" = a restricted currency arrived with no counterparty declaration to check. */
  reason: "overlap" | "no-declaration";
  /** The overlapping ISO-3166 codes (empty for no-declaration refusals). */
  overlappingCodes: string[];
  /** The encoded row the gate consumed (audit trail in the refusal message). */
  symbol: string;
  chainId: ChainId;
  restrictedCodes: string[];
  restrictionSource: string;
  restrictionAsOf: string;
  note: string;
}

export type GateOutcome = GateAllow | GateRefusal;

export type RegistryReader = (query: RegistryQuery) => RegistryResponse;

/** ISO-3166-1 alpha-2: exactly two ASCII letters (the registry's encoded form). */
const ALPHA2_RE = /^[A-Z]{2}$/;

export interface IssuanceGateInput {
  /** The registry chain label of the ACTIVE settlement chain (Phase 1: ONE chain — the ACTIVE-CHAIN rule guarantees settleChainId == this chain's numeric id before the gate runs). */
  chainId: ChainId;
  /** The claim's currency symbol (case-insensitive lookup, Q-1 semantics). */
  symbol: string;
  /** The counterparties' jurisdiction codes (issuer + debtor), ISSUER-DECLARED at ISSUE. Absent/empty = no declaration. */
  counterpartyJurisdictions?: string[] | null;
  nowSeconds: number;
  /** Injected registry read — defaults to the in-process snapshot. */
  registry?: RegistryReader;
}

/**
 * THE PURE GATE. Returns the verdict; it NEVER throws for policy outcomes —
 * refusals are DATA the surfaces map onto 422 INVOICE_JURISDICTION_RESTRICTED
 * (use enforceIssuanceGate for the throwing form). Request-shape failures
 * (malformed declarations) throw LedgerError INVALID_PARAM 400 — a validation
 * failure, not a verdict.
 */
export function evaluateIssuanceGate(input: IssuanceGateInput): GateOutcome {
  const symbol = input.symbol.trim().toUpperCase();

  // ---- 1) registry read (the consumption seam) --------------------------
  let response: RegistryResponse;
  try {
    response = (input.registry ?? ((q: RegistryQuery) => buildRegistryResponse(q)))({
      chainId: input.chainId,
      symbol,
      includeDeprecated: false, // deprecation retires the row; the gate reads LIVE rows only
      nowSeconds: input.nowSeconds,
    });
  } catch (err) {
    return {
      outcome: "allow",
      restrictionCheck: "no-attestation",
      note: `registry read failed (${err instanceof Error ? err.message : "unknown"}) — issuance allowed under the locked no-attestation fallback (allow + LOUD flag; never a silent misfire)`,
    };
  }

  // ---- 2) asset row (case-insensitive symbol, Q-1 semantics) ------------
  const row = response.assets.find((a) => a.chainId === input.chainId && a.symbol.toUpperCase() === symbol);
  if (!row) {
    return {
      outcome: "allow",
      restrictionCheck: "no-attestation",
      note: `no registry asset row for ${symbol} on chain ${input.chainId} — nothing encoded to consume; allowed under the locked no-attestation fallback (allow + LOUD flag)`,
    };
  }

  // ---- 3) encoded restrictions (honest emptiness — absent/empty = absent)
  const restrictions = row.jurisdictionRestrictions;
  if (!restrictions || !(restrictions.codes.length > 0)) {
    return {
      outcome: "allow",
      restrictionCheck: "no-attestation",
      note: `registry row ${symbol}/${input.chainId} carries no jurisdictionRestrictions (nothing encoded to consume) — allowed under the locked no-attestation fallback (allow + LOUD flag)`,
    };
  }

  // ---- 4) the cadence clock (provenance is a property of a moment) ------
  const asOfSeconds = Number(restrictions.asOf);
  const age = input.nowSeconds - asOfSeconds;
  if (Number.isFinite(asOfSeconds) && age > R4_JURISDICTION_VERIFY_CADENCE_SECONDS) {
    return {
      outcome: "allow",
      restrictionCheck: "stale",
      note: `jurisdictionRestrictions on ${symbol}/${input.chainId} are ${age}s old — past the ${R4_JURISDICTION_VERIFY_CADENCE_SECONDS}s governance cadence; treated as absent per the locked fallback (allow + restrictionCheck "stale"; re-attest the row to restore real checking)`,
    };
  }

  // ---- 5) the counterparty declaration (issuer-declared, R-5 posture) ---
  const declared = normalizeJurisdictionCodes(input.counterpartyJurisdictions);
  if (declared.length === 0) {
    return {
      outcome: "refuse",
      reason: "no-declaration",
      overlappingCodes: [],
      symbol,
      chainId: input.chainId,
      restrictedCodes: [...restrictions.codes],
      restrictionSource: restrictions.source,
      restrictionAsOf: restrictions.asOf,
      note: `${symbol}/${input.chainId} carries encoded jurisdictionRestrictions [${restrictions.codes.join(", ")}] (source: ${restrictions.source}) — the ISSUE request declared no counterpartyJurisdictions, and an absent declaration is NOT a clear: declare the counterparties' ISO-3166 codes (the issuer-declared posture) or settle in an unrestricted currency`,
    };
  }

  // ---- 6) the overlap check (case-insensitive both directions) ----------
  const restricted = new Set(restrictions.codes.map((c) => c.trim().toUpperCase()));
  const overlapping = declared.filter((c) => restricted.has(c));
  if (overlapping.length > 0) {
    return {
      outcome: "refuse",
      reason: "overlap",
      overlappingCodes: overlapping,
      symbol,
      chainId: input.chainId,
      restrictedCodes: [...restrictions.codes],
      restrictionSource: restrictions.source,
      restrictionAsOf: restrictions.asOf,
      note: `counterparty jurisdiction overlap on ${symbol}/${input.chainId}: declared [${overlapping.join(", ")}] meet the encoded jurisdictionRestrictions [${restrictions.codes.join(", ")}] (source: ${restrictions.source}) — refused at the application layer; the registry stays declarative (ENCODES, does NOT ENFORCE)`,
    };
  }

  return {
    outcome: "allow",
    restrictionCheck: "attested",
    note: `attested: the encoded jurisdictionRestrictions on ${symbol}/${input.chainId} [${restrictions.codes.join(", ")}] were read and checked against the declared counterparty codes [${declared.join(", ")}] — no overlap (the registry stays declarative; this verdict is application-layer policy)`,
  };
}

/**
 * Normalize + validate an issuer-declared code list: trim, uppercase, drop
 * empties, dedupe, preserve order. A NON-empty entry that is not ISO-3166
 * alpha-2 is a REQUEST-SHAPE failure (the issuer cannot declare "usa" and
 * silently bypass the check) — throws LedgerError INVALID_PARAM 400.
 */
export function normalizeJurisdictionCodes(raw?: string[] | null): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      throw new LedgerError("INVALID_PARAM", 400, `counterpartyJurisdictions entries must be strings (got ${typeof entry})`);
    }
    const code = entry.trim().toUpperCase();
    if (code.length === 0) continue; // honest emptiness: blank entries carry nothing
    if (!ALPHA2_RE.test(code)) {
      throw new LedgerError(
        "INVALID_PARAM",
        400,
        `counterpartyJurisdictions must be ISO-3166 alpha-2 codes ("US", "CA", …); got "${entry}"`,
      );
    }
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

/**
 * THE THROWING FORM the surfaces call: allow -> the verdict; refuse -> 422
 * INVOICE_JURISDICTION_RESTRICTED (the reserved row this step made LIVE — the
 * error registry's last reserved row, promoted by work-order step 5). The
 * LedgerError type is the invoice-ledger one so every route's existing
 * `err instanceof LedgerError` mapping answers 422 without a new catch.
 */
export function enforceIssuanceGate(input: IssuanceGateInput): { restrictionCheck: RestrictionCheck; gateNote: string } {
  const verdict = evaluateIssuanceGate(input);
  if (verdict.outcome === "refuse") {
    throw new LedgerError("INVOICE_JURISDICTION_RESTRICTED", 422, verdict.note);
  }
  return { restrictionCheck: verdict.restrictionCheck, gateNote: verdict.note };
}
