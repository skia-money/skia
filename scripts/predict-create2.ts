/**
 * predict-create2.ts — SP-01: OFFLINE CREATE2 address simulation for Unichain
 * mainnet (chain 130) — compute the expected contract address set from the NEW
 * mainnet topology (fresh deployer / treasury / relayer / paymaster-signer)
 * BEFORE broadcasting. Simulate it; never discover it on-chain.
 *
 * Offline by construction: no RPC client, no private keys, no chain state.
 * Every input is an ADDRESS (keys never enter this script — the deployer key
 * stays in cold storage; only its address enters the factory initCode).
 *
 * The prediction is only emitted after a mandatory verification gate:
 *   Leg A — the canonical pre-signed proxy tx is re-proven (one-time signer
 *           recovered from the fixed (v,r,s); CREATE(signer, nonce 0) must
 *           equal the universal proxy) and the derived proxy runtime hash
 *           must match the 1301 registry pin.
 *   Leg B — KNOWN-ANSWER TEST: the current forge artifacts + the RECORDED
 *           constructor args must re-derive the recorded 1301 canonical set
 *           (initCodeHash AND address) for every contract that has an
 *           on-chain pin — proving artifact reproducibility, ABI encoding,
 *           salt derivation and CREATE2 math end-to-end against results that
 *           are already on-chain.
 *   Leg C — GENERATION PROOFS: recorded pins whose ctor generation has moved
 *           cannot be reproduced by the current artifacts — and a STALE
 *           pre-move build reproduces them and FAILS the gate. Two proof
 *           shapes, a generational identity proof per moved contract:
 *               SkiaAccountFactory v3 → v4 (entryPoint, defaultMaker)
 *                 — old single-arg arg-list REJECTED by the current ABI.
 *               SkiaPaymasterPolicy  v1 → v2 (settlement, accountFactory)
 *                 — SPSEC F3 (2026-12-18 Delynith disclosure): the policy
 *                   ctor gains the account-factory registry pin; old
 *                   single-arg arg-list REJECTED.
 *               SwapERC20 / SkiaPaymaster: pre-SPSEC → SPSEC → F4 (2026-12-28)
 *                 — SPSEC F1/F2/F3b: args stable, BYTECODE moved; recorded
 *                   args still encode, the current pin differs, and a stale
 *                   pre-fix build would reproduce the recorded pin (fatal).
 *           Fleet-wide the v3 factory + v1 policy + pre-SPSEC settlement/
 *           paymaster generations are the only ones ever deployed — the 130
 *           broadcast is the FIRST of the new generations, and the deploy
 *           script's computed==actual assertion is the on-chain backstop
 *           for those pins.
 *
 * Usage:
 *   bun scripts/predict-create2.ts \
 *     --deployer 0x… --treasury 0x… --relayer 0x… --paymaster-signer 0x… \
 *     [--sponsor 0x…] [--out deployments/unichain-mainnet.predicted.json]
 *   bun scripts/predict-create2.ts --verify-only …      # gate only, no emit
 *
 * Env fallbacks mirror the deploy script's address-only lanes, so the
 * simulated inputs are literally the broadcast inputs:
 *   SKIA_DEPLOYER_ADDRESS  SKIA_TREASURY_ADDRESS  SKIA_RELAYER_ADDRESS
 *   SKIA_PAYMASTER_SIGNER_ADDRESS  SKIA_SPONSOR_ADDRESS
 *
 * Output: deployments/unichain-mainnet.predicted.json with status
 * "predicted — NOT deployed". The address set is a pure function of
 * (proxy, salts, artifacts, topology args) — change ANY input and the set
 * moves: re-run this script, never hand-edit the JSON.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  encodeDeployData,
  getAddress,
  keccak256,
  toHex,
  type Abi,
  type Hex,
} from "viem";
import {
  CANONICAL_ENTRY_POINT_V7,
  SALT_PREIMAGES,
  UNIVERSAL_PROXY_ADDRESS,
  UNIVERSAL_PROXY_SIGNER,
  create2Address,
  saltFor,
  verifyProxyRawTx,
  type SaltName,
} from "./lib/deterministic";

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const DEFAULT_OUT = "deployments/unichain-mainnet.predicted.json";
const DEFAULT_KNOWN_ANSWER_REGISTRY = "deployments/unichain-sepolia.json";
const V4_KNOWN_ANSWER_REGISTRY = "deployments/known-answers/unichain-sepolia-v4.json";

/** Contract name → forge artifact name (flattened out/<File>.sol/<File>.json). */
const ARTIFACT_FOR: Record<string, string> = {
  SkiaFactory: "SkiaFactory",
  SwapERC20: "SwapERC20",
  MockUSDC: "MockERC20",
  MockDAI: "MockERC20",
  SkiaAccountFactory: "SkiaAccountFactory",
  SkiaPaymasterPolicy: "SkiaDefaultPolicy",
  SkiaPaymaster: "SkiaPaymaster",
};

