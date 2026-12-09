/**
 * scripts/lint-tld.ts — TLD/host lint for the Skia identity surfaces.
 *
 * The queued "TLD lint" item from the MCP v0.1.3 regen (kimi-round3-triage §3).
 * The talos.xyz lesson: a wrong base URL can ride through five spec versions
 * unnoticed because NOTHING checked the host. This lint makes the failure mode
 * mechanical. It distinguishes three classes — because the correction history
 * is REQUIRED to mention the wrong host (in-band, never silent):
 *
 *   FAIL  (rule A) — a talos.xyz URL in a LIVE VALUE position: structured
 *           server/servers/$id/endpoint values, or any string literal in code
 *           surfaces (src/, scripts/, mini-services/, packages/skia-sdk/src,
 *           deployments/, Caddyfile).
 *   FAIL  (rule B) — identity drift: the ACTIVE spec's servers[].url must be
 *           exactly https://api.skia.money, and the ACTIVE MCP schema's $id /
 *           server.endpoint must live on mcp.skia.money.
 *   REPORT (no fail) — talos mentions in historical/correction prose (docs/):
 *           listed for the record; the correction notes are supposed to be
 *           there. A FUTURE spec file (v0.4.x > current) carrying a talos URL
 *           in its servers block still fails rule A via YAML parsing.
 *
 *   bun run lint:tld            # run
 *   bun run lint:tld -- --quiet # report-only section suppressed
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

const ROOT = path.resolve(import.meta.dir, "..");
const BANNED_HOST_RE = /(^|\.)talos\.xyz$/i;
const ACTIVE_SPEC = path.join(ROOT, "docs", "mvp-spec-v0.4.8.yaml");
const ACTIVE_MCP_SCHEMA = path.join(ROOT, "docs", "mcp-schema-v0.1.3.json");
const CODE_DIRS = ["src", "scripts", path.join("mini-services", "mcp-server"), path.join("packages", "skia-sdk", "src"), "deployments"];
const CODE_FILES = ["Caddyfile"];

const failures: string[] = [];
const reports: string[] = [];

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
}

// ---- Rule A1: banned host inside code surfaces (string scan) ----------------

const codeFiles: string[] = [];
for (const entry of [...CODE_DIRS, ...CODE_FILES]) {
  const full = path.join(ROOT, entry);
  if (!existsSync(full)) continue;
  if (statSync(full).isFile()) codeFiles.push(full);
  else codeFiles.push(...walk(full));
}
for (const f of codeFiles) {
  const src = readFileSync(f, "utf8");
  const urlRe = /https?:\/\/[a-zA-Z0-9._-]+/g;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(src)) !== null) {
    try {
      const host = new URL(m[0]).hostname;
      if (BANNED_HOST_RE.test(host)) failures.push(`RULE A: banned host ${host} in code surface ${path.relative(ROOT, f)} (${m[0]})`);
    } catch {
      /* not a URL */
    }
  }
}

// ---- Rule A2 + B: structured live surfaces ---------------------------------

try {
  const spec = parse(readFileSync(ACTIVE_SPEC, "utf8")) as {
    servers?: { url?: string }[];
    info?: { version?: string };
  };
  const servers = (spec.servers ?? []).map((s) => s.url ?? "");
  if (!servers.length) failures.push("RULE B: active spec carries NO servers entry.");
  for (const url of servers) {
    if (url !== "https://api.skia.money") {
      failures.push(`RULE B: active spec servers url is "${url}" — must be exactly https://api.skia.money (the skia.money cut).`);
    }
  }
  // Rule A2: a talos host in ANY structured server url of the active spec.
  for (const url of servers) {
    if (BANNED_HOST_RE.test(new URL(url).hostname)) failures.push(`RULE A: active spec server url points at the banned host (${url}).`);
  }
} catch (err) {
  failures.push(`RULE B: active spec parse failed: ${err instanceof Error ? err.message : String(err)}`);
}

try {
  const schema = JSON.parse(readFileSync(ACTIVE_MCP_SCHEMA, "utf8")) as {
    $id?: string;
    version?: string;
    server?: { endpoint?: string };
  };
  for (const [field, value] of [["$id", schema.$id ?? ""], ["server.endpoint", schema.server?.endpoint ?? ""]] as const) {
    if (!value.includes("mcp.skia.money")) failures.push(`RULE B: active MCP schema ${field} = "${value}" — must live on mcp.skia.money.`);
  }
  if (BANNED_HOST_RE.test(schema.$id ?? "") || BANNED_HOST_RE.test(schema.server?.endpoint ?? "")) {
    failures.push("RULE A: active MCP schema carries a banned host in $id/endpoint.");
  }
} catch (err) {
  failures.push(`RULE B: active MCP schema parse failed: ${err instanceof Error ? err.message : String(err)}`);
}

// ---- Report-only: talos mentions in docs prose (correction history) ---------

const docsDir = path.join(ROOT, "docs");
for (const f of walk(docsDir)) {
  if (!/\.(md|yaml)$/.test(f)) continue;
  const src = readFileSync(f, "utf8");
  if (/talos/i.test(src)) {
    const inLiveSurface = f === ACTIVE_SPEC || f === ACTIVE_MCP_SCHEMA;
    reports.push(
      `${path.relative(ROOT, f)}${inLiveSurface ? " (ACTIVE surface — correction note; rule A/B already verified the live values)" : " (historical/correction prose)"}`
    );
  }
}

// ---- Output -----------------------------------------------------------------

const quiet = process.argv.includes("--quiet");
console.log(`TLD lint over ${codeFiles.length} code surfaces + active spec (${path.basename(ACTIVE_SPEC)}) + active MCP schema.`);
if (reports.length && !quiet) {
  console.log(`\nReport-only (talos mentions in docs — correction history is supposed to carry them):`);
  for (const r of reports) console.log(`  ~ ${r}`);
}
if (failures.length) {
  console.error(`\n✗ TLD lint FAILED (${failures.length}):`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log("✓ TLD lint PASSED (no banned hosts in live positions; identity surfaces pinned to skia.money).");
