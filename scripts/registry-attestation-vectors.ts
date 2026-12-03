#!/usr/bin/env bun
/**
 * registry-attestation-vectors.ts — RA-1 test vectors for the registry
 * attestation envelope (RFC §9A round-4 amendment: "Test vectors ship with
 * the registry implementation, script-born — measured, not described").
 *
 * Covers: JCS key ordering (UTF-16 code units), array order, ES6 number
 * serialization (the JCS number rule), string escaping (ASCII controls,
 * quotes, backslash, non-ASCII preserved), undefined-dropping, payloadHash
 * determinism/sensitivity, and the RA-2 validUntil contract.
 *
 * Companion to scripts/registry-first-test.ts (the driver) — both must pass
 * before the attestation envelope is trusted anywhere.
 */

import {
  jcsCanonicalize,
  jcsPayloadHash,
  buildRegistryResponse,
  ATTESTATION_TTL_SECONDS,
  type Json,
} from "../src/lib/server/capital-registry";

let failures = 0;
function vector(id: string, name: string, pass: boolean, detailOnFail = ""): void {
  if (!pass) failures++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${id.padEnd(6)} ${name}${pass ? "" : `  — ${detailOnFail}`}`);
}

/* V-1: object keys sort in UTF-16 code-unit order ("B" < "a" < "á"). */
vector(
  "V-1",
  "key ordering: UTF-16 code-unit sort",
  jcsCanonicalize({ b: 1, a: 2, B: 3 }) === '{"B":3,"a":2,"b":1}',
  `got ${jcsCanonicalize({ b: 1, a: 2, B: 3 })}`,
);

/* V-2: arrays keep order; nested objects sort. */
vector(
  "V-2",
  "arrays in order, nested objects sorted",
  jcsCanonicalize({ z: [3, 1, { d: 1, c: 2 }], a: 0 }) === '{"a":0,"z":[3,1,{"c":2,"d":1}]}',
  `got ${jcsCanonicalize({ z: [3, 1, { d: 1, c: 2 }], a: 0 })}`,
);

/* V-3: numbers serialize per ES6 double-to-string (the JCS number rule). */
vector(
  "V-3",
  "number forms: 1e21 exponential, 0.0001 plain, 100 integer, -0 -> 0",
  jcsCanonicalize({ e: 1e21, f: 0.0001, i: 100, z: -0 }) === '{"e":1e+21,"f":0.0001,"i":100,"z":0}',
  `got ${jcsCanonicalize({ e: 1e21, f: 0.0001, i: 100, z: -0 })}`,
);

/* V-4: strings — minimal JSON escaping, non-ASCII preserved. */
const tricky = { s: 'quote" back\\slash\nnewline é' };
vector(
  "V-4",
  "string escaping: quote/backslash/control escaped, é preserved",
  jcsCanonicalize(tricky) === '{"s":"quote\\" back\\\\slash\\nnewline é"}',
  `got ${jcsCanonicalize(tricky)}`,
);

/* V-5: undefined members dropped (JCS has no undefined). */
vector("V-5", "undefined dropped", jcsCanonicalize({ a: 1, b: undefined }) === '{"a":1}', `got ${jcsCanonicalize({ a: 1, b: undefined })}`);

/* V-6: payloadHash deterministic and sensitive. */
const p1: Json = { a: 1, b: ["x", { y: 2 }] };
const p2: Json = { b: ["x", { y: 2 }], a: 1 }; // same object, different insertion order
vector("V-6", "payloadHash: key order irrelevant, value change matters",
  jcsPayloadHash(p1) === jcsPayloadHash(p2) && jcsPayloadHash(p1) !== jcsPayloadHash({ a: 2, b: ["x", { y: 2 }] }) &&
    jcsPayloadHash(p1).startsWith("0x") && jcsPayloadHash(p1).length === 66,
  "hash not deterministic or not keccak-256");

/* V-7: RA-2 — validUntil REQUIRED, exactly the 24h TTL, unix-seconds strings. */
const resp = buildRegistryResponse({ chainId: "base" });
vector(
  "V-7",
  "RA-2: validUntil = signedAt + 86400, both unix-seconds strings",
  Number(resp.attestation.validUntil) - Number(resp.attestation.signedAt) === ATTESTATION_TTL_SECONDS &&
    /^\d+$/.test(resp.attestation.validUntil) && /^\d+$/.test(resp.attestation.signedAt),
  "attestation TTL contract broken",
);

/* V-8: RA-3 — registryVersion is semver, not a const pin. */
vector("V-8", "RA-3: registryVersion matches ^\\d+\\.\\d+\\.\\d+$", /^\d+\.\d+\.\d+$/.test(resp.attestation.registryVersion), `got ${resp.attestation.registryVersion}`);

/* V-9: the seeded payload round-trips through JSON without mutation. */
const roundTrip: Json = JSON.parse(jcsCanonicalize({ assets: [resp.assets[0]] })) as Json;
vector("V-9", "JCS output is valid JSON (parseable, hashable)",
  JSON.stringify(roundTrip) === jcsCanonicalize({ assets: [resp.assets[0]] }),
  "canonical output not stable under JSON round-trip");

console.log(`\n${failures === 0 ? "PASS" : "FAIL"} — attestation vectors: ${9 - failures}/9 passed.`);
if (failures > 0) process.exit(1);
