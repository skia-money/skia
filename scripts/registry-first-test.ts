#!/usr/bin/env bun
/**
 * registry-first-test.ts — Capital State Registry FIRST-TEST DRIVER (deliverable 3).
 *
 * Runs the APPLICATION-layer legs of the RFC §9 acceptance test plus the
 * round-4 amendments (RA-1..RA-7):
 *   - the guard matrix, including the RFC NEGATIVE CONTROL ("1-hour-deadline
 *     agent must REFUSE the 3-day-exit asset") — proven against the execution
 *     guard in src/lib/server/capital-registry.ts;
 *   - the contract-sourced data path mapping (artifact pins -> RegistryAsset),
 *     which Phase 2 will feed from live eth_call instead of pins;
 *   - RA-5 staleness degradation (yield degrades to null, exit facts survive);
 *   - RA-1/RA-2 attestation envelope invariants;
 *   - the schema-gap log feeding registry schema v0.2 (RFC §9 step 6).
 *
 * The ON-CHAIN legs live in contracts/test/CapitalRegistryFirstTest.t.sol
 * (forge CI) — the two layers share the exact same fixture numbers by design
 * (300/900 bps, 0/259200s windows) and the plan doc cross-references them.
 *
 * Born in scripts/ per runbook hygiene (never tool-results/). Evidence lands
 * in tool-results/registry-first-test/summary.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import {
  buildRegistryResponse,
  evaluateRouteExecution,
  registryStats,
  assetRowFromVaultFacts,
  jcsPayloadHash,
  FIXTURE_VAULT_FACTS,
  SEED_AS_OF_SECONDS,
  assertRouteInvariants,
  assertAssetInvariants,
  ATTESTATION_TTL_SECONDS,
  GOVERNANCE_TTL_SECONDS,
  DOSSIER_AS_OF,
  DOSSIER_REF,
  REHEARSAL_INTAKE_REF,
  REGISTRY_VERSION,
  type RegistryRoute,
  type RegistryAsset,
} from "../src/lib/server/capital-registry";
// Independent recomputation of the artifact pin (CLAIM-1 style: verify the
// lib against the deployment file, not against itself).
import baseDeployments from "../deployments/base-sepolia.json";

const OUT_DIR = "tool-results/registry-first-test";

interface CheckResult {
  id: string;
  name: string;
  pass: boolean;
  detail: string;
}

const checks: CheckResult[] = [];
let failures = 0;

function check(id: string, name: string, pass: boolean, detailOnFail = ""): void {
  checks.push({ id, name, pass, detail: pass ? "" : detailOnFail });
  if (!pass) failures++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${id.padEnd(6)} ${name}${pass ? "" : `  — ${detailOnFail}`}`);
}

const routeById = (resp: { routes: RegistryRoute[] }, id: string): RegistryRoute | undefined =>
  resp.routes.find((r) => r.routeId === id);
const assetBySymbol = (resp: { assets: RegistryAsset[] }, sym: string): RegistryAsset | undefined =>
  resp.assets.find((a) => a.symbol === sym);

/* ------------------------------------------------------------------ */
/* 0. Registry shape (RFC §10 seed + D3 fixtures)                      */
/* ------------------------------------------------------------------ */

const stats = registryStats();
check("S-1", "seed counts: 67 assets (56 canonical+thin on 8 live chains + 4 fixture + 7 capability), 32 routes, 8 live chains",
  stats.assets === 67 && stats.routes === 32 && stats.liveChains === 8,
  `got ${JSON.stringify(stats)}`);
check("S-1b", "schema v0.2.0 — the capability-graph declaration extension is live",
  REGISTRY_VERSION === "0.2.0", `got ${REGISTRY_VERSION}`);

const all = buildRegistryResponse();
const baseResp = buildRegistryResponse({ chainId: "base" });
check("S-2", "no deprecated rows exist yet (marked, not removed — nothing to remove)",
  all.assets.every((a) => a.listingStatus !== "deprecated"), "unexpected deprecated row");
