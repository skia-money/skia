import { NextRequest, NextResponse } from "next/server";
import { errorResponse, forbidden, authenticateRequest, sameAddress, unauthorized } from "@/lib/server/auth";
import { buildTierStatus } from "@/lib/server/tier";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ agentId: string }> }
) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();
  const { agentId } = await ctx.params;
  if (!sameAddress(bearer, agentId)) {
    return forbidden("Agents can only query their own tier status.");
  }
  const status = await buildTierStatus(agentId);
  return NextResponse.json(status);
}
