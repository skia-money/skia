import { db } from "@/lib/db";
import { AGENT_TIERS, TierName, TierStatus } from "@/lib/wallet-types";
import { newId } from "@/lib/server/ids";
import { formatUsd } from "@/lib/server/quote-math";
import type { TierProfile } from "@prisma/client";
import type { TxClient } from "@/lib/server/prisma-tx";

export async function getOrCreateTierProfile(agentId: string): Promise<TierProfile> {
  const existing = await db.tierProfile.findUnique({ where: { agentId } });
  if (existing) return existing;
  return db.tierProfile.create({ data: { agentId } });
}

export function tierForVolume(volume: number): TierName {
  if (volume >= 10000) return "Gold";
  if (volume >= 1000) return "Silver";
  if (volume >= 100) return "Bronze";
  return "None";
}

interface TierSnapshot {
  volume24h: string;
  paidQuotes24h: number;
}

async function auditTierChange(
  create: (data: {
    id: string;
    auditId: string;
    agentId: string;
    oldTier: string;
    newTier: string;
    reason: string;
    metricsSnapshot: string;
    effectiveAt: Date;
  }) => Promise<unknown>,
  agentId: string,
  oldTier: string,
  newTier: string,
  reason: string,
  snapshot: TierSnapshot
): Promise<void> {
  await create({
    id: newId("thr"),
    auditId: newId("aud"),
    agentId,
    oldTier,
    newTier,
    reason,
    metricsSnapshot: JSON.stringify({
      volume24h: snapshot.volume24h,
      paidQuotes24h: snapshot.paidQuotes24h,
    }),
    effectiveAt: new Date(),
  });
}

/** Add USD volume to an agent's 24h rolling volume, then recompute tier (+audit trail). */
export async function recordVolumeAndRecomputeTier(
  agentId: string,
  usdDelta: number,
  reason = "volume threshold crossed"
): Promise<{ tier: TierName; changed: boolean }> {
  const profile = await getOrCreateTierProfile(agentId);
  const newVolume = parseFloat(profile.volume24h || "0") + usdDelta;
  const volume24h = formatUsd(newVolume);
  const updated = await db.tierProfile.update({
    where: { agentId },
    data: { volume24h },
  });
  const next = tierForVolume(newVolume);
  if (next === updated.currentTier) return { tier: next, changed: false };
  await db.tierProfile.update({ where: { agentId }, data: { currentTier: next } });
  await auditTierChange(
    async (data) => {
      await db.tierHistoryRecord.create({ data });
    },
    agentId,
    updated.currentTier,
    next,
    reason,
    { volume24h, paidQuotes24h: updated.paidQuotes24h }
  );
  return { tier: next, changed: true };
}

/** In-transaction variant for the reveal settlement path (SQLite single-writer safety). */
export async function recordVolumeAndRecomputeTierTx(
  tx: TxClient,
  agentId: string,
  usdDelta: number,
  reason = "volume threshold crossed"
): Promise<{ tier: TierName; changed: boolean }> {
  const existing = await tx.tierProfile.findUnique({ where: { agentId } });
  const newVolume = parseFloat(existing?.volume24h ?? "0") + usdDelta;
  const volume24h = formatUsd(newVolume);
  const base = existing
    ? await tx.tierProfile.update({ where: { agentId }, data: { volume24h } })
    : await tx.tierProfile.create({ data: { agentId, volume24h } });
  const next = tierForVolume(newVolume);
  if (next === base.currentTier) return { tier: next, changed: false };
  await tx.tierProfile.update({ where: { agentId }, data: { currentTier: next } });
  await auditTierChange(
    async (data) => {
      await tx.tierHistoryRecord.create({ data });
    },
    agentId,
    base.currentTier,
    next,
    reason,
    { volume24h, paidQuotes24h: base.paidQuotes24h }
  );
  return { tier: next, changed: true };
}

export async function buildTierStatus(agentId: string): Promise<TierStatus> {
  const profile = await getOrCreateTierProfile(agentId);
  const volume = parseFloat(profile.volume24h || "0");
  const next = AGENT_TIERS.find((t) => volume < t.threshold);
  return {
    agentId,
    currentTier: profile.currentTier as TierName,
    paidQuotes24h: profile.paidQuotes24h,
    volume24h: profile.volume24h,
    fraudScore: 0,
    latencyScoreMs: 0,
    nextThreshold: next
      ? { tier: next.name, threshold: next.threshold, rebateRate: next.rebateRate }
      : null,
    progressPct: next
      ? Math.min(100, Math.round((volume / next.threshold) * 1000) / 10)
      : 100,
  };
}

export function rebateRateOf(tier: string): number {
  const found = AGENT_TIERS.find((t) => t.name === tier);
  return found ? parseFloat(found.rebateRate) / 100 : 0;
}
