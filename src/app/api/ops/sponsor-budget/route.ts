/**
 * GET  /api/ops/sponsor-budget — live desk sponsorship-budget telemetry
 *      (paymaster float, SPONSOR lane headroom, per-wallet draw, alerts).
 *      Read-only; exposes addresses and balances only — never keys.
 *
 * POST /api/ops/sponsor-budget — trigger the bounded auto-refill now
 *      (float below floor → top up from the SPONSOR lane, daily-capped,
 *      receipt-checked, ledger-audited). Fail-closed gate: disabled unless
 *      SKIA_OPS_TOKEN is set AND the caller sends it as `x-skia-ops-token`.
 *
 * Designed to be called by an external cron/monitor every minute:
 *   GET  → alert codes in the response; exit criteria for paging.
 *   POST → one bounded refill attempt per call (idempotent when float is ok).
 */
import { NextResponse } from "next/server";
import { sponsorBudgetStatus, autoRefill } from "@/lib/server/sponsor-budget";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const status = await sponsorBudgetStatus();
    return NextResponse.json(status);
  } catch (err) {
    return NextResponse.json(
      {
        error: "SPONSOR_BUDGET_UNAVAILABLE",
        message: (err as Error).message,
      },
      { status: 503 }
    );
  }
}

export async function POST(req: Request) {
  const expected = process.env.SKIA_OPS_TOKEN?.trim();
  if (!expected) {
    return NextResponse.json(
      {
        error: "OPS_REFILL_DISABLED",
        message:
          "Auto-refill trigger is disabled: set SKIA_OPS_TOKEN (operator secret) to enable POST, then call with header x-skia-ops-token.",
      },
      { status: 503 }
    );
  }
  const got = req.headers.get("x-skia-ops-token");
  if (got !== expected) {
    return NextResponse.json({ error: "UNAUTHORIZED", message: "Bad or missing x-skia-ops-token." }, { status: 401 });
  }
  try {
    const result = await autoRefill();
    return NextResponse.json(result, { status: result.state === "error" ? 502 : 200 });
  } catch (err) {
    return NextResponse.json({ error: "REFILL_FAILED", message: (err as Error).message }, { status: 502 });
  }
}
