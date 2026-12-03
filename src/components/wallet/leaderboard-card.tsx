"use client";

import { useEffect } from "react";
import { Trophy } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { Leaderboard } from "@/lib/wallet-types";
import { TierBadge } from "./badges";
import { fmtUsd, truncateAddr } from "./lib";
import { useWalletStore } from "./use-wallet";

export function LeaderboardCard() {
  const leaderboard = useWalletStore((s) => s.leaderboard);
  const loading = useWalletStore((s) => s.leaderboardLoading);

  const agents: Leaderboard["topAgents"] = leaderboard?.topAgents ?? [];

  return (
    <Card className="border-border/60 bg-card gap-4 py-4 sm:gap-6 sm:py-6">
      <CardHeader className="px-4 pb-0 sm:px-6">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <Trophy aria-hidden className="size-4 text-amber-300" />
            Leaderboard
          </CardTitle>
          <CardDescription>
            Top agents by 24h volume{leaderboard?.period ? ` · ${leaderboard.period}` : ""}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-2 sm:px-6">
        {loading && agents.length === 0 ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10 rounded-lg" />
            ))}
          </div>
        ) : agents.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">Leaderboard unavailable.</p>
        ) : (
          <ol className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
            {agents.map((a) => (
              <li
                key={`${a.rank}-${a.agentId}`}
                className={cn(
                  "flex items-center gap-3 rounded-lg border px-3 py-2 text-sm",
                  a.isYou ? "border-emerald-500/40 bg-emerald-500/10" : "border-border/40",
                )}
              >
                <span className="w-7 shrink-0 font-mono text-xs text-muted-foreground">#{a.rank}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-xs">
                  {truncateAddr(a.agentId)}
                  {a.isYou && (
                    <span className="ml-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                      You
                    </span>
                  )}
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums">{fmtUsd(a.volume)}</span>
                <TierBadge tier={a.tier} className="hidden shrink-0 sm:inline-flex" />
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