/** Mainnet predicted set — mocks are deliberately absent (see JSON notes). */
interface MainnetSpec {
  name: string;
  artifact: string;
  saltName: SaltName;
  args: (c: ResolvedCascade) => unknown[];
}
const MAINNET_SPECS: Record<
  "swapERC20" | "skiaAccountFactory" | "skiaPaymasterPolicy" | "skiaPaymaster",
  MainnetSpec
> = {
  swapERC20: { name: "SwapERC20", artifact: "SwapERC20", saltName: "SwapERC20", args: (c) => [c.treasury] },
  skiaAccountFactory: {
    name: "SkiaAccountFactory",
    artifact: "SkiaAccountFactory",
    saltName: "SkiaAccountFactory",
    args: (c) => [CANONICAL_ENTRY_POINT_V7, c.relayer],
  },
  skiaPaymasterPolicy: {
    name: "SkiaPaymasterPolicy",
    artifact: "SkiaDefaultPolicy",
    saltName: "SkiaPaymasterPolicy",
    // SPSEC F3: policy ctor = (settlement, accountFactory) — the lane-3
    // registry pin. Salt preimage UNCHANGED (skia.paymasterpolicy.v1); the
    // initCodeHash moves, so the predicted address moves — the known-answer
    // gate above proves the OLD pin is now unreproducible (generation moved).
    args: (c) => [c.swapERC20, c.skiaAccountFactory],
  },
  skiaPaymaster: {
    name: "SkiaPaymaster",
    artifact: "SkiaPaymaster",
    saltName: "SkiaPaymaster",
    args: (c) => [CANONICAL_ENTRY_POINT_V7, c.paymasterSigner, c.skiaPaymasterPolicy],
  },
};

interface ResolvedCascade {
  treasury: string;
  relayer: string;
  paymasterSigner: string;
  swapERC20: string;
  skiaAccountFactory: string;
  skiaPaymasterPolicy: string;
}

interface Topology {
  deployer: string;
  treasury: string;
  relayer: string;
  paymasterSigner: string;
  sponsor: string | null;
}

/* ------------------------------------------------------------------ */
/* CLI plumbing                                                        */
/* ------------------------------------------------------------------ */

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function fatal(msg: string): never {
  console.error(`\nFATAL: ${msg}`);
  process.exit(1);
}

const FLAG_ENV: Record<string, string> = {
  deployer: "SKIA_DEPLOYER_ADDRESS",
  treasury: "SKIA_TREASURY_ADDRESS",
  relayer: "SKIA_RELAYER_ADDRESS",
  "paymaster-signer": "SKIA_PAYMASTER_SIGNER_ADDRESS",
  sponsor: "SKIA_SPONSOR_ADDRESS",
};

/** Strict address input: EIP-55 checksummed (they were checksum-verified at
 *  generation — paste exactly), non-zero for required roles. */
function requireAddress(role: string, flag: string, required: boolean): string | null {
  const raw = (argValue(`--${flag}`) ?? process.env[FLAG_ENV[flag]] ?? "").trim();
  if (raw === "") {
    if (!required) return null;
    fatal(
      `${role} address is required — pass --${flag} or set ${FLAG_ENV[flag]}. ` +
        `This script is ADDRESS-ONLY by design: no private keys are read, ever.`
    );
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    fatal(`${role} "${raw}" is not a 20-byte hex address.`);
  }
  const checksummed = getAddress(raw);
  if (checksummed !== raw) {
    fatal(
      `${role} "${raw}" is not EIP-55 checksummed. These addresses were ` +
        `checksum-verified at generation — paste them exactly as issued.`
    );
  }
  if (required && checksummed === getAddress(ZERO_ADDRESS)) {
    fatal(`${role} must not be the zero address.`);
  }
  return checksummed;
}

const verifyOnly = process.argv.includes("--verify-only");
const baselineV4 = process.argv.includes("--baseline-v4");
const knownAnswerRegistry = baselineV4 ? V4_KNOWN_ANSWER_REGISTRY : DEFAULT_KNOWN_ANSWER_REGISTRY;
const outPathArg = argValue("--out") ?? DEFAULT_OUT;
const knownAnswerPath = argValue("--known-answer-registry") ?? knownAnswerRegistry;

const topology: Topology = {
  deployer: requireAddress("deployer", "deployer", true) as string,
  treasury: requireAddress("treasury", "treasury", true) as string,
  relayer: requireAddress("relayer", "relayer", true) as string,
  paymasterSigner: requireAddress("paymaster-signer", "paymaster-signer", true) as string,
  sponsor: requireAddress("sponsor", "sponsor", false),
};

/* ------------------------------------------------------------------ */
/* Artifact loading (same convention as the deploy script)             */
/* ------------------------------------------------------------------ */

