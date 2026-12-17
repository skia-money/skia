#!/usr/bin/env bun
/**
 * poros-desk-battery.ts — Phase E of the F-304 desk-run runbook, made
 * runnable: the four-scenario desk battery (docs/ops/poros-f304-desk-run-
 * runbook.md §7 = docs/ops/poros-fallback-change-list.md §10), over the LIVE
 * HTTP surface, receipt-grade harness (the f1-battery shape: execute, verify,
 * receipt — a failed check halts the run).
 *
 * PREREQUISITES (the runbook's gate order — this script assumes them):
 *   Phase A  — deployment runs main >= 691dfce (hardened lane); posture
 *              proofs already recorded (501 flag-off, 403 dev-key).
 *   Phase B  — relayer inventory funded; the RELAYER_INVENTORY pre-flight
 *              would otherwise 503 mid-scenario (runbook §4, §9).
 *   Phase C  — cadence measured and the anchor thresholds PINNED by the pin
 *              patch (ANCHOR_STALE recurring on fresh quotes = §9 abort).
 *   Phase D  — POROS_EXECUTE_ENABLED=1 AND POROS_DEGRADED_CEILING_USD=10
 *              written EXPLICITLY on the operator-controlled deployment.
 *              This script NEVER sets the flag and nothing it runs sets it:
 *              the flip is not a commit (runbook §6).
 *
 * COST: stated up front and GATED behind --yes (or POROS_BATTERY_CONFIRM=
 * "DUST-OK"). S1 spends ONE dust leg, S3 spends TWO, S2/S4 are zero-inventory
 * (refusals and limiter counts only — gates stay ahead of the claim, so no
 * refused request burns a key). Dust default is 5 USDC per leg — strictly
 * below the approved 10 USD degraded ceiling (AC-F304-b band).
 *
 * ON-CHAIN EVIDENCE (lesson of battery-1797530083212, 2026-12-17): the S1
 * winner tx is verified by its RECEIPT — mined, successful, signed by the
 * relayer, mined inside the pair window — never by an instant tx-count
 * snapshot. That run resolved per contract (one winner, one loser, one
 * hash, verbatim replay) and the chain carried the tx (mined 17:54:42Z,
 * block 70677654), but the instant `latest` count read still answered the
 * pre-pair value on the load-balanced public RPC (4 -> 4) and halted a
 * clean run: at ~1 block/s a few seconds of node lag is a few blocks, and
 * a laggy read must never outrank a receipt (scoping §6's receipt-only
 * confirmation bar, mirrored client-side). The count read remains in the
 * check as a CORROBORATOR with a bounded poll; a count delta >= 2 still
 * halts — an extra relayer tx inside the pair window is unexplained money
 * movement.
 *
 * PACING LAW FIRST (runbook §7): the execute limiter is per-bearer 10/min,
 * FIXED-WINDOW, IN-PROCESS (src/lib/server/rate-limit.ts) — the window is
 * anchored at the FIRST request and every POST counts, refused ones included,
 * because the limiter runs BEFORE any gate (route.ts). The battery mirrors
 * that window client-side (Pacer below): scenarios are paced under 10/60s and
 * scenario 4 DRAINS the window before its deliberate 10-in-a-window burst, so
 * the 11th attempt deterministically answers 429.
 *
 * THE FOUR SCENARIOS (expected answers from execute.ts + route.ts):
 *   S1 concurrent same-key submits — ONE requestId, TWO identical concurrent
 *      POSTs. Claim-first makes the loser's create conflict (P2002) and take
 *      the replay path: loser answers 200 replayed:true (winner resolved
 *      first) or 503 status unknown replayed:true (winner in flight). The
 *      loser is re-presented until 200 replayed:true with the SAME txHash.
 *      ABORT SIGNATURE (runbook §9): two DIFFERENT txHashes for one
 *      idempotency key — the pre-hardening check-then-insert race alive.
 *   S2 expired-quote execute — WAIT past the fixed 90s TTL (requestedExpiry
 *      does not shorten a poros quote), then POST: 400 QUOTE_EXPIRED,
 *      retryable:true, naming the expiry timestamp — never anchor-gate text
 *      (the TTL gate is ordered BEFORE the anchor gate; the red-team fix).
 *      Re-presenting the SAME request must answer 400 AGAIN, never a
 *      replayed:true — a replay would prove a row was burned by a refusal
 *      (gates-behind-claim defect; a refused request burns no key).
 *   S3 cross-quote requestId reuse — Q3 executes with R3 and resolves; fresh
 *      Q4 presented with the SAME R3 executes its OWN swap: own txHash, own
 *      quoteId in the body, NO replayed flag (the quote is bound into the
 *      key preimage — finding 1a). Q3's stored receipt surfacing on Q4, or
 *      ANY replayed flag on the Q4 first attempt, is the §9 ABORT signature.
 *      Q3 is then re-presented: 200 replayed:true with ITS OWN txHash —
 *      receipt did not migrate.
 *   S4 rate-limit probe — 10 POSTs on ONE expired quote inside one window:
 *      each answers 400 QUOTE_EXPIRED and each COUNTS. The 11th attempt on a
 *      FRESH valid quote answers 429 RATE_LIMITED with Retry-After and
 *      X-RateLimit-Remaining = 0. After the window resets, one probe on the
 *      expired quote answers 400 again (limiter recovered — and zero cost,
 *      which is why the recovery probe reuses the expired quote).
 *
 * EVIDENCE: every POST and every verdict is receipted to
 * tool-results/poros-desk-run-<date>/battery-<epoch>.json (desk scratch,
 * house convention — runbook §10). The distilled change-list §10 lines and
 * the scoping §8 gate-closure line are FOLLOW-UP docs patches; this script
 * produces the raw receipts only.
 *
 * LANE DISCIPLINE: 1301 (Unichain Sepolia TESTNET) only. 130 (mainnet) is
 * Phase 2-3 and never touched here. fern PR #1 stays untouched; no spec
 * surface (spec:check-drift untouched by construction); no test files —
 * this script IS the drill.
 *
 * Exit codes:
 *   0 — every scenario matched its expected posture (run / expected-matched).
 *   1 — divergence or halt: any §9 abort signature, an unresolved UNKNOWN,
 *       or a setup failure (receipt-grade: a failed check stops the run).
 *   2 — usage/config error (bad args, missing wallet, cost gate not passed).
 *
 * Usage:
 *   bun scripts/poros-desk-battery.ts --wallet 0x<deskWallet> \
 *        [--recipient 0x<...>] [--base <url>] [--dust-usdc 5] \
 *        [--scenarios 1,2,3,4] [--reverse] [--yes] \
 *        [--relayer 0x<relayerAddress>]
 *
 * Env: POROS_BASE_URL (default http://127.0.0.1:3000),
 *      POROS_DESK_WALLET (bearer address; --wallet overrides),
 *      POROS_BATTERY_CONFIRM ("DUST-OK" = --yes),
 *      POROS_RELAYER_ADDRESS (enables on-chain nonce-delta evidence;
 *      --relayer overrides; ADDRESS ONLY — never a key).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { venuePublicClient } from "@/lib/server/poros/uniswap-v3";
import type { ChainId } from "@/lib/wallet-types";

const USAGE = `usage: bun scripts/poros-desk-battery.ts --wallet 0x<deskWallet> [--recipient 0x<...>] [--base <url>]
                    [--dust-usdc 5] [--scenarios 1,2,3,4] [--reverse] [--yes] [--relayer 0x<addr>]
  --wallet      REQUIRED bearer address of the desk wallet (simulated ethSigAuth)
  --recipient   output recipient for every swap (default: the desk wallet itself)
  --base        deployment base URL (default $POROS_BASE_URL or http://127.0.0.1:3000)
  --dust-usdc   USDC per leg, decimal string (default 5 — strictly under the 10 USD ceiling)
  --scenarios   comma list subset of 1,2,3,4, run in numeric order (default all)
  --reverse     S1/S3 quote the WETH->USDC direction instead (needs WETH inventory + allowance)
  --yes         acknowledge the dust cost WITHOUT the interactive gate (POROS_BATTERY_CONFIRM=DUST-OK)
  --relayer     relayer ADDRESS for on-chain nonce-delta evidence (optional; never a key)
exit codes: 0 all scenarios expected-matched | 1 divergence/abort (runbook §9) | 2 usage/config error`;

/** BigInt-safe JSON: bigint values serialize as strings (never floats). */
const bigintReplacer = (_key: string, value: unknown): unknown =>
  typeof value === "bigint" ? value.toString() : value;