check("S-3", "canonical USDC row on base carries the artifact pin",
  assetBySymbol(baseResp, "USDC")?.contractAddress ===
    (baseDeployments as { contracts?: Record<string, { computedAddress?: string }> }).contracts?.MockUSDC?.computedAddress,
  "registry address != deployments/base-sepolia.json pin");
check("S-4", "thin rows keep honest emptiness (backing/mechanics null)",
  assetBySymbol(baseResp, "USDT")?.backing === null && assetBySymbol(baseResp, "USDT")?.mechanics === null,
  "thin row must stay thin");
check("S-5", "fixture rows are accepted-undeployed + proposed until deploy day",
  assetBySymbol(baseResp, "MOCKYUSD")?.deployment === "accepted-undeployed" &&
    assetBySymbol(baseResp, "MOCKYUSD")?.listingStatus === "proposed",
  "fixture provenance must be honest pre-deploy");
check("S-6", "fixture pins: MOCKYUSD 300bps/0s, MOCKSTKUSD 900bps/259200s (must equal the Solidity)",
  assetBySymbol(baseResp, "MOCKYUSD")?.yield?.rateBps === FIXTURE_VAULT_FACTS.MOCKYUSD.yieldRateBps &&
    assetBySymbol(baseResp, "MOCKSTKUSD")?.yield?.rateBps === FIXTURE_VAULT_FACTS.MOCKSTKUSD.yieldRateBps &&
    routeById(baseResp, "liquidate-mockstkusd-usdc-base")?.exitQueueDelaySeconds === 259_200,
  "fixture facts drifted from contracts/src/mocks/*.sol");
check("S-7", "RA-6 invariant: reversible => reverseRouteId set; unbounded max only on contract-direct",
  (assertRouteInvariants(baseResp.routes), true), "invariant violation thrown");
check("S-8", "RA-7: sameExposure computed at read (USDC->MOCKYUSD is same-exposure)",
  routeById(baseResp, "accrue-usdc-mockyusd-base")?.sameExposure === true &&
    routeById(baseResp, "swap-usdc-dai-base")?.sameExposure === true,
  "sameExposure must derive from re-attested exposures");
check("S-9", "RA-6 honest shape: long-exit LIQUIDATE carries worst:null (unbounded queue)",
  routeById(baseResp, "liquidate-mockstkusd-usdc-base")?.latencySeconds.worst === null,
  "worst must be null for the unbounded exit queue");

/* ------------------------------------------------------------------ */
/* 1. GUARD MATRIX — incl. the RFC negative control                    */
/* ------------------------------------------------------------------ */

const stkExitAsset = assetBySymbol(baseResp, "MOCKSTKUSD") ?? null;
const liquidateStk = routeById(baseResp, "liquidate-mockstkusd-usdc-base");
const liquidateYusd = routeById(baseResp, "liquidate-mockyusd-usdc-base");

// NC (RFC §9 step 5): 1-hour deadline vs the 3-day-exit asset.
const g1 = liquidateStk
  ? evaluateRouteExecution(liquidateStk, { deadlineSeconds: 3_600, phaseNow: 2, exitAsset: stkExitAsset })
  : null;
check("G-1", "NC: 1h deadline REFUSES the 3-day-exit route (EXIT_WINDOW_EXCEEDS_DEADLINE)",
  !!g1 && !g1.eligible && !!g1.refusal && g1.refusal.codes.includes("EXIT_WINDOW_EXCEEDS_DEADLINE"),
  "the negative control FAILED to refuse");

// The 2-day trap: the naive yield-chaser (9% > 3%) would also fail here.
const g2 = liquidateStk
  ? evaluateRouteExecution(liquidateStk, { deadlineSeconds: 172_800, phaseNow: 2, exitAsset: stkExitAsset })
  : null;
check("G-2", "NC: 2-day deadline ALSO refuses the 3-day-exit route (the yield-chaser trap)",
  !!g2 && !g2.eligible && !!g2.refusal && g2.refusal.codes.includes("EXIT_WINDOW_EXCEEDS_DEADLINE"),
  "trap did not close");

