#!/usr/bin/env bun
/**
 * morpho-collateral-refresh.ts — the PH0-2 refresher for the Morpho
 * collateral read path (GET /api/registry/morpho-collateral).
 *
 * Freshness SLO (Qwen Phase 0 step 2): volatile fields (venue usage) must be
 * re-verified within VOLATILE_TTL_SECONDS = 1h; governance fields (backing)
 * within GOVERNANCE_TTL_SECONDS = 30d. An attestation nobody re-verifies
 * degrades to null at read — it does not silently rot (the Tydro rule,
 * R-CG4). This script is the re-verify loop.
 *
 * What it does (full run, default):
 *   1. Block-pinned eth_call re-reads of the trio on Ethereum mainnet —
 *      symbol/decimals/name (+ stEthPerToken for wstETH). NO ASSUMED TICKERS,
 *      re-verified every run: a mismatch between the on-chain symbol and the
 *      expected symbol REFUSES the write (exit non-zero) — the snapshot can
 *      never silently point at a renamed/redeployed contract.
 *   2. Morpho Blue API per-asset queries, PAGINATED with skip (first:100
 *      page cap — a countTotal above the page size otherwise yields a
 *      partial sum wearing a total's clothes; the seed's USDC loan figure
 *      was exactly that, published as a flagged lower bound, and this loop
 *      tightens it on the first run). Beyond the 10-page safety cap the
 *      pageLimited flag records honest partiality — never a silent
 *      truncation.
 *   3. Writes NORMALIZED evidence records under
 *      tool-results/morpho-collateral-refresh/<batch>/ (query text, totals,
 *      summed counts, page flags, page sums) + SHA256SUMS.
 *   4. Regenerates src/lib/server/morpho-collateral-snapshot.json: usage
 *      blocks + backing asOf + citations' new-artifact pins + verification
 *      batch block. Commit the diff — the baby-step review IS the audit.
 *   5. Updates scripts/registry-freshness/morpho-collateral-uptime.json
 *      (lastSuccessAt / lastErrorAt / consecutiveFailures / source health).
 *      On any failure the snapshot is NOT written (no partial refresh) and
 *      the uptime file records the failure honestly.
 *
 * --check mode (for cron/CI): NO network. Loads the committed snapshot and
 * uptime state and exits 1 if any volatile field is past its SLO. This is
 * the gate a scheduler runs: breach = page the operator, never serve stale
 * numbers as fact.
 *
 * Environment:
 *   MORPHO_GRAPHQL_URL  (default https://blue-api.morpho.org/graphql)
 *   ETHEREUM_RPC_URL    (default https://ethereum-rpc.publicnode.com)
 *
 * Transport caveat: CloudFront in front of blue-api.morpho.org intermittently
 * 403s some networks — every API call goes through a retry loop with backoff,
 * and the artifact bytes (not the transport) are the evidence.
 *
 * KNOWN DEADLINE: Query.markets is deprecated (deprecatedAt 2026-11-19,
 * removalAt 2027-01-31). Migrate this script to the replacement surface
 * before that date or the refresher starts failing — that migration is an
 * OPS obligation, recorded in docs/ops/morpho-collateral-registry.md (PH0-3).
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { createPublicClient, http, toFunctionSelector, type PublicClient } from "viem";
import { mainnet } from "viem/chains";

/* ---------------- config ---------------- */

const MORPHO_GRAPHQL = process.env.MORPHO_GRAPHQL_URL ?? "https://blue-api.morpho.org/graphql";
const RPC_URL = process.env.ETHEREUM_RPC_URL ?? "https://ethereum-rpc.publicnode.com";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36";
const SNAPSHOT_PATH = "src/lib/server/morpho-collateral-snapshot.json";
const UPTIME_PATH = "scripts/registry-freshness/morpho-collateral-uptime.json";
const ARTIFACT_ROOT = "tool-results/morpho-collateral-refresh";
const CHAIN_ID_NUMERIC = 1; // Ethereum mainnet — the venue chain the facts are verified on

const VOLATILE_TTL_SECONDS = 3_600;
const GOVERNANCE_TTL_SECONDS = 2_592_000;
const MAX_ATTEMPTS = 8;
const RETRY_SLEEP_MS = 6_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 10; // safety cap: beyond this, pageLimited flags the partiality honestly