interface PostRecord {
  at: string;
  label: string;
  scenario: number;
  quoteId: string;
  requestId: string;
  httpStatus: number;
  body: Record<string, unknown>;
  retryAfter: string | null;
  rlRemaining: string | null;
  rlLimit: string | null;
}

/* ----------------------------------------------------------------- config */

interface Args {
  wallet: string;
  recipient: string;
  base: string;
  dustUsdc: string;
  scenarios: number[];
  reverse: boolean;
  yes: boolean;
  relayer: string | null;
}

function fail(message: string, code: number): never {
  console.error(`[poros-desk-battery] ${message}`);
  process.exit(code);
}

function parseArgs(argv: string[]): Args | null {
  const args: Args = {
    wallet: process.env.POROS_DESK_WALLET ?? "",
    recipient: "",
    base: process.env.POROS_BASE_URL ?? "http://127.0.0.1:3000",
    dustUsdc: "5",
    scenarios: [1, 2, 3, 4],
    reverse: false,
    yes: process.env.POROS_BATTERY_CONFIRM === "DUST-OK",
    relayer: process.env.POROS_RELAYER_ADDRESS ?? null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = i + 1 < argv.length ? argv[i + 1] : undefined;
    switch (arg) {
      case "--wallet":
      case "--recipient":
      case "--base":
      case "--dust-usdc":
      case "--relayer":
        if (next === undefined || next.startsWith("--")) return null;
        if (arg === "--wallet") args.wallet = next;
        else if (arg === "--recipient") args.recipient = next;
        else if (arg === "--base") args.base = next;
        else if (arg === "--dust-usdc") args.dustUsdc = next;
        else args.relayer = next;
        i += 1;
        break;
      case "--scenarios": {
        if (next === undefined || next.startsWith("--")) return null;
        const parts = next.split(",").map((s) => Number(s.trim()));
        if (parts.some((n) => !Number.isInteger(n) || n < 1 || n > 4)) return null;
        args.scenarios = [...new Set(parts)].sort((a, b) => a - b);
        i += 1;
        break;
      }
      case "--reverse":
        args.reverse = true;
        break;
      case "--yes":
        args.yes = true;
        break;
      default:
        return null; // unknown flag — usage error, never a guessed drill
    }
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(args.wallet)) return null;
  if (args.recipient && !/^0x[0-9a-fA-F]{40}$/.test(args.recipient)) return null;
  if (!args.recipient) args.recipient = args.wallet;
  if (args.relayer && !/^0x[0-9a-fA-F]{40}$/.test(args.relayer)) return null;
  if (!/^https?:\/\//.test(args.base)) return null;
  if (!/^\d*\.?\d+$/.test(args.dustUsdc) || Number(args.dustUsdc) <= 0) return null;
  return args;
}

/* ---------------------------------------------------------------- harness */

let passed = 0;
const failures: string[] = [];
const postRecords: PostRecord[] = [];

function ok(name: string, detail = ""): void {
  passed++;
  console.error(`ok    ${name}${detail ? ` — ${detail}` : ""}`);
}

function check(name: string, cond: boolean, detail = ""): boolean {
  if (cond) {
    ok(name, detail);
    return true;
  }
  failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  return false;
}

function requireCond(name: string, cond: boolean, detail = ""): void {
  if (!check(name, cond, detail)) {
    console.error(
      `\nDESK BATTERY HALT (receipt-grade discipline: a failed check stops the run — runbook §9): ${name}`,
    );
    writeEvidenceAndExit(1, `halt: ${name}`);
  }
}

// Receipt-grade halts are SYNCHRONOUS: the halt writes its evidence and exits
// BEFORE control can continue past the failed check. Lesson of battery-
// 1797191115775 (2026-12-13): the halt was async fire-and-forget, the sync
// continuation ran on, dereferenced the undefined replay-loser (withReplay
// was empty — a 404 refusal carries no replayed flag) and threw BEFORE
// process.exit(1) fired. A §9 halt must file, not segfault. Same shape as
// fail() above: a never-returning body ending in process.exit.
function writeEvidenceAndExit(code: number, verdict: string): never {
  const dirName = `poros-desk-run-${new Date().toISOString().slice(0, 10)}`;
  const outDir = new URL(`../tool-results/${dirName}/`, import.meta.url).pathname;
  mkdirSync(outDir, { recursive: true });
  const outFile = `${outDir}battery-${Date.now()}.json`;
  writeFileSync(
    outFile,
    JSON.stringify(
      {
        tool: "poros-desk-battery",
        capturedAt: evidenceStartedAt,
        verdict,
        lane: "F-304 desk-run runbook Phase E (runbook §7 = change-list §10)",
        scenarioVerdicts: verdicts,
        summary: { passed, failed: failures.length, failures },
        posts: postRecords,
      },
      bigintReplacer,
      2,
    ) + "\n",
  );
  console.error(`[poros-desk-battery] evidence=${outFile}`);
  process.exit(code);
}

const verdicts: Record<string, string> = {};

function requestId(seq: string): string {
  return `dr${new Date().toISOString().slice(0, 10).replaceAll("-", "")}${seq}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------- the client-side pacer
 * Mirrors the server's fixed window (rate-limit.ts: the window anchors at the
 * FIRST request, resetAt = first + 60_000, limit 10, EVERY POST counts). The
 * mirror anchors at our first POST of the window and sleeps +2s past the
 * boundary — the server's window can only close LATER than ours closes. */

class Pacer {
  private windowAnchor: number | null = null;
  private count = 0;
  lastPostAt = 0;

  async admit(): Promise<void> {
    const now = Date.now();
    if (this.windowAnchor === null || now >= this.windowAnchor + 60_000) {
      this.windowAnchor = now;
      this.count = 0;
    }
    if (this.count >= 10) {
      const waitMs = this.windowAnchor + 62_000 - now;
      console.error(`[pacer] window full (${this.count} posts) — sleeping ${Math.ceil(waitMs / 1000)}s for the reset`);
      await sleep(Math.max(waitMs, 1_000));
      this.windowAnchor = Date.now();
      this.count = 0;
    }
    this.count += 1;
    this.lastPostAt = Date.now();
  }

  /** Sleep until the server-side window is GUARANTEED fresh (first post of
   *  the current window + 62s), then re-anchor the mirror. */
  async drainWindow(): Promise<void> {
    if (this.windowAnchor === null) return;
    const waitMs = this.windowAnchor + 62_000 - Date.now();
    if (waitMs > 0) {
      console.error(`[pacer] draining the window before the deliberate burst — ${Math.ceil(waitMs / 1000)}s`);
      await sleep(waitMs);
    }
    this.windowAnchor = Date.now();
    this.count = 0;
  }

  /** Drop the mirror's window state (used after the DELIBERATE overflow in
   *  S4: the mirror must not "wait out" a window the server has already
   *  closed — the recovery probe rides the real Retry-After instead). */
  reset(): void {
    this.windowAnchor = null;
    this.count = 0;
  }
}

const pacer = new Pacer();

/* ------------------------------------------------------------ HTTP helpers */

async function executePost(
  args: Args,
  scenario: number,
  label: string,
  quoteId: string,
  requestIdValue: string,
  opts?: { bypassPacer?: boolean },
): Promise<PostRecord> {
  if (opts?.bypassPacer) {
    // The DELIBERATE overflow (S4's 11th attempt): throttling it client-side
    // would push it past the server window reset and the 429 would never
    // come. This attempt is SUPPOSED to land inside the full window.
    pacer.lastPostAt = Date.now();
  } else {
    await pacer.admit();
  }
  const at = new Date().toISOString();
  const res = await fetch(`${args.base}/api/poros/execute`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${args.wallet}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ quoteId, recipient: args.recipient, requestId: requestIdValue }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const record: PostRecord = {
    at,
    label,
    scenario,
    quoteId,
    requestId: requestIdValue,
    httpStatus: res.status,
    body,
    retryAfter: res.headers.get("retry-after"),
    rlRemaining: res.headers.get("x-ratelimit-remaining"),
    rlLimit: res.headers.get("x-ratelimit-limit"),
  };
  postRecords.push(record);
  console.error(
    `[post] S${scenario} ${label} ${requestIdValue} -> ${res.status} ${
      typeof body.code === "string" ? body.code : typeof body.status === "string" ? body.status : ""
    }${typeof body.replayed === "boolean" ? ` replayed=${body.replayed}` : ""}${
      record.retryAfter !== null ? ` retry-after=${record.retryAfter}` : ""
    }`,
  );
  return record;
}

interface FreshQuote {
  quoteId: string;
  expiry: string;
  anchorBlock: number;
  degraded: boolean;
}

async function freshQuote(args: Args, tokenIn: string, tokenOut: string): Promise<FreshQuote> {
  const res = await fetch(
    `${args.base}/api/quote?chainId=unichain&tokenIn=${tokenIn}&tokenOut=${tokenOut}&amountIn=${encodeURIComponent(args.dustUsdc)}`,
    { signal: AbortSignal.timeout(60_000) },
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const route = body.route as Record<string, unknown> | undefined;
  requireCond(
    "quote setup: sovereign quote issued with a poros venue route",
    res.ok && body.routeSource === "uniswap-v3" && !!route && typeof body.quoteId === "string" && typeof body.expiry === "string",
    `httpStatus=${res.status} routeSource=${String(body.routeSource)} — the desk lane quotes USDC/WETH on unichain (1301)`,
  );
  return {
    quoteId: body.quoteId as string,
    expiry: body.expiry as string,
    anchorBlock: route?.blockNumber as number,
    degraded: route?.degraded as boolean,
  };
}

/** Re-present a request until it resolves to 200 (replayed or the original
 *  resolution). Bounded; honors the 429 window via the pacer. */
async function reconcileUntil200(
  args: Args,
  scenario: number,
  label: string,
  quoteId: string,
  rid: string,
  maxTries = 8,
): Promise<PostRecord> {
  let last: PostRecord | null = null;
  for (let i = 0; i < maxTries; i++) {
    last = await executePost(args, scenario, `${label} reconcile#${i + 1}`, quoteId, rid);
    if (last.httpStatus === 200) return last;
    if (last.httpStatus === 429 && last.retryAfter) await sleep(Number(last.retryAfter) * 1000 + 1_000);
    else await sleep(3_000);
  }
  requireCond(
    `S${scenario}: request resolves inside the retry bound (never an unresolved UNKNOWN — runbook §9)`,
    false,
    `last status ${last?.httpStatus ?? "n/a"}`,
  );
  throw new Error("unreachable");
}

