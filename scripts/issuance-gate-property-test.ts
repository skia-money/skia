/**
 * scripts/issuance-gate-property-test.ts — THE ISSUANCE-GATE PROPERTY GATE
 * (work order step 5): proves the R-4 issuance gate
 * (src/lib/server/issuance-gate.ts) satisfies the locked spec semantics —
 * docs/mvp-spec-v0.4.7.yaml (POST /v1/invoices ISSUANCE GATE paragraph,
 * IssueInvoiceResponse restrictionCheck, Round-12 Amendment 2 D/E).
 *
 * Self-contained bun harness, FULLY DETERMINISTIC (no randomness, no clock —
 * nowSeconds is always an argument; the registry read is INJECTED). Runs
 * against NOTHING: the gate is pure — no DB rows, no network, no chain. The
 * DATABASE_URL pinned by the package.json gate command only satisfies the
 * module import (the ledger module's Prisma client is never queried).
 *
 * Properties proved (every branch of the locked fallback contract):
 *   P0  NO-ATTESTATION (allow + LOUD flag): registry reader throws; no asset
 *       row; row without jurisdictionRestrictions; present-but-empty codes
 *       (honest emptiness); case-insensitive symbol lookup both directions.
 *   P1  STALE (treat as absent + flag): provenance past the GOVERNANCE
 *       cadence degrades; boundary EXACT (age == cadence is fresh,
 *       cadence+1 is stale); non-numeric asOf is not time-managed (fresh);
 *       future asOf is fresh.
 *   P2  ATTESTED (allow + checked verdict): fresh restrictions + declared
 *       codes, no overlap; case-insensitivity BOTH directions; whitespace
 *       trimming; dedupe preserving declaration order.
 *   P3  REFUSE-OVERLAP: single + multi overlap; the refusal carries the
 *       overlapping codes, the row identity, source and asOf; the THROWING
 *       form (enforceIssuanceGate) raises LedgerError INVOICE_JURISDICTION_
 *       RESTRICTED with status 422 and the codes in the message.
 *   P4  REFUSE-NO-DECLARATION: a restricted currency with no declaration
 *       (undefined / null / empty / all-blank) refuses — an absent
 *       declaration is NOT a clear; the message names the encoded codes,
 *       the source, and the ruling.
 *   P5  NORMALIZER: trim + uppercase + drop blanks + dedupe; malformed
 *       entries ("usa", "U", "US1", non-strings) throw INVALID_PARAM 400 —
 *       a malformed declaration can never silently bypass the overlap check.
 *   P6  PURITY: deterministic (same input -> same verdict); inputs are not
 *       mutated (frozen-structure check).
 *   P7  DEFAULT READER: the production wiring (the in-process registry
 *       snapshot) answers no-attestation for a real unrestricted row and for
 *       a missing row — the active-chain reality (X Layer stables carry no
 *       restrictions) verified against the REAL seed, not a fixture.
 *   P8  CADENCE CONSTANT: R4_JURISDICTION_VERIFY_CADENCE_SECONDS ==
 *       GOVERNANCE_TTL_SECONDS (the Amendment 2 E ruling, pinned).
 *
 *   bun run invoice:issuance-gate        (package.json gate)
 */

import {
  enforceIssuanceGate,
  evaluateIssuanceGate,
  normalizeJurisdictionCodes,
  R4_JURISDICTION_VERIFY_CADENCE_SECONDS,
  type GateOutcome,
  type RegistryReader,
} from "../src/lib/server/issuance-gate";
import { buildRegistryResponse, GOVERNANCE_TTL_SECONDS, type RegistryAsset, type RegistryResponse } from "../src/lib/server/capital-registry";
import { LedgerError } from "../src/lib/server/invoice-ledger";

/* ------------------------------------------------------------- harness */

let passed = 0;
const failures: string[] = [];
function assert(cond: boolean, label: string): void {
  if (cond) {
    passed++;
  } else {
    failures.push(label);
    console.error(`  ✗ ${label}`);
  }
}
function assertThrowsLedger(fn: () => unknown, code: string, status: number, label: string, messageIncludes?: string): void {
  try {
    fn();
    assert(false, `${label} — expected a throw`);
  } catch (err) {
    const ok =
      err instanceof LedgerError && err.code === code && err.httpStatus === status && (messageIncludes ? err.message.includes(messageIncludes) : true);
    assert(ok, `${label}${ok ? "" : ` — got ${err instanceof Error ? err.message : String(err)}`}`);
  }
}