async function loadArtifact(name: string): Promise<{ abi: Abi; bytecode: Hex }> {
  const path = `${ROOT}/contracts/out/${name}.sol/${name}.json`;
  if (!existsSync(path)) {
    fatal(`Missing artifact ${path}. Run: cd contracts && forge build`);
  }
  const art = JSON.parse(await readFile(path, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
  return { abi: art.abi, bytecode: art.bytecode.object };
}

/* ------------------------------------------------------------------ */
/* Known-answer registry types                                         */
/* ------------------------------------------------------------------ */

interface RegistryRecord {
  name: string;
  address: string;
  salt: string;
  saltPreimage: string;
  initCodeHash: string;
  computedAddress: string;
  constructorArgs: unknown[];
}

interface KnownRegistry {
  chainId: number;
  network: string;
  deployer: string;
  deterministic: {
    proxy: { address: string; runtimeCodeSha3: string };
    factory: RegistryRecord;
    saltPreimages: Record<string, string>;
  };
  contracts: Record<string, RegistryRecord>;
}

async function loadKnownAnswerRegistry(): Promise<KnownRegistry> {
  const path = resolve(ROOT, knownAnswerPath);
  if (!existsSync(path)) {
    fatal(`Known-answer registry not found at ${path}`);
  }
  return JSON.parse(await readFile(path, "utf8")) as KnownRegistry;
}

/* ------------------------------------------------------------------ */
/* Output types                                                        */
/* ------------------------------------------------------------------ */

interface PredictedRecord {
  name: string;
  artifact: string;
  salt: string;
  saltPreimage: string;
  initCodeHash: string;
  constructorArgs: unknown[];
  predictedAddress: string;
  deployedVia: string;
  firstDeployment?: boolean;
}

interface LegBRow {
  name: string;
  initCodeHashMatch: boolean;
  addressMatch: boolean;
  recomputedInitCodeHash: string;
  recomputedAddress: string;
  recordedInitCodeHash: string;
  recordedAddress: string;
}

const eq = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const short = (a: string): string => `${a.slice(0, 10)}…${a.slice(-6)}`;

/* ================================================================== */
/* MAIN                                                                */
/* ================================================================== */

console.log(`[sp01] SP-01 CREATE2 SIMULATION — offline (no RPC, no keys, no chain state)`);
console.log(
  `[sp01] topology: deployer ${short(topology.deployer)} · treasury ${short(topology.treasury)} · ` +
    `relayer ${short(topology.relayer)} · paymasterSigner ${short(topology.paymasterSigner)} · ` +
    `sponsor ${topology.sponsor ? short(topology.sponsor) : "(not supplied)"}`
);
console.log(`[sp01] known-answer source: ${knownAnswerPath}`);

/* -------- Leg A — universal proxy proof (provenance-free) ---------- */

console.log(`\n── Leg A — universal proxy proof`);
const proof = await verifyProxyRawTx();
if (!eq(proof.signer, UNIVERSAL_PROXY_SIGNER)) {
  fatal(`Leg A: recovered one-time signer ${proof.signer} does not match the canonical constant.`);
}
if (!eq(proof.createdAddress, UNIVERSAL_PROXY_ADDRESS)) {
  fatal(`Leg A: CREATE(signer, nonce ${proof.nonce}) = ${proof.createdAddress} != universal proxy.`);
}
const proxyRuntimeSha3 = keccak256(proof.runtimeCode);
console.log(`[legA] signer ${proof.signer} recovered from fixed (v,r,s) ✓`);
console.log(`[legA] CREATE(signer, nonce ${proof.nonce}) = ${proof.createdAddress} ✓`);
console.log(`[legA] proxy runtime keccak ${proxyRuntimeSha3}`);

/* -------- Leg B — known-answer test vs the 1301 canonical set ------ */

console.log(`\n── Leg B — known-answer test (current artifacts + recorded args must re-derive recorded results)`);
const registry = await loadKnownAnswerRegistry();
// Provenance label — derived from the LOADED registry, never hardcoded, so
// the CLI banner and the emitted manifest JSON always agree. With
// --baseline-v4 the pins come from the post-E1 v4 baseline registry
// (the file carries baseline: "v4"), not the v3-era canonical set; the
// chainId stays 1301 either way — that is where the known-answer data lives.
const legBSourceLabel = baselineV4
  ? `${registry.network}-v4 baseline (chainId ${registry.chainId})`
  : `${registry.network} (chainId ${registry.chainId})`;
console.log(`[legB] source: ${legBSourceLabel}`);

if (!eq(proxyRuntimeSha3, registry.deterministic.proxy.runtimeCodeSha3)) {
  fatal(
    `Leg A: derived proxy runtime hash ${proxyRuntimeSha3} != ${registry.network} pin ` +
      `${registry.deterministic.proxy.runtimeCodeSha3} — canonical proxy drift; refusing to predict.`
  );
}
console.log(`[legA] proxy runtime hash == ${registry.network} registry pin ✓`);

/** Recompute a recorded record from the CURRENT artifact + RECORDED args. */
async function rederiveRecord(rec: RegistryRecord, parent: string): Promise<LegBRow> {
  const salt = keccak256(toHex(rec.saltPreimage));
  if (!eq(salt, rec.salt)) {
    fatal(`Leg B [${rec.name}]: salt keccak("${rec.saltPreimage}") = ${salt} != recorded ${rec.salt}.`);
  }
  const art = await loadArtifact(ARTIFACT_FOR[rec.name] ?? rec.name);
  const initCode = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args: rec.constructorArgs });
  const initCodeHash = keccak256(initCode);
  const computed = create2Address(parent, salt, initCodeHash);
  return {
    name: rec.name,
    initCodeHashMatch: eq(initCodeHash, rec.initCodeHash),
    addressMatch: eq(computed, rec.computedAddress),
    recomputedInitCodeHash: initCodeHash,
    recomputedAddress: computed,
    recordedInitCodeHash: rec.initCodeHash,
    recordedAddress: rec.computedAddress,
  };
}