/* --------------------------------------------------------------- scenarios */

async function scenario1(args: Args, tokenIn: string, tokenOut: string): Promise<void> {
  const quote = await freshQuote(args, tokenIn, tokenOut);
  const rid = requestId("s1");
  const nonceBefore = args.relayer ? await readNonce(args.relayer) : null;
  const blockBefore = args.relayer ? await readChainHead() : 0;

  // TWO identical concurrent POSTs — one idempotency key, one claim race.
  const [a, b] = await Promise.all([
    executePost(args, 1, "pair#a", quote.quoteId, rid),
    executePost(args, 1, "pair#b", quote.quoteId, rid),
  ]);

  const withReplay = [a, b].filter((r) => r.body.replayed === true);
  const withoutReplay = [a, b].filter((r) => r.body.replayed !== true);
  requireCond(
    "S1: exactly one claim-winner and one claim-loser in the pair",
    withReplay.length === 1 && withoutReplay.length === 1,
    `replayed flags: ${[a, b].map((r) => String(r.body.replayed ?? "absent")).join(",")} statuses ${a.httpStatus}/${b.httpStatus} legs ${[a, b]
      .map((r) => `${r.httpStatus}:${String(r.body.code ?? (r.body.replayed === true ? "replayed" : "resolved"))}`)
      .join(",")} — both-replayed means the key was NOT fresh; both-fresh is the pre-hardening race alive; a mapped refusal (e.g. QUOTE_NOT_FOUND) on ONE leg means the loser never reached the idempotency gate — the quote row was invisible to the instance that answered (multi-instance topology drift: SQLite is per-machine and the §7 pacing law presupposes ONE instance — fly scale --min=1 --max=1, then re-run; §9 stop-read-file)`,
  );

  const winner = withoutReplay[0];
  const loser = withReplay[0];
  // The winner must resolve (200 confirmed/failed). If its own submit came
  // back UNKNOWN (503), re-present the SAME request — reconciliation, never a
  // second submission (AC-F304-c).
  const winnerFinal = winner.httpStatus === 200 ? winner : await reconcileUntil200(args, 1, "pair#winner", quote.quoteId, rid);
  // The loser replays the winner's stored row — resolve it the same way.
  const loserFinal = loser.httpStatus === 200 ? loser : await reconcileUntil200(args, 1, "pair#loser", quote.quoteId, rid);

  const winnerHashes = new Set(
    [winnerFinal, loserFinal].map((r) => (typeof r.body.txHash === "string" && r.body.txHash ? r.body.txHash : null)).filter((h): h is string => !!h),
  );
  requireCond(
    "S1: ONE distinct txHash across the pair (claim-first once-only)",
    winnerHashes.size === 1,
    `distinct hashes=${winnerHashes.size} — TWO hashes for one idempotency key is the §9 ABORT signature (pre-hardening check-then-insert race)`,
  );
  const winnerExecuteId = winnerFinal.body.executeId;
  requireCond(
    "S1: loser replays the winner's stored row verbatim (same executeId)",
    typeof winnerExecuteId === "string" && winnerFinal.body.executeId === loserFinal.body.executeId,
    `winner=${String(winnerExecuteId)} loser=${String(loserFinal.body.executeId)}`,
  );
  requireCond(
    "S1: loser answers replayed:true with the SAME txHash",
    loserFinal.body.replayed === true && loserFinal.body.txHash === winnerFinal.body.txHash,
    `replayed=${String(loserFinal.body.replayed)} txHashMatch=${String(loserFinal.body.txHash) === String(winnerFinal.body.txHash)}`,
  );
  if (nonceBefore !== null) {
    const relayer = args.relayer as string;
    // The winner's txHash is a string here: the ONE-distinct-hash check above
    // halts unless exactly one string hash spans the pair, and the
    // same-txHash check equates the two legs' values.
    const winnerTxHash = winnerFinal.body.txHash as string;
    // RECEIPT-FIRST (header note): the winner tx must be mined, successful,
    // signed by the relayer, and mined INSIDE the pair window (blockNumber
    // past the pre-pair head). The tx-count read is the corroborator, never
    // the verdict — battery-1797530083212 halted a clean run on a lagging
    // instant read while the receipt sat on chain one second earlier.
    const receipt = await awaitReceiptEvidence(winnerTxHash);
    requireCond(
      "S1: the winner txHash is a mined, successful relayer tx inside the pair window (receipt evidence, runbook §7)",
      !!receipt && receipt.status === "success" && receipt.from.toLowerCase() === relayer.toLowerCase() && receipt.blockNumber > blockBefore,
      receipt
        ? `tx ${winnerTxHash} block ${receipt.blockNumber} status ${receipt.status} from ${receipt.from} (pre-pair head ${blockBefore})`
        : `no receipt visible to the venue RPC within the hunt window for ${winnerTxHash} — cross-check uniscan before any re-run (§9 stop-read-file)`,
    );
    let nonceAfter = nonceBefore;
    for (let i = 0; i < 6; i++) {
      nonceAfter = await readNonce(relayer);
      if (nonceAfter > nonceBefore) break;
      await sleep(5_000);
    }
    if (nonceAfter - nonceBefore >= 2) {
      requireCond(
        "S1: no unexplained relayer tx inside the pair window",
        false,
        `tx-count moved ${nonceBefore} -> ${nonceAfter} with ONE distinct pair hash ${winnerTxHash} — an extra relayer tx in the window is unexplained money movement (§9)`,
      );
    }
    if (nonceAfter - nonceBefore === 1) {
      ok("S1: relayer tx-count corroborates the receipt (delta = 1 across the pair)", `nonce ${nonceBefore} -> ${nonceAfter}`);
    } else if (nonceAfter - nonceBefore <= 0) {
      // The receipt above is confirmed; the bounded count read still trails
      // it. The instrument is the read, not the chain — record, don't fail.
      ok(
        "S1: relayer tx-count read trails the confirmed receipt — receipt is the authority",
        `nonce ${nonceBefore} -> ${nonceAfter} after the bounded poll; receipt block ${receipt?.blockNumber} carries the winner tx ${winnerTxHash} — record the uniscan link in the §10 pack`,
      );
    }
  } else {
    check("S1: relayer tx-count delta — SKIPPED (no --relayer address; capture the explorer evidence manually)", true);
  }
  verdicts["S1 concurrent same-key submits"] = failures.length === 0 ? "expected-matched" : "diverged";
}