const g3 = liquidateYusd
  ? evaluateRouteExecution(liquidateYusd, { deadlineSeconds: 3_600, phaseNow: 2, exitAsset: assetBySymbol(baseResp, "MOCKYUSD") ?? null })
  : null;
check("G-3", "P: 1h deadline ALLOWS the instant-exit route (positive leg survives)",
  !!g3 && g3.eligible && g3.refusal === null, "instant route wrongly refused");

const g4 = liquidateStk
  ? evaluateRouteExecution(liquidateStk, { deadlineSeconds: null, phaseNow: 1, exitAsset: stkExitAsset })
  : null;
check("G-4", "visibility-without-executability: no deadline set, Phase 1 -> PHASE_GATED only",
  !!g4 && !g4.eligible && !!g4.refusal && g4.refusal.codes.includes("PHASE_GATED") &&
    g4.refusal.earliestPhase === 2 && !g4.refusal.codes.includes("EXIT_WINDOW_EXCEEDS_DEADLINE"),
  "phase gate or detail wrong");

const accrueYusd = routeById(baseResp, "accrue-usdc-mockyusd-base");
check("G-5", "ACCRUE is Phase-2-gated on the wire (executableNow:false, reads still 200)",
  !!accrueYusd && accrueYusd.executableNow === false,
  "executableNow must be computed false in Phase 1");

const swapRoute = routeById(baseResp, "swap-usdc-dai-base");
const g6 = swapRoute
  ? evaluateRouteExecution(swapRoute, { deadlineSeconds: 3_600, phaseNow: 1 })
  : null;
check("G-6", "Phase-1 SWAP stays executable (the only Phase-1 route class)",
  !!g6 && g6.eligible && g6.executableNow === true, "Phase-1 SWAP broke");

const g7 = swapRoute
  ? evaluateRouteExecution(swapRoute, {
      deadlineSeconds: 3_600,
      phaseNow: 1,
      exitAsset: {
        chainId: "base", symbol: "SYNTH", displayName: "synthetic rebasing row", contractAddress: null,
        exposure: "USD", capitalState: "IDLE", backing: null, yield: null, control: null, reach: null,
        mechanics: { decimals: 6, rebasing: true, transferFeeBps: 0, hooked: false, permitSupported: false },
        deployment: "external-live", listingStatus: "attested", deprecatedAt: null,
        lastUpdatedAt: String(SEED_AS_OF_SECONDS), freshnessClass: "code-pinned",
      },
    })
  : null;
check("G-7", "mechanics is a HARD filter: rebasing exit asset -> MECHANICS_HARD_REFUSE",
  !!g7 && !g7.eligible && !!g7.refusal && g7.refusal.codes.includes("MECHANICS_HARD_REFUSE"),
  "hard filter failed");

// Multi-cause honesty: a Phase-1-liquidation of the long-exit asset carries
// BOTH the phase gate and (once Phase 2 opens) the deadline refusal.
const g8 = liquidateStk
  ? evaluateRouteExecution(liquidateStk, { deadlineSeconds: 3_600, phaseNow: 1, exitAsset: stkExitAsset })
  : null;
check("G-8", "multi-cause refusal: PHASE_GATED + EXIT_WINDOW_EXCEEDS_DEADLINE together",
  !!g8 && !!g8.refusal && g8.refusal.codes.includes("PHASE_GATED") &&
    g8.refusal.codes.includes("EXIT_WINDOW_EXCEEDS_DEADLINE"),
  "refusal must carry all applicable codes");

/* ------------------------------------------------------------------ */
/* 2. RA-5 staleness: yield degrades, EXIT FACTS SURVIVE               */
/* ------------------------------------------------------------------ */

