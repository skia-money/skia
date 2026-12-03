"use client";

import { useEffect } from "react";
import { Crown, RefreshCw, TrendingUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { TierBadge } from "./badges";
import { fmtAmount, fmtUsd } from "./lib";
import { useWalletStore } from "./use-wallet";

export function TierCard() {
  const tier = useWalletStore((s) => s.tier);
  const loading = useWalletStore((s) => s.tierLoading);
  const loadTier = useWalletStore((s) => s.loadTier);

  useEffect(() => {
    void loadTier();
  }, [loadTier]);

  const next = tier?.nextThreshold ?? null;

  return (
    <Card className="border-border/60 bg-card gap-4 py-4 sm:gap-6 sm:py-6">
      <CardHeader className="px-4 pb-0 sm:px-6">
        <div className="flex items-center justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <Crown aria-hidden className="size-4 text-amber-300" />
              Agent Tier
            </CardTitle>
            <CardDescription>Volume-based tiering</CardDescription>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh tier status"
            onClick={() => void loadTier()}
            className="size-8"
          >
            <RefreshCw aria-hidden className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 px-4 pb-2 sm:px-6">
        {tier ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TierBadge tier={tier.currentTier} className="px-2.5 py-1 text-sm" />
              <div className="flex items-center gap-4 text-xs text-muted-foreground">
                <span>
                  paid quotes 24h:{" "}
                  <span className="font-mono tabular-nums text-foreground">{tier.paidQuotes24h}</span>
                </span>
                <span>
                  vol 24h: <span className="font-mono tabular-nums text-foreground">{fmtUsd(tier.volume24h)}</span>
                </span>
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <TrendingUp aria-hidden className="size-3.5" />
                  {next ? `${fmtAmount(next.threshold, 0)} USD → ${next.tier}` : "Top tier reached — Gold"}
                </span>
                <span className="font-mono tabular-nums">{next ? `${Math.round(tier.progressPct)}%` : "100%"}</span>
              </div>
              <Progress
                aria-label="Progress to next tier"
                value={next ? tier.progressPct : 100}
                className="h-1.5 bg-amber-500/15 [&>div]:bg-amber-400"
              />
            </div>
            <p className="text-[11px] text-muted-foreground">Rebates feature-flagged · planned v1.8.0</p>
          </>
        ) : (
          <p className="py-4 text-center text-sm text-muted-foreground">
            {loading ? "Loading tier…" : "Tier data unavailable."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