async function scenario2(args: Args, tokenIn: string, tokenOut: string): Promise<{ quoteId: string; rid: string }> {
  const quote = await freshQuote(args, tokenIn, tokenOut);
  const expiryMs = new Date(quote.expiry).getTime();
  const waitMs = expiryMs + 2_000 - Date.now();
  console.error(`[s2] waiting past the fixed 90s TTL (expiry ${quote.expiry}) — ${Math.max(Math.ceil(waitMs / 1000), 0)}s`);
  if (waitMs > 0) await sleep(waitMs);

  const rid = requestId("s2");
  const first = await executePost(args, 2, "expired", quote.quoteId, rid);
  requireCond("S2: expired quote answers 400 QUOTE_EXPIRED", first.httpStatus === 400 && first.body.code === "QUOTE_EXPIRED", `status=${first.httpStatus} code=${String(first.body.code)}`);
  requireCond("S2: refusal is retryable:true (re-quote recovery)", first.body.retryable === true, String(first.body.retryable));
  requireCond(
    "S2: the refusal NAMES the expiry timestamp",
    typeof first.body.message === "string" && (first.body.message as string).includes(quote.expiry),
    String(first.body.message ?? "").slice(0, 160),
  );
  requireCond(
    "S2: TTL gate ordered BEFORE the anchor gate (never ANCHOR_STALE text on an expired quote)",
    first.body.code === "QUOTE_EXPIRED",
    "an ANCHOR_STALE answer here would mean the anchor gate answered first — the red-team finding 2 defect",
  );
  // Zero row burned: the SAME request re-presented must fall to the TTL gate
  // AGAIN. The early-replay path sits ahead of the TTL gate, so a replayed:true
  // (or any 200) here would prove the refusal created a claim row.
  const second = await executePost(args, 2, "expired#same-key", quote.quoteId, rid);
  requireCond(
    "S2: re-presenting the SAME request refuses AGAIN — no idempotency key burned (gates ahead of claim)",
    second.httpStatus === 400 && second.body.code === "QUOTE_EXPIRED" && second.body.replayed === undefined,
    `status=${second.httpStatus} code=${String(second.body.code)} replayed=${String(second.body.replayed ?? "absent")}`,
  );
  verdicts["S2 expired-quote execute"] = failures.length === 0 ? "expected-matched" : "diverged";
  return { quoteId: quote.quoteId, rid };
}