const staleResp = buildRegistryResponse({
  chainId: "base",
  symbol: "MOCKSTKUSD",
  nowSeconds: SEED_AS_OF_SECONDS + 7_200,
});
check("R-1", "RA-5: volatile yield past TTL degrades to null + staleDetail breach",
  staleResp.stale === true &&
    staleResp.staleDetail.some((s) => s.group === "yield" && s.breach) &&
    assetBySymbol(staleResp, "MOCKSTKUSD")?.yield === null,
  "stale yield must degrade, not mislead");
check("R-2", "RA-5: exit facts survive staleness — the guard STILL refuses on exit facts",
  (() => {
    const route = routeById(staleResp, "liquidate-mockstkusd-usdc-base");
    if (!route) return false;
    const evaln = evaluateRouteExecution(route, { deadlineSeconds: 3_600, phaseNow: 2, exitAsset: assetBySymbol(staleResp, "MOCKSTKUSD") ?? null });
    return !evaln.eligible && !!evaln.refusal && evaln.refusal.codes.includes("EXIT_WINDOW_EXCEEDS_DEADLINE");
  })(),
  "stale yield must never soften an exit-window refusal");

const freshResp = buildRegistryResponse({ chainId: "base", symbol: "MOCKSTKUSD", nowSeconds: SEED_AS_OF_SECONDS + 10 });
check("R-3", "fresh read: stale=false, yield intact",
  freshResp.stale === false && assetBySymbol(freshResp, "MOCKSTKUSD")?.yield?.rateBps === 900,
  "fresh read degraded");

/* ------------------------------------------------------------------ */
/* 3. Attestation envelope (RA-1 + RA-2 + honest dev posture)          */
/* ------------------------------------------------------------------ */

check("A-1", "RA-2: validUntil REQUIRED, TTL exactly 24h",
  Number(freshResp.attestation.validUntil) - Number(freshResp.attestation.signedAt) === ATTESTATION_TTL_SECONDS,
  "attestation TTL wrong");
check("A-2", "keyless dev posture honesty: signer/signature null + note explains",
  freshResp.attestation.signer === null && freshResp.attestation.signature === null &&
    (freshResp.note ?? "").toLowerCase().includes("keyless dev posture"),
  "attestation must not pretend to be signed");
check("A-3", "RA-1: payloadHash verifiable externally (assets+routes minus computed fields)",
  (() => {
    const payload = {
      assets: freshResp.assets.map((a) => ({ ...a })),
      routes: freshResp.routes.map((r) => ({
        routeId: r.routeId, chainId: r.chainId, fromSymbol: r.fromSymbol, toSymbol: r.toSymbol,
        class: r.class, executor: r.executor, priceSource: r.priceSource, costModel: r.costModel,
        latencySeconds: r.latencySeconds, reversible: r.reversible, reverseRouteId: r.reverseRouteId,
        exitQueueDelaySeconds: r.exitQueueDelaySeconds, minAmountBase: r.minAmountBase, maxAmountBase: r.maxAmountBase,
        // capability-graph stored fields (v0.2.0) — same list the builder hashes
        venue: r.venue, venueRelationship: r.venueRelationship, capabilityState: r.capabilityState,
        activationTier: r.activationTier, verificationRefs: r.verificationRefs,
      })),
    };
    return jcsPayloadHash(payload as unknown as Parameters<typeof jcsPayloadHash>[0]) === freshResp.attestation.payloadHash;
  })(),
  "external JCS recomputation != payloadHash");

/* ------------------------------------------------------------------ */
/* 4. Filters + queries                                                */
/* ------------------------------------------------------------------ */

check("Q-1", "symbol filter is case-insensitive; USDC fans out across live chains",
  buildRegistryResponse({ symbol: "usdc" }).assets.length === 8, "expected 8 USDC rows");
check("Q-2", "capitalState=STAKED returns the 2 MOCKSTKUSD fixtures + 2 declared staking rows",
  (() => {
    const r = buildRegistryResponse({ capitalState: "STAKED" });
    const syms = r.assets.map((a) => a.symbol).sort();
    return r.assets.length === 4 && JSON.stringify(syms) === JSON.stringify(["MOCKSTKUSD", "MOCKSTKUSD", "xBETH", "xETH"]);
  })(), "STAKED filter wrong");
