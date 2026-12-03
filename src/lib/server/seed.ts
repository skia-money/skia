import { db } from "@/lib/db";
import { newId } from "@/lib/server/ids";
import { formatUsd } from "@/lib/server/quote-math";
import { tierForVolume } from "@/lib/server/tier";

interface FakeAgent {
  address: string;
  volume: number;
  paidQuotes: number;
  label: string;
}

const FAKE_AGENTS: FakeAgent[] = [
  { address: "0x9f8c1d2b3a4e5f60718293a4b5c6d7e8f9012a3b", volume: 24800, paidQuotes: 412, label: "Helix MEV Desk" },
  { address: "0x1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d", volume: 15300, paidQuotes: 261, label: "Obsidian Solver" },
  { address: "0x5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b", volume: 8720, paidQuotes: 158, label: "Quanta Arbitrage Bot" },
  { address: "0xf00dcafe1234567890abcdef1234567890abcdef", volume: 4250, paidQuotes: 96, label: "Nova Market Maker" },
  { address: "0xabcdef0123456789abcdef0123456789abcdef01", volume: 1780, paidQuotes: 54, label: "Grimoir Aggregator" },
  { address: "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef", volume: 645, paidQuotes: 31, label: "Sable Router v3" },
  { address: "0x1234567890abcdef1234567890abcdef12345678", volume: 219, paidQuotes: 12, label: "Kestrel DCA Agent" },
  { address: "0xcafebabe00000000000000000000000000001111", volume: 74, paidQuotes: 4, label: "Mica Test Agent" },
];

let seeded = false;

/** Idempotent: tops the fake leaderboard up to 8 non-user agents. */
export async function ensureLeaderboardSeed(): Promise<void> {
  if (seeded) return;
  const addresses = FAKE_AGENTS.map((a) => a.address);
  const existingCount = await db.tierProfile.count({ where: { agentId: { in: addresses } } });
  if (existingCount < FAKE_AGENTS.length) {
    for (const agent of FAKE_AGENTS) {
      const tier = tierForVolume(agent.volume);
      const existing = await db.tierProfile.findUnique({ where: { agentId: agent.address } });
      if (existing) continue;
      await db.tierProfile.create({
        data: {
          agentId: agent.address,
          currentTier: tier,
          volume24h: formatUsd(agent.volume),
          paidQuotes24h: agent.paidQuotes,
        },
      });
      if (tier !== "None") {
        await db.tierHistoryRecord.create({
          data: {
            id: newId("thr"),
            auditId: newId("aud"),
            agentId: agent.address,
            oldTier: "None",
            newTier: tier,
            reason: "volume threshold crossed",
            metricsSnapshot: JSON.stringify({
              volume24h: formatUsd(agent.volume),
              paidQuotes24h: agent.paidQuotes,
              seeded: true,
              label: agent.label,
            }),
            effectiveAt: new Date(Date.now() - Math.floor(Math.random() * 20 + 1) * 3600_000),
          },
        });
      }
    }
  }
  seeded = true;
}

export const LEADERBOARD_SEED_SIZE = FAKE_AGENTS.length;