/* --------------------------------------------------------- fixtures */

const NOW = 1_800_000_000; // fixed clock — no wall time in the gate
const CADENCE = R4_JURISDICTION_VERIFY_CADENCE_SECONDS;
const CHAIN = "xlayer" as const; // the rehearsal chain label (any live label works)

function makeRow(overrides: Partial<RegistryAsset>): RegistryAsset {
  return {
    chainId: CHAIN,
    symbol: "USDG",
    displayName: "test row",
    contractAddress: null,
    exposure: "USD",
    capitalState: "IDLE",
    backing: null,
    yield: null,
    control: null,
    reach: null,
    mechanics: null,
    deployment: "canonical",
    listingStatus: "attested",
    deprecatedAt: null,
    lastUpdatedAt: String(NOW),
    freshnessClass: "governance",
    ...overrides,
  };
}

function makeResponse(assets: RegistryAsset[]): RegistryResponse {
  return {
    attestation: {
      registryVersion: "0.2.0",
      payloadHash: "0x" + "0".repeat(64),
      signedAt: String(NOW),
      signer: null,
      signature: null,
      validUntil: String(NOW + 86_400),
    },
    stale: false,
    staleDetail: [],
    assets,
    routes: [],
  };
}

/** Restricted row: fresh US/CA/GB/CH Reg-S-style encoding (the RHJ shape). */
function restrictedRow(asOf: number = NOW, codes: string[] = ["US", "CA", "GB", "CH"], symbol = "USDG"): RegistryAsset {
  return makeRow({
    symbol,
    jurisdictionRestrictions: { codes, source: "issuer-disclosure (test fixture)", asOf: String(asOf) },
  });
}

function readerFor(assets: RegistryAsset[], fail = false): RegistryReader {
  return () => {
    if (fail) throw new Error("simulated registry transport failure");
    return makeResponse(assets);
  };
}

function gate(input: Partial<Parameters<typeof evaluateIssuanceGate>[0]> & { registry?: RegistryReader }): GateOutcome {
  return evaluateIssuanceGate({
    chainId: CHAIN,
    symbol: "USDG",
    counterpartyJurisdictions: null,
    nowSeconds: NOW,
    ...input,
  } as Parameters<typeof evaluateIssuanceGate>[0]);
}

/* ============================================================ P0/P1/P2/P3/P4 */