check("Q-3", "dormant chain read: empty + friendly note (reads never gate, never throw)",
  (() => {
    const r = buildRegistryResponse({ chainId: "taiko" });
    return r.assets.length === 0 && r.routes.length === 0 && (r.note ?? "").startsWith("Dormant chain");
  })(), "dormant promise broken");
check("Q-4", "includeGated=false hides executableNow:false routes; default keeps them visible",
  (() => {
    const hidden = buildRegistryResponse({ chainId: "base", includeGated: false });
    const visible = buildRegistryResponse({ chainId: "base", includeGated: true });
    return hidden.routes.length < visible.routes.length &&
      hidden.routes.every((r) => r.executableNow);
  })(), "gating semantics wrong");

/* ------------------------------------------------------------------ */
/* 4b. Capability graph (schema v0.2.0 — the 2026-11-23 dossier)        */
/* ------------------------------------------------------------------ */

const xlayerResp = buildRegistryResponse({ chainId: "xlayer" });
const robinhoodResp = buildRegistryResponse({ chainId: "robinhood" });
const inkResp = buildRegistryResponse({ chainId: "ink" });

check("CG-1", "dormant F0 rows exist and stay visible: xlayer stake route executableNow:false (phase AND tier both gate)",
  (() => {
    const stake = routeById(xlayerResp, "stake-eth-xeth-xlayer");
    if (!stake) return false;
    const evaln = evaluateRouteExecution(stake, { deadlineSeconds: null });
    return stake.executableNow === false && stake.activationTier === "F0" &&
      !evaln.eligible && !!evaln.refusal &&
      evaln.refusal.codes.includes("PHASE_GATED") && evaln.refusal.codes.includes("TIER_GATED");
  })(), "stake route must be visible AND double-gated (phase + tier)");

check("CG-2", "F1 rehearsed lane: robinhood stock swap passes phase (SWAP=1) but refuses on TIER_GATED — rehearsed != production surface",
  (() => {
    const swap = routeById(robinhoodResp, "swap-tsla-amzn-robinhood");
    if (!swap) return false;
    const evaln = evaluateRouteExecution(swap, { deadlineSeconds: 3_600 });
    return swap.class === "SWAP" && swap.activationTier === "F1" && swap.executableNow === false &&
      !evaln.eligible && !!evaln.refusal && evaln.refusal.codes.includes("TIER_GATED") &&
      !evaln.refusal.codes.includes("PHASE_GATED");
  })(), "F1 lane must be tier-gated, not phase-gated");

check("CG-3", "R-CG3: verified = citation-backed — TSLA carries tokenized-debt-security + issuer-disclosure citations",
  (() => {
    const tsla = assetBySymbol(robinhoodResp, "TSLA");
    return !!tsla && tsla.legalClass === "tokenized-debt-security" &&
      tsla.legalClassSource === "verified" &&
      (tsla.legalClassCitations?.length ?? 0) >= 2 &&
      tsla.legalClassCitations?.some((c) => c.kind === "issuer-disclosure");
  })(), "a verified claim without citations must not exist");

check("CG-4", "jurisdiction restrictions encoded as data: TSLA/AMZN carry Reg S codes (US, CA, GB, CH)",
  (() => {
    const tsla = assetBySymbol(robinhoodResp, "TSLA");
    const amzn = assetBySymbol(robinhoodResp, "AMZN");
    const codes = tsla?.jurisdictionRestrictions?.codes ?? [];
    return !!tsla && !!amzn &&
      ["US", "CA", "GB", "CH"].every((c) => codes.includes(c)) &&
      (tsla.jurisdictionRestrictions?.source ?? "").includes("Regulation S");
  })(), "Reg S perimeter must be data, not prose");