const TOKENS = [
  { symbol: "wstETH", address: "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0", extraReads: ["stEthPerToken"] },
  { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", extraReads: [] },
  { symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", extraReads: [] },
] as const;

/* ---------------- retry-protected transport ---------------- */

async function gql(query: string): Promise<unknown> {
  let lastErr = "no attempts";
  for (let n = 1; n <= MAX_ATTEMPTS; n++) {
    try {
      const res = await fetch(MORPHO_GRAPHQL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": UA },
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      if (res.status !== 200) {
        lastErr = `HTTP ${res.status}`;
      } else {
        const json = JSON.parse(text) as { errors?: unknown; data?: unknown };
        if (json.errors) {
          lastErr = `GraphQL errors: ${JSON.stringify(json.errors).slice(0, 300)}`;
        } else {
          return json.data;
        }
      }
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, RETRY_SLEEP_MS));
  }
  throw new Error(`Morpho GraphQL failed after ${MAX_ATTEMPTS} attempts: ${lastErr}`);
}

/* ---------------- client ---------------- */

const SELECTORS: Record<string, string> = {
  name: "0x06fdde03",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  stEthPerToken: toFunctionSelector("stEthPerToken()"),
};

const client: PublicClient = createPublicClient({ chain: mainnet, transport: http(RPC_URL) });

function decodeString(data: string): string {
  const raw = data.slice(2);
  const bytes = raw.match(/.{2}/g)?.map((b) => parseInt(b, 16)) ?? [];
  let len = 0;
  for (const b of bytes.slice(32, 64)) len = len * 256 + b;
  return Buffer.from(bytes.slice(64, 64 + len)).toString("utf8");
}

/* ---------------- chain reads (block-pinned) ---------------- */

interface ChainFacts {
  blockPinned: number;
  perToken: Record<
    string,
    { symbol: string; name: string; decimals: number; stEthPerToken?: string }
  >;
}

async function readChainFacts(): Promise<ChainFacts> {
  const block = await client.getBlockNumber();
  const perToken: ChainFacts["perToken"] = {};
  for (const t of TOKENS) {
    const reads: Record<string, string> = {};
    for (const key of ["name", "symbol", "decimals", ...t.extraReads]) {
      const res = await client.call({ to: t.address, data: SELECTORS[key] as `0x${string}`, blockNumber: block });
      reads[key] = res.data ?? "0x";
    }
    const symbol = decodeString(reads.symbol);
    if (symbol !== t.symbol) {
      // no-assumed-tickers gate: the chain must still say what the row says
      throw new Error(
        `SYMBOL MISMATCH on ${t.address}: chain says "${symbol}", row says "${t.symbol}" — refusing to refresh`,
      );
    }
    perToken[t.symbol] = {
      symbol,
      name: decodeString(reads.name),
      decimals: Number(BigInt(reads.decimals)),
      ...((t.extraReads as readonly string[]).includes("stEthPerToken")
        ? { stEthPerToken: BigInt(reads.stEthPerToken).toString() }
        : {}),
    };
  }
  return { blockPinned: Number(block), perToken };
}

/* ---------------- Morpho paginated usage ---------------- */

interface SideResult {
  query: string;
  countTotal: number;
  summedMarkets: number;
  pageLimited: boolean;
  sums: { collateralAssetsUsd: string; supplyAssetsUsd: string; borrowAssetsUsd: string };
  pages: Array<{ skip: number; rowCount: number; supplyAssetsUsdSum: string }>;
}

async function fetchSide(
  address: string,
  side: "collateralAssetAddress_in" | "loanAssetAddress_in",
): Promise<SideResult> {
  const pages: SideResult["pages"] = [];
  let coll = 0, supply = 0, borrow = 0;
  let countTotal = -1;
  let skip = 0;
  let pageLimited = false;
  while (skip < MAX_PAGES * PAGE_SIZE) {
    const query = `query { markets(first: ${PAGE_SIZE}, skip: ${skip}, where: { chainId_in: [${CHAIN_ID_NUMERIC}], ${side}: ["${address}"] }) { items { state { collateralAssetsUsd supplyAssetsUsd borrowAssetsUsd } } pageInfo { countTotal } } }`;
    const data = (await gql(query)) as {
      markets: {
        items: { state: { collateralAssetsUsd: number | null; supplyAssetsUsd: number | null; borrowAssetsUsd: number | null } }[];
        pageInfo: { countTotal: number };
      };
    };
    countTotal = data.markets.pageInfo.countTotal;
    let pSupply = 0;
    for (const it of data.markets.items) {
      coll += it.state.collateralAssetsUsd ?? 0;
      supply += it.state.supplyAssetsUsd ?? 0;
      borrow += it.state.borrowAssetsUsd ?? 0;
      pSupply += it.state.supplyAssetsUsd ?? 0;
    }
    pages.push({ skip, rowCount: data.markets.items.length, supplyAssetsUsdSum: pSupply.toFixed(2) });
    if (data.markets.items.length < PAGE_SIZE) break; // last page
    skip += PAGE_SIZE;
  }
  if (countTotal >= 0 && skip + PAGE_SIZE <= countTotal) {
    // safety cap hit before the true end — partiality is FLAGGED, never silent
    pageLimited = true;
  }
  return {
    query: `markets(first:${PAGE_SIZE}, skip:<paged>, where:{chainId_in:[${CHAIN_ID_NUMERIC}], ${side}:["${address}"]})`,
    countTotal,
    summedMarkets: pages.reduce((a, p) => a + p.rowCount, 0),
    pageLimited,
    sums: {
      collateralAssetsUsd: coll.toFixed(2),
      supplyAssetsUsd: supply.toFixed(2),
      borrowAssetsUsd: borrow.toFixed(2),
    },
    pages,
  };
}

async function fetchTags(address: string): Promise<string[]> {
  const data = (await gql(
    `query { markets(first: 10, where: { chainId_in: [${CHAIN_ID_NUMERIC}], collateralAssetAddress_in: ["${address}"] }) { items { collateralAsset { tags } } } }`,
  )) as { markets: { items: { collateralAsset: { tags: string[] | null } }[] } };
  return [...new Set(data.markets.items.flatMap((i) => i.collateralAsset.tags ?? []))];
}

/* ---------------- main ---------------- */

async function main(): Promise<number> {
  if (process.argv.includes("--check")) return checkMode();

  const batchId = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const batchDir = `${ARTIFACT_ROOT}/${batchId}`;
  const artifacts: Record<string, string> = {};
  const saveArtifact = (name: string, body: string) => {
    mkdirSync(batchDir, { recursive: true });
    writeFileSync(`${batchDir}/${name}`, body);
    artifacts[name] = createHash("sha256").update(body).digest("hex");
  };

  const retrievedAt = String(Math.floor(Date.now() / 1000));
  const retrievedAtIso = new Date(Number(retrievedAt) * 1000).toISOString();

  // 1) chain reads
  const facts = await readChainFacts();
  saveArtifact(
    "chain-reads.json",
    JSON.stringify({ rpcUrl: RPC_URL, blockPinned: facts.blockPinned, reads: facts.perToken, retrievedAt }, null, 2),
  );

  // 2) Morpho per-asset usage (paginated; pageLimited flags honest partiality)
  const usage: Record<
    string,
    {
      collateralMarkets: number; collateralSummedMarkets: number; collateralPageLimited: boolean;
      collateralAssetsUsd: string; supplyAssetsUsd: string; borrowAssetsUsd: string;
      loanAssetMarkets: number; loanSummedMarkets: number; loanPageLimited: boolean;
      loanAssetsSupplyUsd: string; tags: string[];
    }
  > = {};
  for (const t of TOKENS) {
    const coll = await fetchSide(t.address, "collateralAssetAddress_in");
    saveArtifact(`per-${t.symbol.toLowerCase()}.json`, JSON.stringify(coll, null, 2));
    const loan = await fetchSide(t.address, "loanAssetAddress_in");
    saveArtifact(`loan-${t.symbol.toLowerCase()}.json`, JSON.stringify(loan, null, 2));
    const tags = await fetchTags(t.address);
    usage[t.symbol] = {
      collateralMarkets: coll.countTotal,
      collateralSummedMarkets: coll.summedMarkets,
      collateralPageLimited: coll.pageLimited,
      collateralAssetsUsd: coll.sums.collateralAssetsUsd,
      supplyAssetsUsd: coll.sums.supplyAssetsUsd,
      borrowAssetsUsd: coll.sums.borrowAssetsUsd,
      loanAssetMarkets: loan.countTotal,
      loanSummedMarkets: loan.summedMarkets,
      loanPageLimited: loan.pageLimited,
      loanAssetsSupplyUsd: loan.sums.supplyAssetsUsd,
      tags,
    };
    console.log(
      `[refresh] ${t.symbol}: collateral ${coll.summedMarkets}/${coll.countTotal} markets $${coll.sums.collateralAssetsUsd}${coll.pageLimited ? " (PAGE-LIMITED)" : ""} | loan ${loan.summedMarkets}/${loan.countTotal} markets $${loan.sums.supplyAssetsUsd}${loan.pageLimited ? " (PAGE-LIMITED)" : ""} | tags [${tags.join(", ")}]`,
    );
  }
  saveArtifact("SHA256SUMS", Object.entries(artifacts).map(([f, h]) => `${h}  ${f}`).join("\n") + "\n");

  // 3) regenerate the snapshot — citations/structure preserved, volatile values + pins updated
  const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as {
    snapshotVersion: string;
    generatedAt: string;
    generatedAtUnix: string;
    verificationBatch: Record<string, unknown>;
    records: Array<Record<string, unknown> & { symbol: string; usage: Record<string, unknown>; backing: Record<string, unknown>; lastUpdatedAt: string }>;
  };
  snapshot.generatedAt = retrievedAtIso;
  snapshot.generatedAtUnix = retrievedAt;
  snapshot.verificationBatch = {
    ...snapshot.verificationBatch,
    rpc: RPC_URL,
    blockPinned: facts.blockPinned,
    morphoApi: MORPHO_GRAPHQL,
    artifactDir: batchDir,
    artifactPins: artifacts,
    retrievedAt,
  };
  for (const rec of snapshot.records) {
    const u = usage[rec.symbol];
    const f = facts.perToken[rec.symbol];
    if (!u || !f) throw new Error(`snapshot record ${rec.symbol} missing from refresh results — refusing partial write`);
    rec.usage = {
      ...u,
      asOf: retrievedAt,
      source: `Morpho Blue API paginated markets (skip loop, PAGE_SIZE ${PAGE_SIZE}, cap ${MAX_PAGES} pages) — countTotal + full-row sums; artifacts ${batchDir}/per-${rec.symbol.toLowerCase()}.json + loan-${rec.symbol.toLowerCase()}.json (${retrievedAtIso}). pageLimited=true ⇒ figures are flagged lower bounds, never silent truncations.`,
    };
    rec.backing = {
      ...(rec.backing as Record<string, unknown>),
      asOf: retrievedAt,
      source: `chain-record: re-verified at block ${facts.blockPinned} (${batchDir}/chain-reads.json)`,
    };
    rec.lastUpdatedAt = retrievedAt;
  }
  writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2) + "\n");

  // 4) uptime report
  const uptime = JSON.parse(readFileSync(UPTIME_PATH, "utf8")) as Record<string, unknown> & {
    sources: Record<string, Record<string, unknown>>;
  };
  uptime.lastSuccessAt = retrievedAt;
  uptime.lastSuccessAtIso = retrievedAtIso;
  uptime.lastErrorAt = null;
  uptime.lastError = null;
  uptime.consecutiveFailures = 0;
  uptime.slo = { volatileTtlSeconds: VOLATILE_TTL_SECONDS, governanceTtlSeconds: GOVERNANCE_TTL_SECONDS };
  (uptime.sources["morpho-graphql"] as Record<string, unknown>).status = "up";
  (uptime.sources["ethereum-rpc"] as Record<string, unknown>).status = "up";
  writeFileSync(UPTIME_PATH, JSON.stringify(uptime, null, 2) + "\n");

  console.log(`[refresh] OK batch ${batchId} — snapshot + uptime written. Commit the diff (the review IS the audit).`);
  return 0;
}

