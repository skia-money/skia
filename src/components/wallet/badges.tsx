import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { CHAINS } from "@/lib/wallet-types";
import type { ChainId } from "@/lib/wallet-types";

/** Ice for Sovereign/Tor, pending amber for Edge/x402 — the Skia brand palette rule. */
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
        className={cn("border-ice/40 bg-ice/10 text-ice", className)}
      >
        {compact ? "Sovereign" : "Sovereign · free"}
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className={cn("border-pending/40 bg-pending/10 text-pending", className)}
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

/* Flat brand tones for tiers: no gradients, ruled badge shapes. */
const tierStyles: Record<string, string> = {
  Gold: "border-pending/50 bg-pending/15 text-pending",
  Silver: "border-ash/40 bg-ash/10 text-ash",
  Bronze: "border-pending/30 bg-pending/10 text-pending/80",
  None: "border-border/60 bg-muted/30 text-muted-foreground",
};

export function TierBadge({ tier, className }: { tier: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn(tierStyles[tier] ?? tierStyles.None, className)}>
      {tier}
    </Badge>
  );
}
