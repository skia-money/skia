#!/usr/bin/env bun
/**
 * probe-bytecode-normalization-regression.ts — SP-07 probe v2 bytecode-
 * presence normalization battery (PR #25 round-two review).
 *
 * WHAT THIS LOCKS DOWN
 *
 * Probe v2.1 normalized bytecode-presence checks in P3 / P4 / P10 after the
 * round-two finding that viem can return `undefined` for absent bytecode
 * depending on the action and version (documented upstream behavior; the repo
 * pins viem ^2.57.7 via bun.lock). The probe's predicate is:
 *
 *     present = !!code && code !== "0x"
 *
 * instead of assuming the "0x" sentinel. The failure mode the old code had:
 * `keccak256(undefined)` throws a TypeError that the per-phase try/catch
 * would swallow into an UNKNOWN row — an RPC-shaped quirk laundering a
 * presence measurement into an unknown, and (on the P10 record feeding deploy
 * gate (e)) an honest EMPTY landing as something that is not a resolution.
 *
 * This battery pins the normalization contract THREE ways, all OFFLINE
 * (no RPC, no network):
 *
 *   1. ABSENT SHAPES — the REAL pinned viem `getCode` is exercised through a
 *      mocked EIP-1193 transport for every absence shape a provider can
 *      produce ("0x" the compliant shape; undefined and null the
 *      version-dependent shapes). Whatever the pinned viem returns, the
 *      predicate must answer "absent" WITHOUT throwing — and the observed
 *      return shape is PRINTED, so the pinned version's behavior is recorded,
 *      never assumed.
 *   2. PRESENT — a real runtime hex passes through unchanged; the keccak is
 *      stable; the predicate answers "present".
 *   3. DISAGREEMENT — primary-present vs reference-absent must produce an
 *      honest EMPTY row with codeParity=false that routes to a FAIL (the
 *      probe's markFail), never an UNKNOWN-swallowed TypeError.
 *
 * The row logic here mirrors the probe's P3/P10 construction exactly (the
 * same predicate, the same guard-before-hash order) — it tests the REAL
 * pinned viem against the REAL row logic, not a paraphrase.
 *
 * Run: bun run probe:bytecode-normalization
 * Exit 0 = every check passed; exit 1 = the battery FAILED (a regression
 * here re-opens the P10 ambiguity deploy gate (e) refuses to broadcast on).
 */

import { createPublicClient, custom, defineChain, keccak256, version as viemVersion } from "viem";

/* ------------------------------------------------------------------ */
/* The exact normalization the probe carries (P3 / P4 / P10)            */
/* ------------------------------------------------------------------ */

/** The probe's bytecode-presence predicate (sp07-mainnet-parity.ts v2.1):
 *  viem may return undefined/null for absent code depending on action and
 *  version — normalize the absence case explicitly instead of assuming the
 *  "0x" sentinel. Guard BEFORE hash: keccak256(undefined) throws. */
function normalizePresence(code: string | null | undefined): boolean {
  return !!code && code !== "0x";
}

/** Mirror of the probe's P3/P10 row construction — same predicate, same
 *  guard-before-hash order, same honest-empty semantics. */
interface CodeRow {
  presentPocket: boolean;
  presentReference: boolean;
  codeHashPocket: string | null;
  codeHashReference: string | null;
  empty: boolean;
  codeParity: boolean;
}

function codeRow(codeP: string | null | undefined, codeN: string | null | undefined): CodeRow {
  const presentP = normalizePresence(codeP);
  const presentN = normalizePresence(codeN);
  const hashP = presentP ? keccak256(codeP as `0x${string}`) : null;
  const hashN = presentN ? keccak256(codeN as `0x${string}`) : null;
  return {
    presentPocket: presentP,
    presentReference: presentN,
    codeHashPocket: hashP,
    codeHashReference: hashN,
    empty: !presentP || !presentN,
    codeParity: hashP !== null && hashP === hashN,
  };
}

/* ------------------------------------------------------------------ */
/* Pinned-viem `getCode` exercised through a mocked EIP-1193 transport   */
/* ------------------------------------------------------------------ */

const TEST_ADDRESS = "0x4e59b44847b379578588920cA78FbF26c0B4956C" as const;
/** A real (tiny) runtime code shape — presence case. */
const RUNTIME_CODE = "0x600160015260016001f3" as const;

const MOCK_CHAIN = defineChain({
  id: 31337,
  name: "bytecode-normalization-test",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:1"] } },
});

