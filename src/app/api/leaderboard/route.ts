import { NextRequest, NextResponse } from "next/server";
import { Leaderboard } from "@/lib/wallet-types";
import { authenticateRequest, unauthorized } from "@/lib/server/auth";
import { ensureLeaderboardSeed } from "@/lib/server/seed";
import { buildTierStatus, rebateRateOf } from "@/lib/server/tier";
import { db } from "@/lib/db";
import { formatUsd } from "@/lib/server/quote-math";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  await ensureLeaderboardSeed();
  const you = await buildTierStatus(bearer);
  const profiles = await db.tierProfile.findMany();
  const yourProfile = profiles.find((p) => p.agentId.toLowerCase() === bearer.toLowerCase());

  const entries = profiles
    .map((p) => {
      const volume = parseFloat(p.volume24h || "0");
      const tier = p.currentTier;
      return {
        agentId: p.agentId,
        volume: volume.toFixed(2),
        rebateEarned: formatUsd(volume * rebateRateOf(tier)),
        tier: (tier === "None" ? "Bronze" : tier) as "Bronze" | "Silver" | "Gold",
        lastClaimed: null,
        isYou: p.agentId.toLowerCase() === bearer.toLowerCase(),
      };
    })
    .sort((a, b) => parseFloat(b.volume) - parseFloat(a.volume))
    .map((entry, index) => ({ ...entry, rank: index + 1 }));

  if (!yourProfile && you) {
    const volume = parseFloat(you.volume24h || "0");
    entries.push({
      agentId: bearer,
      volume: volume.toFixed(2),
      rebateEarned: formatUsd(volume * rebateRateOf(you.currentTier)),
      tier: (you.currentTier === "None" ? "Bronze" : you.currentTier) as "Bronze" | "Silver" | "Gold",
      lastClaimed: null,
      isYou: true,
      rank: entries.length + 1,
    });
  }

  const leaderboard: Leaderboard = { period: "24h", topAgents: entries };
  return NextResponse.json(leaderboard);
}