// Factory first: derived from the PROXY, then used as the children's parent,
// so the whole tree is re-derived — never trusted.
const factoryRow = await rederiveRecord(registry.deterministic.factory, UNIVERSAL_PROXY_ADDRESS);
const legBRows: LegBRow[] = [factoryRow];
const derivedFactoryAddress = factoryRow.recomputedAddress;
if (!eq(derivedFactoryAddress, registry.deterministic.factory.computedAddress)) {
  fatal(
    `Leg B [SkiaFactory]: derived ${derivedFactoryAddress} != recorded ` +
      `${registry.deterministic.factory.computedAddress} — refusing to predict.`
  );
}
console.log(
  `[legB] ${factoryRow.name.padEnd(20)} initCodeHash ${factoryRow.initCodeHashMatch ? "✓" : "✗"}  address ${factoryRow.addressMatch ? "✓" : "✗"}` +
    `  (recomputed ${short(factoryRow.recomputedAddress)} vs recorded ${short(factoryRow.recordedAddress)})`
);
if (!(factoryRow.initCodeHashMatch && factoryRow.addressMatch)) {
  fatal(`Leg B [SkiaFactory]: known-answer mismatch — prediction withheld.`);
}

const legCSpecial = {
  v3ArgEncodingRejected: false,
  v4ArgEncodingAccepted: false,
  v4PinDiffersFromV3: false,
  fleetGeneration: "v3 (every deployed chain records skia.accountfactory.v3)",
};

const legCPolicySpecial = {
  v1ArgEncodingRejected: false,
  v2ArgEncodingAccepted: false,
  v2PinDiffersFromV1: false,
  fleetGeneration: "v1 (every deployed chain records skia.paymasterpolicy.v1)",
};

const legCSwapSpecial = {
  recordedArgsEncodingAccepted: false,
  pinDiffersFromRecorded: false,
  // 2026-12-28 F4 wave: the artifact moved AGAIN on top of SPSEC (vendored
  // audited SafeTransferLib.trySafeTransferFrom supersedes _callBool; ctor
  // args stable). The recorded pin predates BOTH moves — the gate proves the
  // artifact is not the recorded generation; the SPSEC-vs-F4 distinction is
  // pinned by the branch artifact hashes + the deploy-time computed==actual
  // assertion.
  generation: "pre-SPSEC → SPSEC → F4-upgrade (2026-12-28: vendored audited SafeTransferLib.trySafeTransferFrom supersedes _callBool; args stable)",
};

const legCPaymasterSpecial = {
  recordedArgsEncodingAccepted: false,
  pinDiffersFromRecorded: false,
  generation: "pre-SPSEC → SPSEC (F2 stake-exit interface + passthroughs; args stable)",
};

