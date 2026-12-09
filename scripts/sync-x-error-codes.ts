/**
 * scripts/sync-x-error-codes.ts — regenerate the `info.x-error-codes` block in
 * docs/mvp-spec-v0.4.8.yaml from the SERVER error registry
 * (src/lib/server/error-registry.ts).
 *
 * Round-4 contract pass, qwen addition 2: the error table becomes a GENERATED
 * block — sourced from the server's own registry, with a CI drift check — so a
 * code can never be invented or dropped by hand again (the MCP-2 class,
 * prevented permanently; same mechanic as info.x-testnet).
 *
 *   bun run spec:sync-error-codes            # regenerate the block
 *   bun run spec:sync-error-codes -- --check # CI: exit 1 on drift
 *
 * The --check mode ALSO runs a static server scan: every `new ChainError(...)`
 * and `errorResponse(...)` emission under src/app + src/lib must exist in the
 * registry as a LIVE rest/rest+mcp entry with the same status — and every live
 * registry entry's citation file must exist. New server codes fail CI until
 * they are registered; deleted citations fail CI until the row is retired.
 *
 * The block is spliced between `x-auth-posture`/`x-token-tiers` territory and
 * `x-phase-gating:` — everything else stays byte-for-byte untouched, and the
 * result is re-parsed with the yaml package before writing.
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";
import { ERROR_REGISTRY, TOMBSTONES } from "../src/lib/server/error-registry";

const ROOT = path.resolve(import.meta.dir, "..");
const SPEC = path.join(ROOT, "docs", "mvp-spec-v0.4.8.yaml");

const GROUP_ORDER = ["validation", "commit-reveal", "phase-gating", "custody-sponsored", "transport", "invoice"] as const;

function buildXErrorCodes() {
  const restEntries = ERROR_REGISTRY.filter((e) => e.surface === "rest" || e.surface === "rest+mcp");
  const groups: Record<string, unknown[]> = {};
  for (const g of GROUP_ORDER) {
    const entries = restEntries
      .filter((e) => e.group === g)
      .sort((a, b) => a.status - b.status || a.code.localeCompare(b.code))
      .map((e) => ({
        code: e.code,
        status: e.status,
        retryable: e.retryable,
        when: e.when,
        // provenance is part of the contract: the row names its own source of truth
        cites: e.cites ?? (e.entryStatus === "planned" ? ["(planned — SV-3)"] : e.entryStatus === "reserved" ? ["(reserved forward contract)"] : []),
        entryStatus: e.entryStatus,
      }));
    if (entries.length) groups[g] = entries;
  }
  return {
    generated: "GENERATED BLOCK — do not hand-edit. Source: src/lib/server/error-registry.ts via bun run spec:sync-error-codes (CI drift check: bun run spec:check-drift). Rows cite the server files that emit them (CLAIM-1).",
    retired:
      "RETIRED ROWS (tombstones): " +
      TOMBSTONES.map((t) => `${t.code} — ${t.reason}`).join(" | "),
    ...groups,
  };
}

function renderBlock(x: ReturnType<typeof buildXErrorCodes>): string {
  const dumped = stringify({ "x-error-codes": x }, { lineWidth: 100 }).trimEnd();
  return dumped
    .split("\n")
    .map((line) => (line.length ? "  " + line : line))
    .join("\n");
}

function spliceSpec(spec: string, block: string): { next: string; replaced: boolean } {
  const start = spec.indexOf("  x-error-codes:");
  const nextKey = spec.indexOf("\n  x-phase-gating:", start === -1 ? 0 : start);
  if (nextKey === -1) throw new Error("Corrupt spec: no `x-phase-gating:` anchor found after x-error-codes territory.");
  if (start !== -1) {
    return { next: spec.slice(0, start) + block + "\n\n" + spec.slice(nextKey + 1), replaced: true };
  }
  return { next: spec.slice(0, nextKey + 1) + block + "\n\n" + spec.slice(nextKey + 1), replaced: false };
}

// ---- static server scan (drift check) --------------------------------------

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, acc);
    else if (p.endsWith(".ts") && !p.endsWith(".d.ts")) acc.push(p);
  }
  return acc;
}

function scanServerEmissions(): { status: number; code: string; file: string }[] {
  const files = [...walk(path.join(ROOT, "src", "app")), ...walk(path.join(ROOT, "src", "lib"))].filter(
    (f) => !f.endsWith("error-registry.ts")
  );
  const out: { status: number; code: string; file: string }[] = [];
  const chainRe = /new\s+ChainError\(\s*(\d{3})\s*,\s*\n?\s*"([A-Z_]+)"/g;
  const respRe = /errorResponse\(\s*(\d{3})\s*,\s*\n?\s*"([A-Z_]+)"/g;
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    for (const re of [chainRe, respRe]) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src)) !== null) {
        out.push({ status: Number(m[1]), code: m[2], file: path.relative(ROOT, f) });
      }
    }
  }
  return out;
}

function runCheck(): { drift: string[] } {
  const drift: string[] = [];
  const emissions = scanServerEmissions();
  const live = new Map(ERROR_REGISTRY.filter((e) => e.entryStatus === "live").map((e) => [`${e.status}:${e.code}`, e]));
  for (const em of emissions) {
    const e = live.get(`${em.status}:${em.code}`);
    if (!e) drift.push(`UNREGISTERED EMISSION ${em.status} ${em.code} at ${em.file} — add it to error-registry.ts (or fix the code).`);
    else if (e.surface === "mcp") drift.push(`SURFACE MISMATCH: ${em.code} emitted from REST file ${em.file} but registered mcp-only.`);
  }
  for (const e of ERROR_REGISTRY) {
    if (e.entryStatus !== "live") continue;
    for (const c of e.cites ?? []) {
      if (!existsSync(path.join(ROOT, c))) drift.push(`STALE CITATION: ${e.code} cites missing file ${c}.`);
    }
    if (e.surface === "mcp") continue;
    const found = emissions.some((em) => em.code === e.code && em.status === e.status);
    if (!found) {
      // literal fallback: the code string must at least appear in the cited
      // server source (object-literal emissions the regexes cannot pair with
      // a status, e.g. rebate's NOT_IMPLEMENTED, smart-wallets' INTERNAL)
      const literalHit = (e.cites ?? []).some((c) => {
        try {
          return readFileSync(path.join(ROOT, c), "utf8").includes(`"${e.code}"`);
        } catch {
          return false;
        }
      });
      if (!literalHit) drift.push(`UNEMITTED ROW: ${e.status} ${e.code} is registered live but no server emission was found — retire or re-cite the row.`);
    }
  }
  return { drift };
}

// ---- main -------------------------------------------------------------------

const checkOnly = process.argv.includes("--check");
const x = buildXErrorCodes();
const spec = readFileSync(SPEC, "utf8");
const { next, replaced } = spliceSpec(spec, renderBlock(x));

const { drift } = runCheck();

if (checkOnly) {
  const inFile = parse(spec) as { info?: Record<string, unknown> };
  const currentBlock = (inFile?.info?.["x-error-codes"] ?? null) as unknown;
  const generatedPlain = parse(renderBlock(x)) as Record<string, unknown>;
  const plain = (currentBlock as Record<string, unknown> | null) ?? {};
  const { generated: _g, retired: _r, ...currentGroups } = plain;
  const { generated: _g2, retired: _r2, ...genGroups } = generatedPlain["x-error-codes"] as Record<string, unknown>;
  const blockDrift = JSON.stringify(currentGroups) !== JSON.stringify(genGroups);
  if (blockDrift) drift.push("BLOCK DRIFT: info.x-error-codes in the spec does not match the registry output — run `bun run spec:sync-error-codes`.");
  if (drift.length) {
    console.error(`✗ x-error-codes drift check FAILED (${drift.length}):`);
    for (const d of drift) console.error("  - " + d);
    process.exit(1);
  }
  console.log("✓ x-error-codes drift check PASSED (registry ↔ server emissions ↔ spec block).");
  process.exit(0);
}

if (drift.length) {
  console.warn(`⚠ drift warnings (${drift.length}) — the block was still written; fix before CI:`);
  for (const d of drift) console.warn("  - " + d);
}

const doc = parse(next) as { info: Record<string, unknown> };
if (!doc?.info?.["x-error-codes"]) throw new Error("Post-splice parse failed — spec not written.");
writeFileSync(SPEC, next);
console.log(
  `✓ ${replaced ? "Replaced" : "Inserted"} info.x-error-codes in docs/mvp-spec-v0.4.8.yaml ` +
    `(${Object.entries(x)
      .filter(([k]) => !["generated", "retired"].includes(k))
      .reduce((n, [, v]) => n + (v as unknown[]).length, 0)} codes across ${
      Object.keys(x).filter((k) => !["generated", "retired"].includes(k)).length
    } groups) — source: src/lib/server/error-registry.ts.`
);