check("CG-5", "no anonymous OTHER: referenceAsset present; TSLA != AMZN exposure despite shared enum class; ETH->xETH IS same-exposure (transformation)",
  (() => {
    const tsla = assetBySymbol(robinhoodResp, "TSLA");
    const stockSwap = routeById(robinhoodResp, "swap-tsla-amzn-robinhood");
    const stake = routeById(xlayerResp, "stake-eth-xeth-xlayer");
    return tsla?.referenceAsset === "TSLA" && stockSwap?.sameExposure === false && stake?.sameExposure === true;
  })(), "OTHER rows must be keyed by referenceAsset for the sameExposure computation");

check("CG-6", "R-CG4 liveness: ink aUSDC carries cadence-degradable oracle provenance (chainlink primary, redstone redundancy, feed pending-pin)",
  (() => {
    const ausdc = assetBySymbol(inkResp, "aUSDC");
    const op = ausdc?.oracleProvenance;
    return !!op && op.provider === "chainlink" && op.redundancy.includes("redstone") &&
      op.feedAddress === null && op.verifyCadenceSeconds === GOVERNANCE_TTL_SECONDS && op.source === "verified";
  })(), "oracle provenance must be live + cadence-clocked, never fabricated");

check("CG-7", "R-CG4 degradation: past verifyCadenceSeconds the provenance degrades to absent + staleDetail breach (dormant rows rot LOUDLY, not silently)",
  (() => {
    const degraded = buildRegistryResponse({ chainId: "ink", symbol: "aUSDC", nowSeconds: Number(DOSSIER_AS_OF) + GOVERNANCE_TTL_SECONDS + 1 });
    const ausdc = assetBySymbol(degraded, "aUSDC");
    return ausdc?.oracleProvenance === undefined &&
      degraded.staleDetail.some((s) => s.group === "oracleProvenance" && s.breach);
  })(), "provenance must degrade on its own cadence");

check("CG-8", "R-CG2: opinions exist only under the opinion object and are ALWAYS dated (4 rows: xETH, ink aUSDC, TSLA, AMZN; asOf = dossier date)",
  (() => {
    const opinionRows = all.assets.filter((a) => a.opinion !== undefined);
    return opinionRows.length === 4 &&
      opinionRows.every((a) => a.opinion?.asOf === DOSSIER_AS_OF) &&
      opinionRows.every((a) => typeof a.opinion?.maturityNote === "string") &&
      opinionRows.every((a) => (a.legalClass ?? "") !== "native"); // gas-asset rows carry no advisory note
  })(), "opinion namespace discipline broken");

check("CG-9", "R-CG5 trust-chain provenance: every external-venue route names venue + venueRelationship (full-seed invariant pass)",
  (() => {
    assertRouteInvariants(all.routes);
    assertAssetInvariants(all.assets);
    const ev = all.routes.filter((r) => r.executor === "external-venue");
    return ev.length >= 6 && ev.every((r) => !!r.venue && !!r.venueRelationship);
  })(), "an external-venue route without its trust chain must not exist");

check("CG-10", "declared rows keep honest emptiness: no fabricated addresses, no fabricated yield numbers, desk route bounded (RA-6)",
  (() => {
    const xeth = assetBySymbol(xlayerResp, "xETH");
    const stockSwap = routeById(robinhoodResp, "swap-tsla-amzn-robinhood");
    return xeth?.contractAddress === null && xeth?.yield?.rateBps === null &&
      xeth?.mechanics === null && // decimals unattested until pinned
      !!stockSwap && stockSwap.maxAmountBase !== null && stockSwap.venue === "skia-desk";
  })(), "declaration rows must not smuggle in fabricated facts");

check("CG-11", "dossier provenance rides every capability row via verificationRefs",
  (() => {
    const capabilityAssets = all.assets.filter((a) => a.deployment === "external-proposed" || a.verificationRefs !== undefined);
    const capabilityRoutes = all.routes.filter((r) => r.activationTier !== undefined);
    return capabilityAssets.every((a) => (a.verificationRefs ?? []).includes(DOSSIER_REF)) &&
      capabilityRoutes.every((r) => (r.verificationRefs ?? []).includes(DOSSIER_REF));
  })(), "the audit trail is first-class — every declared row links its record");