for (const [name, rec] of Object.entries(registry.contracts)) {
  if (name === "SkiaAccountFactory") {
    // Leg C — generation proof. The recorded pin is v3 (single-arg ctor); the
    // current artifact is v4 (entryPoint, defaultMaker). Assert BOTH:
    //   (1) the v3 arg-list is rejected by the current ABI — if it encodes,
    //       the local artifact set is a stale v3 build (regression),
    //   (2) the v4 arg-list encodes cleanly and yields a DIFFERENT pin.
    // Arity-proof args only; the REAL v4 pin is computed in the prediction leg.
    console.log(`\n[legB] ${name} — recorded pin is the v3 generation; artifact moved to v4 (P0-3 defaultMaker)`);
    const art = await loadArtifact(ARTIFACT_FOR[name]);
    let v3Rejected = false;
    try {
      encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args: rec.constructorArgs });
    } catch {
      v3Rejected = true;
    }
    if (!v3Rejected) {
      fatal(
        `Leg C: current SkiaAccountFactory artifact ACCEPTS the recorded v3 single-arg constructor — ` +
          `the local artifact set is a stale v3 build. Rebuild: cd contracts && forge build`
      );
    }
    const v4Args = [CANONICAL_ENTRY_POINT_V7, registry.deployer]; // arity proof only
    const v4InitCode = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args: v4Args });
    const v4Hash = keccak256(v4InitCode);
    if (eq(v4Hash, rec.initCodeHash)) {
      fatal(`Leg C: v4-arg encoding reproduces the recorded v3 pin — impossible; investigate.`);
    }
    legCSpecial.v3ArgEncodingRejected = true;
    legCSpecial.v4ArgEncodingAccepted = true;
    legCSpecial.v4PinDiffersFromV3 = true;
    legBRows.push({
      name,
      initCodeHashMatch: false,
      addressMatch: false,
      recomputedInitCodeHash: v4Hash,
      recomputedAddress: "(v4 — first broadcast lands on 130)",
      recordedInitCodeHash: rec.initCodeHash,
      recordedAddress: rec.computedAddress,
    });
    console.log(`[legC] v3 arg-list REJECTED by current ABI ✓ (artifact is v4-generation, not a stale build)`);
    console.log(`[legC] v4 ctor (entryPoint, defaultMaker) encodes cleanly ✓; pin differs from v3 ✓`);
    console.log(`[legC] no on-chain v4 pin exists fleet-wide — the 130 broadcast is the FIRST v4 deployment`);
    continue;
  }
  if (name === "SkiaPaymasterPolicy") {
    // Leg C — policy generation proof (SPSEC F3). The recorded pin is v1
    // (single-arg ctor: settlement-only); the current artifact is v2
    // (settlement, accountFactory). Same double assertion as the factory:
    //   (1) the v1 arg-list is rejected by the current ABI (a stale v1
    //       artifact would encode it — regression),
    //   (2) the v2 arg-list encodes cleanly and yields a DIFFERENT pin.
    console.log(`\n[legB] ${name} — recorded pin is the v1 generation; artifact moved to v2 (SPSEC F3 accountFactory pin)`);
    const art = await loadArtifact(ARTIFACT_FOR[name]);
    let v1Rejected = false;
    try {
      encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args: rec.constructorArgs });
    } catch {
      v1Rejected = true;
    }
    if (!v1Rejected) {
      fatal(
        `Leg C: current SkiaDefaultPolicy artifact ACCEPTS the recorded v1 single-arg constructor — ` +
          `the local artifact set is a stale v1 build (pre-SPSEC-F3). Rebuild: cd contracts && forge build`
      );
    }
    const v2Args = [registry.deployer, registry.deployer]; // arity proof only
    const v2InitCode = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args: v2Args });
    const v2Hash = keccak256(v2InitCode);
    if (eq(v2Hash, rec.initCodeHash)) {
      fatal(`Leg C: v2-arg encoding reproduces the recorded v1 pin — impossible; investigate.`);
    }
    legCPolicySpecial.v1ArgEncodingRejected = true;
    legCPolicySpecial.v2ArgEncodingAccepted = true;
    legCPolicySpecial.v2PinDiffersFromV1 = true;
    legBRows.push({
      name,
      initCodeHashMatch: false,
      addressMatch: false,
      recomputedInitCodeHash: v2Hash,
      recomputedAddress: "(v2 — first broadcast lands on 130)",
      recordedInitCodeHash: rec.initCodeHash,
      recordedAddress: rec.computedAddress,
    });
    console.log(`[legC] v1 arg-list REJECTED by current ABI ✓ (artifact is v2-generation, not a stale build)`);
    console.log(`[legC] v2 ctor (settlement, accountFactory) encodes cleanly ✓; pin differs from v1 ✓`);
    console.log(`[legC] no on-chain v2 pin exists fleet-wide — the 130 broadcast is the FIRST v2 deployment`);
    continue;
  }
  if (name === "SwapERC20" || name === "SkiaPaymaster") {
    // Leg C — args-stable generation proof (SPSEC 2026-12-18, Delynith
    // disclosure). The ctor GENERATION moved (F1 sender-keyed auth + F3b
    // non-payable entry points for SwapERC20; F2 stake-exit interface +
    // passthroughs for SkiaPaymaster) while the ctor ARGS stayed identical.
    // Proof shape (mirrors the factory/policy arity proofs, args-stable
    // variant):
    //   (1) the RECORDED args still encode cleanly under the current ABI
    //       (rederiveRecord throws on any ABI-shape drift — fatal),
    //   (2) the current artifact's pin DIFFERS from the recorded pin — and
    //       a stale PRE-FIX build would REPRODUCE the recorded pin, failing
    //       right here: the gate cannot be run with a pre-fix artifact set.
    // The recorded pins stay truthful history (pre-fix generations on 1301);
    // the REAL post-fix pins are computed in the prediction leg, and the
    // follow-up testnet redeploy + repin registry returns Leg B to strict
    // re-derivation for this generation.
    const gen = name === "SwapERC20"
      ? { from: "pre-SPSEC", to: "SPSEC", reason: "F1 sender-keyed authorization + F3b non-payable entry points" }
      : { from: "pre-SPSEC", to: "SPSEC", reason: "F2 stake-exit interface extension + paymaster passthroughs" };
    console.log(`\n[legB] ${name} — recorded pin is the pre-SPSEC generation; artifact moved (${gen.reason})`);
    const row = await rederiveRecord(rec, derivedFactoryAddress); // encodes recorded args (ABI-shape check)
    if (row.initCodeHashMatch || row.addressMatch) {
      fatal(
        `Leg C [${name}]: the current artifact REPRODUCES the recorded pre-SPSEC pin — ` +
          `the local build is a STALE pre-fix generation (must include the Delynith fixes). ` +
          `Rebuild: cd contracts && forge build`
      );
    }
    if (name === "SwapERC20") {
      legCSwapSpecial.recordedArgsEncodingAccepted = true;
      legCSwapSpecial.pinDiffersFromRecorded = true;
    } else {
      legCPaymasterSpecial.recordedArgsEncodingAccepted = true;
      legCPaymasterSpecial.pinDiffersFromRecorded = true;
    }
    legBRows.push(row);
    console.log(`[legC] recorded args encode cleanly under the current ABI ✓ (no shape drift)`);
    console.log(`[legC] current pin differs from the recorded pre-SPSEC pin ✓ (generation moved; a stale pre-fix build would fail here)`);
    continue;
  }
  const row = await rederiveRecord(rec, derivedFactoryAddress);
  legBRows.push(row);
  const ok = row.initCodeHashMatch && row.addressMatch;
  console.log(
    `[legB] ${row.name.padEnd(20)} initCodeHash ${row.initCodeHashMatch ? "✓" : "✗"}  address ${row.addressMatch ? "✓" : "✗"}` +
      `  (recomputed ${short(row.recomputedAddress)} vs recorded ${short(row.recordedAddress)})`
  );
  if (!ok) {
    fatal(
      `Leg B [${row.name}]: known-answer MISMATCH — ` +
        `initCodeHash ${row.recomputedInitCodeHash} vs ${row.recordedInitCodeHash}, ` +
        `address ${row.recomputedAddress} vs ${row.recordedAddress}. ` +
        `The artifact set or encoding drifted; prediction withheld.`
    );
  }
}

