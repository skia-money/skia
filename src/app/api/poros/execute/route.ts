/**
 * POST /api/poros/execute — the F-304 EXECUTION lane endpoint (chunk 5 part 2,
 * 2026-12-09). Additive surface: commit/reveal is untouched and keeps
 * declining venue routes (change-list §5 second bullet) — this is the OTHER
 * path, the one that accepts ONLY venue-route rows.
 *
 * Request:  { quoteId, recipient, requestId } (all required); optional
 *           slippageBps (SP-03/MG1-5 caller override — integer in
 *           [0, desk policy], number or digit string; SP-03b: the desk
 *           policy — POROS_SLIPPAGE_BPS env else 50 bps — is BOTH the
 *           default and the ceiling, TIGHTEN-ONLY; loosening beyond it
 *           requires an explicit operator env change; refused
 *           INVALID_PARAM, never clamped; omitted = the desk policy).
 * Auth:     bearer (mirrors POST /quote edge-layer posture). Execution spends
 *           relayer inventory — it is never an anonymous surface.
 * Refusals (one meaning per code, per the registry):
 *   501 NOT_IMPLEMENTED    — path gated off (POROS_EXECUTE_ENABLED) / no
 *                            anchor policy pinned / unevaluatable ceiling /
 *                            misconfigured POROS_SLIPPAGE_BPS (fail-closed
 *                            under an unstated slippage policy, SP-03).
 *   403 FORBIDDEN          — dev relayer key on a public venue net.
 *   429 RATE_LIMITED       — per-bearer execution limiter, 10/min (the
 *                            tightest on the API: execution spends relayer
 *                            inventory; quote is 100/min, commit 1000/min).
 *   404 QUOTE_NOT_FOUND    — unknown quoteId.
 *   400 QUOTE_EXPIRED      — the stored quote's wall-clock TTL has passed
 *                            (same code, field and recovery as the commit
 *                            path — uniform across lanes; re-quote).
 *   400 QUOTE_NOT_EXECUTABLE — row is not a stored venue-route row (relayer
 *                            signed quotes belong to commit/reveal, §5); a
 *                            stored amountOutRaw that is not a canonical
 *                            positive integer (SP-03 payload-integrity law).
 *   400 INVALID_PARAM      — malformed body, or slippageBps outside the
 *                            enforceable policy (integer [0, desk policy —
 *                            POROS_SLIPPAGE_BPS else 50; SP-03b
 *                            tighten-only] — refused, never clamped).
 *   503 ANCHOR_STALE       — AC-F304-a: anchor lag over either axis; re-quote.
 *   400 CEILING_EXCEEDED   — AC-F304-b: degraded-route notional over the dust
 *                            ceiling; re-quote non-degraded or reduce size.
 *   503 RELAYER_INVENTORY  — venue-side balance/allowance unprovisioned
 *                            (funded-desk-run prerequisite, scoping §8).
 *   503 UPSTREAM_UNREACHABLE — venue transport UNKNOWN (pre- or post-submit);
 *                            the submission evidence is stored under the
 *                            idempotency key — re-present the SAME request to
 *                            reconcile, never blind-resubmit (AC-F304-c).
 * Resolved outcomes answer 200 with an explicit status field
 * ("confirmed" | "failed") — the outcome is a resolved fact, and the body
 * carries the route facts + tx hash + evidence pack (scoping §3 step 6).
 *
 * Enablement remains operator-gated: the funded desk run (§8) is the open
 * gate; the economics decision is recorded in scoping §7 (2026-12-10). The
 * endpoint refuses fail-closed until POROS_EXECUTE_ENABLED is set on an
 * operator-controlled deployment.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, authenticateRequest, unauthorized } from "@/lib/server/auth";
import { checkRateLimit, rateLimitHeaders } from "@/lib/server/rate-limit";
import { ChainError } from "@/lib/server/chain/errors";
import { executeVenueRoute } from "@/lib/server/poros/execute";
import { UpstreamUnreachableError } from "@/lib/server/poros/route-adapter";

const schema = z.object({
  quoteId: z.string().min(1).max(64),
  recipient: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "recipient must be a 0x-prefixed 20-byte address"),
  requestId: z.string().min(1).max(200),
  // SP-03/MG1-5 optional caller override. SHAPE law here (number or digit
  // string); the VALUE law (integer in [0, desk policy — POROS_SLIPPAGE_BPS
  // else 50; SP-03b tighten-only: the desk policy is default AND ceiling])
  // lives in the service layer so every surface inherits it (SP-05 choke
  // placement) — out-of-policy values refuse INVALID_PARAM there.
  slippageBps: z.union([z.number(), z.string()]).optional(),
});

const EXECUTE_WINDOW_MS = 60_000;
/** Execution spends relayer inventory — the tightest limiter on the API
 *  (red-team hardening, 2026-12-10): quote runs 100/min, commit 1000/min;
 *  execute is 10/min per bearer. UNKNOWN reconciliation replays (re-present
 *  the SAME request with backoff) fit comfortably inside the window. */
const EXECUTE_BURST_LIMIT = 10;

export async function POST(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`poros-execute:${bearer.toLowerCase()}`, EXECUTE_BURST_LIMIT, EXECUTE_WINDOW_MS);
  const rlHeaders = rateLimitHeaders(rl);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", `Execution rate limit exceeded (${EXECUTE_BURST_LIMIT}/min per bearer) — execution spends relayer inventory. Retry after the window.`, {
      retryable: true,
      headers: { ...rlHeaders, "Retry-After": String(rl.retryAfter) },
    });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, "INVALID_PARAM", "Request body must be JSON: { quoteId, recipient, requestId }.", {
      retryable: false,
    });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(
      400,
      "INVALID_PARAM",
      parsed.error.issues[0]?.message ?? "Expected { quoteId, recipient, requestId } (all required).",
      { retryable: false }
    );
  }

  try {
    const answer = await executeVenueRoute(parsed.data);
    return NextResponse.json(answer.body, { status: answer.httpStatus, headers: rlHeaders });
  } catch (err) {
    if (err instanceof UpstreamUnreachableError) {
      // Defensive: adapter-layer UNKNOWN mapped to the registry row (the
      // executor itself maps its own faults; this keeps the boundary honest).
      return errorResponse(
        503,
        "UPSTREAM_UNREACHABLE",
        `Venue lane UNKNOWN during execution (${err.stage}): ${err.detail}. Retry with backoff; never blind-resubmit.`,
        { retryable: true }
      );
    }
    if (err instanceof ChainError) {
      return errorResponse(err.status, err.code, err.message, { retryable: err.retryable });
    }
    throw err;
  }
}