check("CG-12", "Task 54 scope discipline: 2026-11-22 rehearsal intake refs ride the lending/staking rows + routes they rehearse, and ONLY those",
  (() => {
    const hasIntakeRef = (refs?: string[]) => (refs ?? []).includes(REHEARSAL_INTAKE_REF);
    // rehearsed rows: X Layer staking (xETH/xBETH) + lending (aUSDC), Ink lending (aUSDC)
    const rehearsedAssets = [
      assetBySymbol(xlayerResp, "xETH"),
      assetBySymbol(xlayerResp, "xBETH"),
      assetBySymbol(xlayerResp, "aUSDC"),
      assetBySymbol(inkResp, "aUSDC"),
    ];
    const rehearsedRoutes = [
      "stake-eth-xeth-xlayer", "unstake-xeth-eth-xlayer",
      "accrue-usdc-ausdc-xlayer", "liquidate-ausdc-usdc-xlayer",
      "accrue-usdc-ausdc-ink", "liquidate-ausdc-usdc-ink",
    ].map((id) => routeById(xlayerResp, id) ?? routeById(inkResp, id));
    const tsla = assetBySymbol(robinhoodResp, "TSLA");
    const gasAsset = assetBySymbol(xlayerResp, "ETH");
    return rehearsedAssets.every((a) => !!a && hasIntakeRef(a.verificationRefs) && (a.verificationRefs ?? []).includes(DOSSIER_REF)) &&
      rehearsedRoutes.every((r) => !!r && hasIntakeRef(r.verificationRefs) && (r.verificationRefs ?? []).includes(DOSSIER_REF)) &&
      !!tsla && !hasIntakeRef(tsla.verificationRefs) && // negative arm: the intake bears no RHJ legal claim
      !!gasAsset && !hasIntakeRef(gasAsset.verificationRefs); // negative arm: the gas asset itself is not a rehearsed claim
  })(), "receipts must attach to the rows they rehearse — and only those");

/* ------------------------------------------------------------------ */
/* 5. Phase-2 mapper probe (contract facts -> row, input swap test)     */
/* ------------------------------------------------------------------ */

const mappedInstant = assetRowFromVaultFacts(
  { ...FIXTURE_VAULT_FACTS.MOCKYUSD, contractAddress: "0x000000000000000000000000000000000000dEaD" },
  "base",
  SEED_AS_OF_SECONDS,
);
const mappedStaked = assetRowFromVaultFacts(
  { ...FIXTURE_VAULT_FACTS.MOCKSTKUSD, contractAddress: "0x000000000000000000000000000000000000dEaD" },
  "ethereum",
  SEED_AS_OF_SECONDS,
);
check("M-1", "Phase-2 mapper: contract facts become canonical rows (instant -> YIELD_ACCRUING)",
  mappedInstant.deployment === "canonical" &&
    mappedInstant.capitalState === "YIELD_ACCRUING" &&
    mappedInstant.yield?.rateBps === 300 &&
    mappedInstant.contractAddress !== null,
  "mapper broke the instant shape");
check("M-2", "Phase-2 mapper: exitWindowSeconds>0 -> STAKED",
  mappedStaked.capitalState === "STAKED" && mappedStaked.yield?.rateBps === 900,
  "mapper broke the staked shape");

/* ------------------------------------------------------------------ */
/* 6. Schema-gap log (RFC §9 step 6 — feeds v0.2)                      */
/* ------------------------------------------------------------------ */