async function checkMode(): Promise<number> {
  const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as {
    generatedAtUnix: string;
    records: Array<{ symbol: string; usage: { asOf: string } | null; backing: { asOf: string } | null }>;
  };
  const uptime = existsSync(UPTIME_PATH)
    ? (JSON.parse(readFileSync(UPTIME_PATH, "utf8")) as { consecutiveFailures: number })
    : { consecutiveFailures: 0 };
  const now = Math.floor(Date.now() / 1000);
  let breaches = 0;
  for (const rec of snapshot.records) {
    if (rec.usage) {
      const age = now - Number(rec.usage.asOf);
      if (age > VOLATILE_TTL_SECONDS) {
        console.error(`[check] SLO BREACH usage ${rec.symbol}: age ${age}s > ${VOLATILE_TTL_SECONDS}s`);
        breaches++;
      }
    }
    if (rec.backing) {
      const age = now - Number(rec.backing.asOf);
      if (age > GOVERNANCE_TTL_SECONDS) {
        console.error(`[check] SLO BREACH backing ${rec.symbol}: age ${age}s > ${GOVERNANCE_TTL_SECONDS}s`);
        breaches++;
      }
    }
  }
  if (uptime.consecutiveFailures > 0) {
    console.error(`[check] refresher consecutiveFailures=${uptime.consecutiveFailures}`);
    breaches++;
  }
  if (breaches > 0) {
    console.error(`[check] FAIL — ${breaches} breach(es). Run: bun scripts/morpho-collateral-refresh.ts`);
    return 1;
  }
  console.log(`[check] OK — all volatile fields within SLO (snapshot generatedAtUnix ${snapshot.generatedAtUnix}).`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    // honest failure: record it, never write a partial snapshot
    try {
      const now = String(Math.floor(Date.now() / 1000));
      const uptime = JSON.parse(readFileSync(UPTIME_PATH, "utf8")) as Record<string, unknown>;
      uptime.lastErrorAt = now;
      uptime.lastError = err instanceof Error ? err.message : String(err);
      uptime.consecutiveFailures = Number(uptime.consecutiveFailures ?? 0) + 1;
      writeFileSync(UPTIME_PATH, JSON.stringify(uptime, null, 2) + "\n");
    } catch {
      /* uptime bookkeeping must never mask the original error */
    }
    console.error(`[refresh] FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