async function scenario3(args: Args, tokenIn: string, tokenOut: string): Promise<void> {
  const q3 = await freshQuote(args, tokenIn, tokenOut);
  const r3 = requestId("s3a");
  const leg1 = await executePost(args, 3, "Q3", q3.quoteId, r3);
  requireCond("S3: Q3 resolves to 200", leg1.httpStatus === 200, `status=${leg1.httpStatus}`);
  requireCond("S3: Q3 outcome is a resolved receipt (confirmed)", leg1.body.status === "confirmed", `status=${String(leg1.body.status)}`);
  const t3 = leg1.body.txHash;
  requireCond("S3: Q3 carries its own txHash", typeof t3 === "string" && !!t3, String(t3));

  // Same pair, same size, SAME requestId — a SECOND attempt (finding 1a).
  const q4 = await freshQuote(args, tokenIn, tokenOut);
  const leg2 = await executePost(args, 3, "Q4-same-R", q4.quoteId, r3);
  requireCond("S3: Q4 with the reused requestId executes its OWN swap (200)", leg2.httpStatus === 200, `status=${leg2.httpStatus} code=${String(leg2.body.code ?? "")}`);
  requireCond("S3: Q4 first attempt carries NO replayed flag", leg2.body.replayed === undefined, `replayed=${String(leg2.body.replayed ?? "absent")} — a replay here IS the §9 ABORT signature (pre-hardening receipt laundering)`);
  requireCond(
    "S3: Q4 never answers Q3's stored receipt",
    leg2.body.quoteId === q4.quoteId && leg2.body.txHash !== t3,
    `body.quoteId=${String(leg2.body.quoteId)} txHashDiffers=${String(leg2.body.txHash) !== String(t3)}`,
  );
  requireCond("S3: Q4 outcome is a resolved receipt (confirmed)", leg2.body.status === "confirmed", `status=${String(leg2.body.status)}`);

  // Receipt did not migrate: Q3 re-presented replays ITS OWN stored outcome.
  const q3Replay = await executePost(args, 3, "Q3-replay", q3.quoteId, r3);
  requireCond(
    "S3: Q3 re-presented answers 200 replayed:true with Q3's OWN txHash",
    q3Replay.httpStatus === 200 && q3Replay.body.replayed === true && q3Replay.body.txHash === t3 && q3Replay.body.executeId === leg1.body.executeId,
    `status=${q3Replay.httpStatus} replayed=${String(q3Replay.body.replayed)} sameTx=${String(q3Replay.body.txHash) === String(t3)}`,
  );
  verdicts["S3 cross-quote requestId reuse"] = failures.length === 0 ? "expected-matched" : "diverged";
}

