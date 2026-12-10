/**
 * POST /api/poros/execute — the F-304 EXECUTION lane endpoint (chunk 5 part 2,
 * 2026-12-09). Additive surface: commit/reveal is untouched and keeps
 * declining venue routes (change-list §5 second bullet) — this is the OTHER
 * path, the one that accepts ONLY venue-route rows.
 *
 * Request:  { quoteId, recipient, requestId } (all required).
 * Auth:     bearer (mirrors POST /quote edge-layer posture). Execution spends
 *           relayer inventory — it is never an anonymous surface.
 * Refusals (one meaning per code, per the registry):
 *   501 NOT_IMPLEMENTED    — path gated off (POROS_EXECUTE_ENABLED) / no
 *                            anchor policy pinned / unevaluatable ceiling.
 *   403 FORBIDDEN          — dev relayer key on a public venue net.
 *   404 QUOTE_NOT_FOUND    — unknown quoteId.
 *   400 QUOTE_NOT_EXECUTABLE — row is not a stored venue-route row (relayer
 *                            signed quotes belong to commit/reveal, §5).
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
 * DESIGN INTENT throughout (poros-f304-scoping.md §3); the operator gates
 * (economics §7, funded desk run §8) remain OPEN — the endpoint refuses
 * fail-closed until POROS_EXECUTE_ENABLED is set on an operator-controlled
 * deployment.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, getBearerAddress, unauthorized } from "@/lib/server/auth";
import { ChainError } from "@/lib/server/chain/errors";
import { executeVenueRoute } from "@/lib/server/poros/execute";
import { UpstreamUnreachableError } from "@/lib/server/poros/route-adapter";

const schema = z.object({
  quoteId: z.string().min(1).max(64),
  recipient: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "recipient must be a 0x-prefixed 20-byte address"),
  requestId: z.string().min(1).max(200),
});

export async function POST(req: NextRequest) {
  const bearer = getBearerAddress(req);
  if (!bearer) return unauthorized();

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
    return NextResponse.json(answer.body, { status: answer.httpStatus });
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