const knownAnswerRows = legBRows.filter(
  (r) =>
    r.name !== "SkiaAccountFactory" &&
    r.name !== "SkiaPaymasterPolicy" &&
    r.name !== "SwapERC20" &&
    r.name !== "SkiaPaymaster"
);
console.log(
  `\n[legB] GATE: ${knownAnswerRows.length}/${knownAnswerRows.length} known-answer matches + Leg C generation proofs (factory v3→v4 · policy v1→v2 · SwapERC20 + SkiaPaymaster pre-SPSEC→SPSEC) ✓`
);

/* -------- Leg D — prediction (only after the gate) ----------------- */

const inputCommitment = keccak256(
  toHex(
    JSON.stringify({
      deployer: topology.deployer,
      treasury: topology.treasury,
      relayer: topology.relayer,
      paymasterSigner: topology.paymasterSigner,
    })
  )
);

const cascade: ResolvedCascade = {
  treasury: topology.treasury,
  relayer: topology.relayer,
  paymasterSigner: topology.paymasterSigner,
  swapERC20: "",
  skiaAccountFactory: "",
  skiaPaymasterPolicy: "",
};

async function predictOne(
  spec: { name: string; artifact: string; saltName: SaltName; args: unknown[] | ((c: ResolvedCascade) => unknown[]) },
  parent: string
): Promise<PredictedRecord> {
  const art = await loadArtifact(spec.artifact);
  const salt = saltFor(spec.saltName);
  const args = typeof spec.args === "function" ? spec.args(cascade) : spec.args;
  const initCode = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args });
  const initCodeHash = keccak256(initCode);
  return {
    name: spec.name,
    artifact: spec.artifact,
    salt,
    saltPreimage: SALT_PREIMAGES[spec.saltName],
    initCodeHash,
    constructorArgs: args,
    predictedAddress: create2Address(parent, salt, initCodeHash),
    deployedVia:
      parent === UNIVERSAL_PROXY_ADDRESS
        ? `universal proxy ${UNIVERSAL_PROXY_ADDRESS}`
        : `SkiaFactory@${parent}`,
  };
}

console.log(`\n── Leg D — Unichain mainnet (130) prediction from the NEW topology`);

const factoryRec = await predictOne(
  { name: "SkiaFactory", artifact: "SkiaFactory", saltName: "SkiaFactory", args: [topology.deployer] },
  UNIVERSAL_PROXY_ADDRESS
);
console.log(`[predict] ${factoryRec.name.padEnd(20)} ${factoryRec.predictedAddress}  (owner = deployer ${short(topology.deployer)})`);

const swapRec = await predictOne(MAINNET_SPECS.swapERC20, factoryRec.predictedAddress);
cascade.swapERC20 = swapRec.predictedAddress;
console.log(`[predict] ${swapRec.name.padEnd(20)} ${swapRec.predictedAddress}  (feeWallet = treasury ${short(topology.treasury)})`);

const accountFactoryRec = await predictOne(MAINNET_SPECS.skiaAccountFactory, factoryRec.predictedAddress);
accountFactoryRec.firstDeployment = true;
cascade.skiaAccountFactory = accountFactoryRec.predictedAddress;
console.log(`[predict] ${accountFactoryRec.name.padEnd(20)} ${accountFactoryRec.predictedAddress}  (entryPoint + defaultMaker = relayer ${short(topology.relayer)})`);

const policyRec = await predictOne(MAINNET_SPECS.skiaPaymasterPolicy, factoryRec.predictedAddress);
cascade.skiaPaymasterPolicy = policyRec.predictedAddress;
console.log(
  `[predict] ${policyRec.name.padEnd(20)} ${policyRec.predictedAddress}  (settlement = SwapERC20 ${short(cascade.swapERC20)}, accountFactory = ${short(cascade.skiaAccountFactory)})`
);