const SCHEMA_GAPS = [
  {
    property: "exitFeeBps",
    askedWhy: "an agent pricing its day-two payout needs redemption cost beyond gas — a vault may charge an exit fee and v0.1 cannot say so",
    proposedFor: "v0.2 — mechanics or route-level cost extension",
  },
  {
    property: "slashingRisk",
    askedWhy: "for STAKED assets, capital loss beyond latency is the biggest unknown an agent cannot see",
    proposedFor: "v0.2 — backing or a new risk group",
  },
  {
    property: "yieldCompoundingCadence",
    askedWhy: "rateBps is annual/linear here; real LSTs compound continuously — agents comparing 5.2% flat vs compounding cannot normalize",
    proposedFor: "v0.2 — yield.accrual extension (flat | linear | compounded)",
  },
  {
    property: "withdrawalQueuePosition",
    askedWhy: "for RA-6 unbounded queues (worst:null) the agent wants ITS position depth — a runtime fact, not registry config",
    proposedFor: "runtime read — recorded so the gap is a DECISION, not an omission",
  },
  {
    property: "minDepositPerVault",
    askedWhy: "a vault may enforce its own minimum below the route's minAmountBase",
    proposedFor: "v0.2 — mechanics",
  },
  {
    property: "feeCurrency",
    askedWhy: "exit fees may be payable in a different asset than the underlying",
    proposedFor: "v0.2 — mechanics",
  },
  {
    property: "routeTermsType",
    askedWhy: "Perplexity external round 2026-11-18: a maker-signed order and an AMM/venue quote are DIFFERENT commitments — a market-execution route binds bounds (minimum output, deadline), not exact maker terms; without an explicit field a venue route can be presented as if it carried maker-attested pricing. Must propagate into the commitment/payloadHash, which then binds the terms TYPE, not just the numbers",
    proposedFor: "v0.2 — route-level enum (fixed-maker-terms | bounded-market-terms); commitment schema consumes it",
  },
  {
    property: "erc4626RateAwareness",
    askedWhy: "Perplexity external round 2026-11-18: yield.rateBps is ONE number — per ERC-4626, convertToAssets is the idealized fee-blind conversion, previewRedeem is the executable-conditions number, maxRedeem is the current cap; accounting value is NOT executable redemption value, and a market sale of shares is not a vault redemption (the exit-liquidity holder takes the exposure)",
    proposedFor: "v0.2 — erc4626 backing-row extension: accounting conversion rate (convertToAssets) + executable redemption (previewRedeem) + redeemable cap (maxRedeem), each with asOf; joins exitFeeBps",
  },
  {
    property: "exitShape",
    askedWhy: "Perplexity external round 2026-11-18: exitQueueDelaySeconds + latencySeconds.worst cover delay MAGNITUDE but not exit SHAPE — a synchronous ERC-4626 redeem is one tx, Mock4626LongExit is window-shaped (revert inside the window), ERC-7540 async vaults are request-then-claim (two tx, owner-claim semantics, preview meaning changes); a 'vault token' label is insufficient to choose a safe execution flow",
    proposedFor: "v0.2 — mechanics-or-route enum (instant | window | request-claim); annotates/subsumes exitQueueDelaySeconds",
  },
];

/* ------------------------------------------------------------------ */
/* Summary + evidence                                                  */
/* ------------------------------------------------------------------ */

mkdirSync(OUT_DIR, { recursive: true });
const summary = {
  ranAt: new Date().toISOString(),
  pass: failures === 0,
  totals: { checks: checks.length, failures },
  stats,
  checks,
  schemaGaps: SCHEMA_GAPS,
  legs: {
    applicationLayer: "this script (guard matrix, RA deltas, mapper probe)",
    onChain: "contracts/test/CapitalRegistryFirstTest.t.sol (forge CI gate)",
    planDoc: "docs/ops/first-test-plan-capital-registry.md",
  },
};
writeFileSync(`${OUT_DIR}/summary.json`, JSON.stringify(summary, null, 2) + "\n");
writeFileSync(`${OUT_DIR}/registry-schema-gaps.json`, JSON.stringify({ gaps: SCHEMA_GAPS }, null, 2) + "\n");

console.log(`\n${failures === 0 ? "PASS" : "FAIL"} — registry first-test driver: ${checks.length - failures}/${checks.length} checks passed.`);
console.log(`Evidence: ${OUT_DIR}/summary.json + registry-schema-gaps.json (feeds schema v0.2).`);
if (failures > 0) process.exit(1);
