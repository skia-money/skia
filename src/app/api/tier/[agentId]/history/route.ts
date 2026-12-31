import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { errorResponse, forbidden, authenticateRequest, sameAddress, unauthorized } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ agentId: string }> }
) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();
  const { agentId } = await ctx.params;
  if (!sameAddress(bearer, agentId)) {
    return forbidden("Agents can only query their own tier history.");
  }
  const rows = await db.tierHistoryRecord.findMany({
    where: { agentId },
    orderBy: { effectiveAt: "desc" },
  });
  return NextResponse.json({
    records: rows.map((r) => ({
      auditId: r.auditId,
      agentId: r.agentId,
      oldTier: r.oldTier,
      newTier: r.newTier,
      reason: r.reason,
      metricsSnapshot: safeParse(r.metricsSnapshot),
      effectiveAt: r.effectiveAt.toISOString(),
    })),
  });
}

function safeParse(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