const paymasterRec = await predictOne(MAINNET_SPECS.skiaPaymaster, factoryRec.predictedAddress);
console.log(`[predict] ${paymasterRec.name.padEnd(20)} ${paymasterRec.predictedAddress}  (verifyingSigner ${short(topology.paymasterSigner)}, policy ${short(policyRec.predictedAddress)})`);

/* -------- Emit ------------------------------------------------------ */

const predictedJson = {
  status: "predicted — NOT deployed (SP-01 offline simulation; no RPC, no keys)",
  network: "unichain-mainnet",
  chainId: 130,
  simulatedAt: new Date().toISOString(),
  rpc: null,
  explorer: null,
  deploymentPath:
    'universal proxy 0x4e59b44847b379578588920cA78FbF26c0B4956C → SkiaFactory (CREATE2, salt keccak("skia.factory.v1")) → contracts (fixed salts); ERC-4337 stack binds to the canonical EntryPoint v0.7 singleton',
  inputCommitment,
  topology: {
    deployer: {
      address: topology.deployer,
      role: "SkiaFactory owner (ctor arg — enters factory initCode)",
      keyCustody: "offline; encrypted keystore; recovery-material specifics held operator-side (not recorded here); key never enters scripts",
    },
    treasury: {
      address: topology.treasury,
      role: "SwapERC20 feeWallet (ctor arg — enters SwapERC20 initCode; fee wiring from block 1)",
    },
    relayer: {
      address: topology.relayer,
      role: "SkiaAccountFactory defaultMaker (ctor arg — boot-default session maker)",
    },
    paymasterSigner: {
      address: topology.paymasterSigner,
      role: "SkiaPaymaster verifyingSigner (ctor arg — off-chain sponsorship ticket signing)",
    },
    sponsor: {
      address: topology.sponsor,
      role: "operational only — funds the paymaster deposit + stake post-deploy; NOT in any initCode",
    },
    entryPoint: {
      address: CANONICAL_ENTRY_POINT_V7,
      role: "canonical eth-infinitism EntryPoint v0.7 singleton — pre-audited, never deployed by Skia",
    },
  },
  deterministic: {
    proxy: {
      address: UNIVERSAL_PROXY_ADDRESS,
      kind: "arachnid/deterministic-deployment-proxy (keyless one-time signer)",
      runtimeCodeSha3: proxyRuntimeSha3,
      signer: proof.signer,
      nonce: Number(proof.nonce),
      preexisting:
        "TBD — SP-07 probe: eth_getCode at the proxy must byte-match the canonical runtime; if absent, fund the one-time signer and broadcast the canonical pre-signed tx (deploy script handles this)",
    },
    factory: { ...factoryRec },
  },
  contracts: {
    SwapERC20: swapRec,
    SkiaAccountFactory: accountFactoryRec,
    SkiaPaymasterPolicy: policyRec,
    SkiaPaymaster: paymasterRec,
  },
  excluded: {
    MockUSDC: "testnet-only faucet mock — deliberately not in the mainnet predicted set",
    MockDAI: "testnet-only faucet mock — deliberately not in the mainnet predicted set",
  },
  verification: {
    legA_proxyProof: {
      pass: true,
      signerRecovered: proof.signer,
      createdAddress: proof.createdAddress,
      runtimeCodeSha3: proxyRuntimeSha3,
      matchesKnownAnswerRegistryPin: true,
    },
    legB_knownAnswerTest: {
      pass: true,
      source: legBSourceLabel,
      checked: knownAnswerRows.length,
      mismatches: 0,
      perContract: knownAnswerRows.map((r) => ({
        name: r.name,
        initCodeHashMatch: r.initCodeHashMatch,
        addressMatch: r.addressMatch,
      })),
      purpose:
        "current artifacts + recorded args re-derive recorded on-chain results — proves artifact reproducibility, ABI encoding, salt derivation and CREATE2 math before the new-args prediction is trusted",
    },
    legC_accountFactoryGeneration: {
      pass: true,
      ...legCSpecial,
      implication:
        "SkiaAccountFactory pin (skia.accountfactory.v4) has NO on-chain precedent — the 130 broadcast is the first v4 deployment. The v4 bytecode moved again 2026-12-28 (F6: the embedded SkiaAccount creationCode now carries the session-lane authority-row refusal) — same first-broadcast posture; stale-build detection beyond not-v3 rests on the branch artifact-hash pinning + the deploy script's computed==actual assertion",
    },
    legC_policyGeneration: {
      pass: true,
      ...legCPolicySpecial,
      implication:
        "SkiaDefaultPolicy pin (skia.paymasterpolicy.v1 salt, v2 ctor (settlement, accountFactory)) has NO on-chain precedent — SPSEC F3: the 130 broadcast is the first v2 deployment; the deploy script's computed==actual assertion is the backstop",
    },
    legC_swapGeneration: {
      pass: true,
      ...legCSwapSpecial,
      implication:
        "SwapERC20 pin generation moved TWICE on top of the recorded pin (SPSEC F1/F3b, then the 2026-12-28 F4 wave: vendored audited SafeTransferLib.trySafeTransferFrom) with NO on-chain precedent for either — the 130 broadcast (and the follow-up 1301 redeploy + repin registry) is the first F4-generation deployment. Gate property: a build of the RECORDED generation reproduces the recorded pin and FAILS; post-recorded generations (SPSEC included) pass this gate, so the SPSEC-vs-F4 distinction rests on the branch artifact-hash pinning + the deploy-time computed==actual assertion",
    },
    legC_paymasterGeneration: {
      pass: true,
      ...legCPaymasterSpecial,
      implication:
        "SkiaPaymaster pin generation moved (SPSEC F2) with NO on-chain precedent yet — the 130 broadcast (and the follow-up 1301 redeploy + repin registry) is the first SPSEC-generation deployment; a stale pre-fix build FAILS this gate (it would reproduce the recorded pin)",
    },
    gate: "prediction emitted only after legs A–C passed in the same run",
  },
  notes: [
    "Addresses are a pure function of (proxy, salts, artifacts, topology args). Changing ANY input moves the set — re-run scripts/predict-create2.ts, never hand-edit this file.",
    "Salt preimages unchanged: skia.factory.v1, skia.swaperc20.v4.v1, skia.accountfactory.v4, skia.paymasterpolicy.v1, skia.paymaster.v2.",
    "SPSEC (2026-12-18 private disclosure, Delynith Security): this predicted set is generated from the POST-FIX artifact generation — SwapERC20 with the sender-keyed authorization (F1) + non-payable entry points (F3b), SkiaDefaultPolicy v2 ctor (settlement, accountFactory) with the lane-3 registry + selector allowlist (F3), SkiaAccountFactory with the createdAccount registry (F3), and the completed paymaster stake lifecycle (F2). The pre-fix generation is dead: the Leg C policy proof rejects the recorded v1 pin against any stale build. 2026-12-28 F4 wave: this set is generated from the F4 artifact generation (vendored audited SafeTransferLib settlement transfers + session-lane authority-row refusal) — the SPSEC-generation pins are dead too; the SwapERC20/SkiaAccountFactory entries above are F4-generation.",
    "MockUSDC / MockDAI excluded (testnet-only faucet mocks). The deploy script's contractSpecs() is network-scoped since the SP-07 mock filter: mainnet-classified networks (name contains 'mainnet' or chainId 130) exclude mock-only specs automatically, and the deployed set is asserted against this manifest before any faucet or registry write (deploy-script gate c — the legC v4 backstop).",
    "Universal proxy presence on 130 is an SP-07 probe item (P10); if absent, the deploy script funds the one-time signer and broadcasts the canonical pre-signed tx — but on mainnet that path now requires explicit confirmation (--deploy-universal-proxy).",
    "SP-07 remains the chain-130 config gate: RPC choice (Pocket vs native), real USDC/WETH pins, parity probe, NETWORKS entry.",
    "Wording discipline: 'contracts deployed', never 'service live'; caps in force; no user funds. Audit disclosure: Skia derives components from previously audited upstream implementations of AirSwap and eth-infinitism account abstraction. Skia-specific modifications, their integration and the resulting deployed system have not yet received an independent security audit. Execution lane stays gated behind Gate B (SP-03 landed; SP-02 durable state, SP-04, MG1-8, SP-08, real signature auth outstanding).",
    "inputCommitment = keccak256 of the topology argument set — pin this alongside the predicted set; the same commitment must reproduce the same addresses.",
  ],
};