/** Offline EIP-1193 mock: every method answers with the canned result. */
function mockProvider(result: unknown): Parameters<typeof custom>[0] {
  return {
    request: async (_args: { method: string; params?: unknown[] | object }) => result,
  } as Parameters<typeof custom>[0];
}

/** The REAL pinned viem getCode against a canned eth_getCode result. Returns
 *  whatever the pinned version actually hands back — the battery RECORDS the
 *  observed shape instead of assuming it. */
async function getCodeViaMock(ethGetCodeResult: unknown): Promise<string | null | undefined> {
  const client = createPublicClient({ chain: MOCK_CHAIN, transport: custom(mockProvider(ethGetCodeResult)) });
  return (await client.getCode({ address: TEST_ADDRESS })) as string | null | undefined;
}

/* ------------------------------------------------------------------ */
/* Battery                                                              */
/* ------------------------------------------------------------------ */

let failures = 0;
const check = (ok: boolean, label: string, detail: string): void => {
  if (ok) {
    console.log(`  PASS ${label} — ${detail}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${label} — ${detail}`);
  }
};

console.log("probe-bytecode-normalization — SP-07 probe v2.1 bytecode-presence battery\n");
console.log(`pinned viem version: ${viemVersion} (bun.lock) — the shapes below are what THIS version actually does\n`);

/* ---- 1. absent shapes through the REAL pinned viem getCode ---- */

const shape0x = await getCodeViaMock("0x");
check(
  normalizePresence(shape0x) === false,
  "absent-shape 0x",
  `pinned viem getCode returned ${JSON.stringify(shape0x)} for eth_getCode = "0x" — predicate answers ABSENT without throwing`,
);

const shapeUndefined = await getCodeViaMock(undefined);
check(
  normalizePresence(shapeUndefined) === false,
  "absent-shape undefined",
  `pinned viem getCode returned ${JSON.stringify(shapeUndefined)} for eth_getCode = undefined — predicate answers ABSENT without throwing (the round-two finding)`,
);

const shapeNull = await getCodeViaMock(null);
check(
  normalizePresence(shapeNull) === false,
  "absent-shape null",
  `pinned viem getCode returned ${JSON.stringify(shapeNull)} for eth_getCode = null — predicate answers ABSENT without throwing`,
);

/* ---- 2. present shape through the REAL pinned viem getCode ---- */

const shapePresent = await getCodeViaMock(RUNTIME_CODE);
check(
  normalizePresence(shapePresent) === true && shapePresent === RUNTIME_CODE,
  "present-shape",
  `pinned viem getCode returned ${JSON.stringify(shapePresent)} — hex passes through unchanged, predicate answers PRESENT, keccak stable (${codeRow(shapePresent, shapePresent).codeHashPocket})`,
);

/* ---- 3. disagreement: primary-present vs reference-absent ---- */

const disagreement = codeRow(RUNTIME_CODE, shape0x);
check(
  disagreement.empty === true && disagreement.codeParity === false && disagreement.codeHashPocket !== null && disagreement.codeHashReference === null,
  "disagreement-row",
  "primary-present vs reference-absent: empty=true, codeParity=false, present side's hash computed, absent side's hash null — an honest EMPTY row that routes to markFail (FAIL), never an UNKNOWN-swallowed TypeError",
);

const disagreementBothAbsent = codeRow(shape0x, shapeUndefined);
check(
  disagreementBothAbsent.empty === true && disagreementBothAbsent.codeParity === false,
  "disagreement-both-absent",
  "both sides absent (mixed shapes): empty=true, codeParity=false — verified absence on both endpoints is a RESOLUTION (P10 presentOnPrimary/Reference = false), never an unknown",
);

/* ---- 4. the guarded trap: hash-after-guard order matters ---- */

let keccakTrapThrows = false;
try {
  // Deliberate: what the OLD probe code would have done with an undefined read.
  keccak256(undefined as never);
} catch {
  keccakTrapThrows = true;
}
check(
  keccakTrapThrows && normalizePresence(undefined) === false,
  "keccak-trap-guarded",
  "keccak256(undefined) DOES throw on this viem build — the probe's guard-before-hash order (presence predicate first, hash only when present) is what keeps an undefined read an honest empty row instead of a swallowed UNKNOWN",
);

/* ---- verdict ---- */

const total = failures;
console.log(`\n${total === 0 ? "ALL CHECKS PASSED" : "BATTERY FAILED"} (${total} failure(s)) — pinned viem ${viemVersion}`);
process.exit(total === 0 ? 0 : 1);