async function scenario4(args: Args, expired: { quoteId: string }, tokenIn: string, tokenOut: string): Promise<void> {
  await pacer.drainWindow();

  // 10 attempts on the expired quote inside ONE fresh window — each refuses
  // and each counts.
  let expiredRefusals = 0;
  for (let i = 1; i <= 10; i++) {
    const rec = await executePost(args, 4, `expired#${i}`, expired.quoteId, requestId(`s4${String(i).padStart(2, "0")}`));
    if (rec.httpStatus === 400 && rec.body.code === "QUOTE_EXPIRED") expiredRefusals += 1;
  }
  requireCond(
    "S4: all 10 attempts answer 400 QUOTE_EXPIRED inside one window",
    expiredRefusals === 10,
    `${expiredRefusals}/10 — a 429 inside the 10 means the window was not fresh; any other code is an unknown posture (§9)`,
  );

  // The 11th attempt — a FRESH valid quote — must trip the limiter BEFORE any
  // gate: 429 RATE_LIMITED with Retry-After and X-RateLimit-Remaining = 0.
  // bypassPacer: this attempt is the deliberate overflow — delaying it
  // client-side would let the window reset and defeat the probe.
  const fresh = await freshQuote(args, tokenIn, tokenOut);
  const eleventh = await executePost(args, 4, "fresh#11th", fresh.quoteId, requestId("s411"), { bypassPacer: true });
  pacer.reset();
  requireCond("S4: the 11th attempt answers 429 RATE_LIMITED", eleventh.httpStatus === 429 && eleventh.body.code === "RATE_LIMITED", `status=${eleventh.httpStatus} code=${String(eleventh.body.code ?? "")}`);
  requireCond("S4: Retry-After header present and positive", eleventh.retryAfter !== null && Number(eleventh.retryAfter) > 0, String(eleventh.retryAfter));
  requireCond("S4: X-RateLimit-Remaining = 0", eleventh.rlRemaining === "0", String(eleventh.rlRemaining));
  requireCond("S4: X-RateLimit-Limit = 10 (the tightest limiter on the API)", eleventh.rlLimit === "10", String(eleventh.rlLimit));

  // Recovery probe — on the EXPIRED quote (zero inventory cost): the window
  // has reset, so the answer returns to 400 QUOTE_EXPIRED, never 429.
  const retrySec = Number(eleventh.retryAfter ?? "60");
  console.error(`[s4] honoring Retry-After ${retrySec}s before the recovery probe`);
  await sleep(retrySec * 1000 + 2_000);
  const recovery = await executePost(args, 4, "expired#recovery", expired.quoteId, requestId("s4rec"));
  requireCond(
    "S4: after the window resets the limiter is recovered (400 again, not 429)",
    recovery.httpStatus === 400 && recovery.body.code === "QUOTE_EXPIRED",
    `status=${recovery.httpStatus} code=${String(recovery.body.code ?? "")} — a 429 here means the fixed window did not reset as stated`,
  );
  verdicts["S4 rate-limit probe"] = failures.length === 0 ? "expected-matched" : "diverged";
}

