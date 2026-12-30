import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { errorResponse, authenticateRequest, sameAddress, unauthorized } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ subscriptionId: string }> }
) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();
  const { subscriptionId } = await ctx.params;

  const sub = await db.webhookSubscription.findUnique({ where: { id: subscriptionId } });
  if (!sub || !sameAddress(sub.agentId, bearer)) {
    return errorResponse(404, "SUBSCRIPTION_NOT_FOUND", `No webhook subscription "${subscriptionId}" for this agent.`);
  }
  await db.webhookSubscription.delete({ where: { id: sub.id } });
  return new NextResponse(null, { status: 204 });
}