function main() {
  console.log("== invoice:issuance-gate — the R-4 gate property battery (deterministic) ==\n");

  /* ---- P0 NO-ATTESTATION (allow + LOUD flag) --------------------------- */
  {
    const v = gate({ registry: readerFor([], true) });
    assert(v.outcome === "allow" && v.restrictionCheck === "no-attestation", "P0 registry transport failure -> allow + no-attestation");
    assert(v.outcome === "allow" && v.note.includes("registry read failed"), "P0 transport-failure note names the failure (LOUD)");
  }
  {
    const v = gate({ registry: readerFor([]) });
    assert(v.outcome === "allow" && v.restrictionCheck === "no-attestation" && v.note.includes("no registry asset row"), "P0 missing asset row -> allow + no-attestation");
  }
  {
    const v = gate({ registry: readerFor([makeRow({})]) });
    assert(v.outcome === "allow" && v.restrictionCheck === "no-attestation" && v.note.includes("no jurisdictionRestrictions"), "P0 unrestricted row -> allow + no-attestation");
  }
  {
    // Honest emptiness: present-but-empty codes are an invariant violation in
    // the registry; the gate degrades to absent rather than guessing.
    const v = gate({ registry: readerFor([makeRow({ jurisdictionRestrictions: { codes: [], source: "s", asOf: String(NOW) } })]) });
    assert(v.outcome === "allow" && v.restrictionCheck === "no-attestation", "P0 empty-codes row -> allow + no-attestation (honest emptiness)");
  }
  {
    const lower = gate({ symbol: "usdg", registry: readerFor([makeRow({ symbol: "USDG" })]) });
    const upper = gate({ symbol: "USDG", registry: readerFor([makeRow({ symbol: "usdg" })]) });
    assert(lower.outcome === "allow" && lower.restrictionCheck === "no-attestation" && upper.outcome === "allow", "P0 symbol lookup is case-insensitive both directions (Q-1 semantics)");
  }

  /* ---- P1 STALE (treat as absent + flag) ------------------------------- */
  {
    const stale = gate({ registry: readerFor([restrictedRow(NOW - CADENCE - 1)]) });
    assert(stale.outcome === "allow" && stale.restrictionCheck === "stale" && stale.note.includes("cadence"), "P1 provenance past cadence -> allow + stale");
    const freshAtBoundary = gate({ counterpartyJurisdictions: ["SG"], registry: readerFor([restrictedRow(NOW - CADENCE)]) });
    assert(freshAtBoundary.outcome === "allow" && freshAtBoundary.restrictionCheck === "attested", "P1 boundary EXACT: age == cadence is still FRESH (checked, attested given a clear declaration)");
    const staleByOne = gate({ registry: readerFor([restrictedRow(NOW - CADENCE - 1)]) });
    assert(staleByOne.restrictionCheck === "stale", "P1 boundary EXACT: age == cadence+1 is STALE");
  }
  {
    const unmanaged = gate({ counterpartyJurisdictions: ["SG"], registry: readerFor([restrictedRow(Number.NaN)]) });
    assert(unmanaged.outcome === "allow" && unmanaged.restrictionCheck === "attested", "P1 non-numeric asOf is not time-managed (fresh — checked with a clear declaration)");
  }
  {
    const future = gate({ counterpartyJurisdictions: ["SG"], registry: readerFor([restrictedRow(NOW + 3600)]) });
    assert(future.outcome === "allow" && future.restrictionCheck === "attested", "P1 future asOf (negative age) is fresh");
  }

  /* ---- P2 ATTESTED (allow + checked verdict) --------------------------- */
  {
    const v = gate({ counterpartyJurisdictions: ["SG", "JP"], registry: readerFor([restrictedRow()]) });
    assert(v.outcome === "allow" && v.restrictionCheck === "attested" && v.note.includes("no overlap"), "P2 clear declaration -> allow + attested");
    const ci = gate({ counterpartyJurisdictions: ["sg", "jp"], registry: readerFor([makeRow({ jurisdictionRestrictions: { codes: ["us", "ca", "gb", "ch"], source: "s", asOf: String(NOW) } })]) });
    assert(ci.outcome === "allow" && ci.restrictionCheck === "attested", "P2 case-insensitivity BOTH directions (lowercase registry codes, lowercase declaration, no overlap)");
    const ws = gate({ counterpartyJurisdictions: ["  sg  ", "", "sg", "jp"], registry: readerFor([restrictedRow()]) });
    assert(ws.outcome === "allow" && ws.restrictionCheck === "attested", "P2 blank entries dropped, duplicates deduped (normalize, then check)");
  }

  /* ---- P3 REFUSE-OVERLAP ----------------------------------------------- */
  {
    const v = gate({ counterpartyJurisdictions: ["SG", "US"], registry: readerFor([restrictedRow()]) });
    assert(
      v.outcome === "refuse" && v.reason === "overlap" && v.overlappingCodes.length === 1 && v.overlappingCodes[0] === "US",
      "P3 single overlap refused with the overlapping code",
    );
    assert(v.outcome === "refuse" && v.symbol === "USDG" && v.chainId === CHAIN && v.restrictedCodes.join(",") === "US,CA,GB,CH" && v.restrictionSource.length > 0, "P3 refusal carries the row identity + encoded codes + source");
    const multi = gate({ counterpartyJurisdictions: ["CH", "JP", "GB"], registry: readerFor([restrictedRow()]) });
    assert(multi.outcome === "refuse" && multi.reason === "overlap" && multi.overlappingCodes.join(",") === "CH,GB", "P3 multi overlap preserves declaration order (CH, GB)");
    assertThrowsLedger(
      () => enforceIssuanceGate({ chainId: CHAIN, symbol: "USDG", counterpartyJurisdictions: ["US"], nowSeconds: NOW, registry: readerFor([restrictedRow()]) }),
      "INVOICE_JURISDICTION_RESTRICTED",
      422,
      "P3 enforceIssuanceGate throws 422 INVOICE_JURISDICTION_RESTRICTED on overlap",
      "US",
    );
  }

  /* ---- P4 REFUSE-NO-DECLARATION ---------------------------------------- */
  {
    for (const decl of [undefined, null, [], ["  ", ""]]) {
      const v = gate({ counterpartyJurisdictions: decl as string[] | null | undefined, registry: readerFor([restrictedRow()]) });
      assert(
        v.outcome === "refuse" && v.reason === "no-declaration" && v.overlappingCodes.length === 0,
        `P4 restricted currency with no declaration refuses (${JSON.stringify(decl)})`,
      );
      if (v.outcome === "refuse") {
        assert(v.note.includes("absent declaration is NOT a clear") && v.note.includes("US, CA, GB, CH") && v.note.includes("issuer-disclosure"), "P4 refusal names the ruling + the encoded codes + the source");
      }
    }
    assertThrowsLedger(
      () => enforceIssuanceGate({ chainId: CHAIN, symbol: "USDG", counterpartyJurisdictions: null, nowSeconds: NOW, registry: readerFor([restrictedRow()]) }),
      "INVOICE_JURISDICTION_RESTRICTED",
      422,
      "P4 enforce throws 422 on the no-declaration shape",
      "absent declaration is NOT a clear",
    );
    // The unrestricted currency NEVER refuses without a declaration (the
    // misfire the fallback contract exists to prevent).
    const quiet = gate({ counterpartyJurisdictions: null, registry: readerFor([makeRow({})]) });
    assert(quiet.outcome === "allow" && quiet.restrictionCheck === "no-attestation", "P4 unrestricted currency never refuses without a declaration (no silent misfire, no over-refusal)");
  }

  /* ---- P5 NORMALIZER ---------------------------------------------------- */
  {
    assert(JSON.stringify(normalizeJurisdictionCodes(["us", " CA ", "ca", "", "GB"])) === JSON.stringify(["US", "CA", "GB"]), "P5 trim + uppercase + drop blanks + dedupe");
    assert(normalizeJurisdictionCodes(null).length === 0 && normalizeJurisdictionCodes(undefined).length === 0 && normalizeJurisdictionCodes([]).length === 0, "P5 null/undefined/[] normalize to empty");
    assertThrowsLedger(() => normalizeJurisdictionCodes(["usa"]), "INVALID_PARAM", 400, "P5 'usa' is malformed (not alpha-2)");
    assertThrowsLedger(() => normalizeJurisdictionCodes(["U"]), "INVALID_PARAM", 400, "P5 single letter is malformed");
    assertThrowsLedger(() => normalizeJurisdictionCodes(["US1"]), "INVALID_PARAM", 400, "P5 alnum is malformed");
    assertThrowsLedger(() => normalizeJurisdictionCodes([123 as unknown as string]), "INVALID_PARAM", 400, "P5 non-string entries are malformed");
    assert(normalizeJurisdictionCodes(["uS"]).length === 1, "P5 mixed case accepted (case-insensitive by construction)");
  }

  /* ---- P6 PURITY --------------------------------------------------------- */
  {
    const row = restrictedRow();
    const decl = ["SG", "US"];
    const frozenRow = JSON.parse(JSON.stringify(row));
    const frozenDecl = JSON.parse(JSON.stringify(decl));
    const a = evaluateIssuanceGate({ chainId: CHAIN, symbol: "USDG", counterpartyJurisdictions: decl, nowSeconds: NOW, registry: readerFor([row]) });
    const b = evaluateIssuanceGate({ chainId: CHAIN, symbol: "USDG", counterpartyJurisdictions: decl, nowSeconds: NOW, registry: readerFor([row]) });
    assert(JSON.stringify(a) === JSON.stringify(b), "P6 deterministic (same input -> same verdict)");
    assert(JSON.stringify(row) === JSON.stringify(frozenRow) && JSON.stringify(decl) === JSON.stringify(frozenDecl), "P6 inputs never mutated");
    const input = { chainId: CHAIN, symbol: "USDG", counterpartyJurisdictions: decl, nowSeconds: NOW, registry: readerFor([row]) };
    const before = JSON.stringify(input.counterpartyJurisdictions);
    evaluateIssuanceGate(input);
    assert(JSON.stringify(input.counterpartyJurisdictions) === before, "P6 the input object is not mutated either");
  }

  /* ---- P7 DEFAULT READER (the production wiring, against the REAL seed) -- */
  {
    // A real unrestricted row: USDC on the arbitrum label (the app chain the
    // local-anvil rail backs) — the ACTIVE-CHAIN reality: no restrictions.
    const v = evaluateIssuanceGate({ chainId: "arbitrum", symbol: "USDC", counterpartyJurisdictions: null, nowSeconds: NOW });
    assert(v.outcome === "allow" && (v.restrictionCheck === "no-attestation" || v.restrictionCheck === "attested"), "P7 default reader over the real seed answers for USDC/arbitrum without throwing");
    assert(v.outcome === "allow" && v.restrictionCheck === "no-attestation" && v.note.includes("registry row"), "P7 real unrestricted row -> no-attestation with the row-found note");
    const missing = evaluateIssuanceGate({ chainId: "arbitrum", symbol: "NOSUCHCOIN", counterpartyJurisdictions: null, nowSeconds: NOW });
    assert(missing.outcome === "allow" && missing.restrictionCheck === "no-attestation", "P7 missing row -> allow + no-attestation (the production wiring)");

    // The REAL seed's restricted rows (the RHJ legalClass rows carry
    // jurisdictionRestrictions): the gate must refuse them on an absent
    // declaration — proof the production wiring has real teeth. The clock is
    // pinned FRESH (just past the rows' newest asOf) so the cadence branch
    // stays out of the way — staleness is P1's job.
    const real = buildRegistryResponse({ includeDeprecated: false, nowSeconds: NOW });
    const restrictedReal = real.assets.filter((a) => a.jurisdictionRestrictions && a.jurisdictionRestrictions.codes.length > 0);
    assert(restrictedReal.length > 0, "P7 the real seed carries restricted rows (the RHJ Reg-S encodings)");
    const freshNow = restrictedReal.reduce((acc, r) => Math.max(acc, Number(r.jurisdictionRestrictions?.asOf ?? 0)), 0) + 60;
    let refused = 0;
    for (const row of restrictedReal) {
      const verdict = evaluateIssuanceGate({ chainId: row.chainId, symbol: row.symbol, counterpartyJurisdictions: null, nowSeconds: freshNow });
      if (verdict.outcome === "refuse" && verdict.reason === "no-declaration") refused++;
    }
    assert(refused === restrictedReal.length, `P7 every REAL restricted row refuses without a declaration (${refused}/${restrictedReal.length})`);
    // With a clear (non-restricted) declaration the same rows attest.
    let attested = 0;
    for (const row of restrictedReal) {
      const verdict = evaluateIssuanceGate({ chainId: row.chainId, symbol: row.symbol, counterpartyJurisdictions: ["SG", "JP"], nowSeconds: freshNow });
      if (verdict.outcome === "allow" && verdict.restrictionCheck === "attested") attested++;
    }
    assert(attested === restrictedReal.length, `P7 the same REAL rows attest under a clear declaration (${attested}/${restrictedReal.length})`);
  }

  /* ---- P8 CADENCE CONSTANT ---------------------------------------------- */
  {
    assert(CADENCE === GOVERNANCE_TTL_SECONDS, "P8 R4_JURISDICTION_VERIFY_CADENCE_SECONDS == GOVERNANCE_TTL_SECONDS (Amendment 2 E)");
    assert(CADENCE === 2_592_000, "P8 the governance cadence is 30d (2592000s)");
  }

  /* ---- report ------------------------------------------------------------ */
  console.log(`\n== invoice:issuance-gate: ${passed - failures.length}/${passed} assertions PASS ==`);
  if (failures.length > 0) {
    console.error(`FAILED (${failures.length}):`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
}

main();
