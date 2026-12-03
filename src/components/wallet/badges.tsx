import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { CHAINS } from "@/lib/wallet-types";
import type { ChainId } from "@/lib/wallet-types";

/** Violet for Sovereign/Tor, amber for Edge/x402 — the palette rule of this app. */
export function LayerBadge({
  layer,
  compact = false,
  className,
}: {
  layer: "sovereign" | "edge";
  compact?: boolean;
  className?: string;
}) {
  if (layer === "sovereign") {
    return (
      <Badge
        variant="outline"
        className={cn("border-violet-500/40 bg-violet-500/10 text-violet-300", className)}
      >
        {compact ? "Sovereign" : "Sovereign · free"}
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className={cn("border-amber-500/40 bg-amber-500/10 text-amber-300", className)}
    >
      {compact ? "Edge" : "Edge · x402 paid"}
    </Badge>
  );
}

export function ChainBadge({ chain, className }: { chain: ChainId; className?: string }) {
  const meta = CHAINS[chain];
  const dormant = meta.status === "dormant";
  return (
    <Badge variant="outline" className={cn("gap-1.5 border-border/60 text-muted-foreground", className)}>
      {meta.name}
      <span className="font-mono text-[10px] opacity-70">{meta.chainIdNumeric}</span>
      {dormant && (
        <span className="rounded bg-muted px-1 py-px text-[9px] font-medium uppercase tracking-wide opacity-80">
          dormant
        </span>
      )}
    </Badge>
  );
}

const tierStyles: Record<string, string> = {
  Gold: "border-amber-400/50 bg-gradient-to-r from-amber-500/25 to-yellow-300/10 text-amber-300",
  Silver: "border-zinc-300/40 bg-zinc-200/10 text-zinc-200",
  Bronze: "border-amber-700/50 bg-amber-700/15 text-amber-500",
  None: "border-border/60 bg-muted/30 text-muted-foreground",
};

export function TierBadge({ tier, className }: { tier: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn(tierStyles[tier] ?? tierStyles.None, className)}>
      {tier}
    </Badge>
  );
}