/* -------------------------------------------- optional on-chain evidence */

/** Venue head at a moment — the pair-window anchor for the receipt evidence
 *  (a winner tx mined INSIDE the pair must land at a block past this head). */
async function readChainHead(): Promise<number> {
  const client = venuePublicClient("unichain" as ChainId);
  requireCond("head evidence: venue client available for 1301", !!client, "uniswap-v3.ts venuePublicClient");
  try {
    return Number(await (client as NonNullable<typeof client>).getBlockNumber());
  } catch (err) {
    requireCond(
      "head evidence: venue head read on 1301",
      false,
      `transport fault — the anchor is UNKNOWN, never a guessed number: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Receipt hunt with a bounded window (the lag lesson applies to the receipt
 *  read too — same load-balanced RPC): null means "not visible to this
 *  instrument within the window" — UNKNOWN, never a verified negative. */
async function awaitReceiptEvidence(
  txHash: string,
  tries = 10,
): Promise<{ status: "success" | "reverted"; from: string; blockNumber: number } | null> {
  const client = venuePublicClient("unichain" as ChainId);
  requireCond("receipt evidence: venue client available for 1301", !!client, "uniswap-v3.ts venuePublicClient");
  for (let i = 0; i < tries; i++) {
    try {
      const receipt = await (client as NonNullable<typeof client>).getTransactionReceipt({ hash: txHash as `0x${string}` });
      if (receipt) {
        return {
          status: receipt.status === "success" || receipt.status === "0x1" ? "success" : "reverted",
          from: receipt.from,
          blockNumber: Number(receipt.blockNumber),
        };
      }
    } catch {
      // transport fault — never laundered into a verified negative (§7
      // three-state contract); keep hunting inside the window.
    }
    await sleep(4_000);
  }
  return null;
}

async function readNonce(address: string): Promise<number> {
  const client = venuePublicClient("unichain" as ChainId);
  requireCond("nonce evidence: venue client available for 1301", !!client, "uniswap-v3.ts venuePublicClient");
  const nonce = await (client as NonNullable<typeof client>).getTransactionCount({ address: address as `0x${string}`, blockTag: "latest" });
  return Number(nonce);
}

/* ------------------------------------------------------------------ main */

let evidenceStartedAt = "";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return;
  }
  const args = parseArgs(argv);
  if (!args) fail(`invalid arguments\n${USAGE}`, 2);
  evidenceStartedAt = new Date().toISOString();

  const tokenIn = args.reverse ? "WETH" : "USDC";
  const tokenOut = args.reverse ? "USDC" : "WETH";

  // COST GATE — stated up front, never silent (runbook §4/§6 discipline).
  const costLegs = (args.scenarios.includes(1) ? 1 : 0) + (args.scenarios.includes(3) ? 2 : 0);
  console.error(`[poros-desk-battery] base=${args.base} wallet=0x${args.wallet.replace(/^0x/, "").slice(0, 6)}... recipient=0x${args.recipient.replace(/^0x/, "").slice(0, 6)}... dust=${args.dustUsdc} ${tokenIn} per leg (${tokenIn}->${tokenOut}, chain 1301 Unichain Sepolia TESTNET)`);
  console.error(`[poros-desk-battery] cost: ${costLegs} dust leg(s) of ${args.dustUsdc} ${tokenIn} (S1: 1, S3: 2, S2/S4: zero) — every leg strictly below the approved 10 USD ceiling`);
  console.error(`[poros-desk-battery] pacing law: per-bearer 10/min fixed window mirrored client-side; every POST counts`);
  if (costLegs > 0 && !args.yes) {
    fail(
      `this battery spends relayer inventory (${costLegs} leg(s)). Re-run with --yes (or POROS_BATTERY_CONFIRM=DUST-OK) after Phase B funding verified clean.`,
      2,
    );
  }

  let expiredQuote: { quoteId: string } | null = null;

  for (const scenario of args.scenarios) {
    console.error(`\n===== SCENARIO ${scenario} =====`);
    if (scenario === 1) await scenario1(args, tokenIn, tokenOut);
    if (scenario === 2) {
      const s2 = await scenario2(args, tokenIn, tokenOut);
      expiredQuote = { quoteId: s2.quoteId };
    }
    if (scenario === 3) await scenario3(args, tokenIn, tokenOut);
    if (scenario === 4) {
      if (!expiredQuote) {
        console.error("[s4] no expired quote carried over from S2 — issuing one and waiting past the TTL");
        const q = await freshQuote(args, tokenIn, tokenOut);
        const waitMs = new Date(q.expiry).getTime() + 2_000 - Date.now();
        if (waitMs > 0) await sleep(waitMs);
        expiredQuote = { quoteId: q.quoteId };
      }
      await scenario4(args, expiredQuote, tokenIn, tokenOut);
    }
  }

  console.error("\n===== SUMMARY =====");
  for (const [name, v] of Object.entries(verdicts)) console.error(`${v === "expected-matched" ? "ok  " : "FAIL"}  ${name}: ${v}`);
  await writeEvidenceAndExit(failures.length === 0 ? 0 : 1, failures.length === 0 ? "all scenarios expected-matched" : "diverged");
}

void main();