if (verifyOnly) {
  console.log(`\n[sp01] --verify-only: verification gate PASSED — no prediction emitted.`);
  process.exit(0);
}

const outPath = resolve(ROOT, outPathArg);
await writeFile(outPath, JSON.stringify(predictedJson, null, 2) + "\n", "utf8");

console.log(`\n[sp01] SP-01 SIMULATION COMPLETE — verification gate passed (Leg A ✓ · Leg B ${knownAnswerRows.length}/${knownAnswerRows.length} ✓ · Leg C ✓✓)`);
console.log(`[sp01] predicted address set (chain 130):`);
console.log(`[sp01]   universal proxy      ${UNIVERSAL_PROXY_ADDRESS}  (canonical, chain-invariant)`);
console.log(`[sp01]   SkiaFactory          ${factoryRec.predictedAddress}`);
console.log(`[sp01]   SwapERC20            ${swapRec.predictedAddress}`);
console.log(`[sp01]   SkiaAccountFactory   ${accountFactoryRec.predictedAddress}  (FIRST v4-generation deployment)`);
console.log(`[sp01]   SkiaPaymasterPolicy  ${policyRec.predictedAddress}`);
console.log(`[sp01]   SkiaPaymaster        ${paymasterRec.predictedAddress}`);
console.log(`[sp01]   EntryPoint v0.7      ${CANONICAL_ENTRY_POINT_V7}  (canonical singleton, not ours)`);
console.log(`[sp01] wrote ${outPathArg} — status "predicted — NOT deployed"`);
