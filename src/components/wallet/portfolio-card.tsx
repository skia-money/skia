"use client";

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Droplets, Link2, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CHAINS } from "@/lib/wallet-types";
import type { BalanceEntry, ChainId } from "@/lib/wallet-types";
import { fmtAmount, fmtUsd } from "./lib";
import { api, ApiError, toErrorMessage, useWalletStore } from "./use-wallet";

interface FaucetResponse {
  mode?: "on-chain" | "simulated";
  transactions?: { symbol: string; txHash: string }[];
}

export function PortfolioCard() {
  const wallet = useWalletStore((s) => s.wallet);
  const refresh = useWalletStore((s) => s.refresh);
  const swapChain = useWalletStore((s) => s.swapChain);
  const [fauceting, setFauceting] = useState(false);

  const backedChain = wallet?.settlementNetwork?.backedChain;
  const networkReachable = wallet?.settlementNetwork?.reachable ?? false;

  const groups = useMemo(() => {
    const byChain = new Map<ChainId, BalanceEntry[]>();
    for (const entry of wallet?.balances ?? []) {
      const list = byChain.get(entry.chain) ?? [];
      list.push(entry);
      byChain.set(entry.chain, list);
    }
    return Array.from(byChain.entries());
  }, [wallet]);

  async function runFaucet() {
    const addr = wallet?.address;
    if (!addr) return;
    setFauceting(true);
    try {
      const res = await api<FaucetResponse>(`/api/wallets/${addr}/faucet`, {
        method: "POST",
        body: JSON.stringify({ chain: swapChain }),
      });
      if (res.mode === "on-chain") {
        const tx = res.transactions?.[0]?.txHash;
        toast.success("On-chain funds sent", {
          description: `Relayer transferred test USDC + DAI on ${CHAINS[swapChain].name}${tx ? ` · tx ${tx.slice(0, 10)}…` : ""}`,
        });
      } else {
        toast.success("+250 USDC & USDT", { description: `Simulated funding on ${CHAINS[swapChain].name}` });
      }
      await refresh();
    } catch (error) {
      console.error("faucet failed:", error);
      if (error instanceof ApiError && error.status === 429) {
        toast.error("Faucet cooling down", { description: "Try again in a little while." });
      } else {
        toast.error(toErrorMessage(error));
      }
    } finally {
      setFauceting(false);
    }
  }

  return (
    <Card className="border-border/60 bg-card gap-4 py-4 sm:gap-6 sm:py-6">
      <CardHeader className="px-4 pb-0 sm:px-6">
        <div className="flex items-center justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="text-base">Portfolio</CardTitle>
            <CardDescription>
              {backedChain
                ? `${CHAINS[backedChain].name} balances read live from the settlement chain · other chains simulated`
                : "Simulated balances across chains"}
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void runFaucet()}
            disabled={fauceting}
            aria-label="Request test funds from the faucet"
            className="h-9 gap-1.5 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-300"
          >
            {fauceting ? (
              <Loader2 aria-hidden className="size-3.5 animate-spin" />
            ) : (
              <Droplets aria-hidden className="size-3.5" />
            )}
            Faucet
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 px-4 pb-2 sm:px-6">
        <motion.p
          key={wallet?.totalUsd ?? "0"}
          initial={{ opacity: 0.35, y: -3 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="font-mono text-3xl font-semibold tabular-nums text-emerald-400"
        >
          {fmtUsd(wallet?.totalUsd)}
        </motion.p>

        {groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">No balances yet — hit the faucet to get test funds.</p>
        ) : (
          groups.map(([chain, entries]) => {
            const total = entries.reduce((acc, e) => acc + Number.parseFloat(e.usdValue || "0"), 0);
            const isBacked = chain === backedChain;
            return (
              <div key={chain} className="rounded-xl border border-border/40 p-3">
                <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-medium">
                    {CHAINS[chain].name}
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {CHAINS[chain].chainIdNumeric}
                    </span>
                    {isBacked && (
                      <Badge
                        variant="outline"
                        className={
                          networkReachable
                            ? "border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0 font-mono text-[9px] uppercase text-emerald-400"
                            : "border-amber-500/40 bg-amber-500/10 px-1.5 py-0 font-mono text-[9px] uppercase text-amber-400"
                        }
                      >
                        {networkReachable ? "on-chain" : "chain offline"}
                      </Badge>
                    )}
                  </span>
                  <span className="font-mono text-muted-foreground">{fmtUsd(total)}</span>
                </div>
                <ul className="space-y-1.5">
                  {entries.map((e) => (
                    <li key={`${e.chain}-${e.token}`} className="flex items-center justify-between gap-2 text-sm">
                      <span className="flex min-w-0 items-center gap-1.5 font-mono font-medium">
                        {e.token}
                        {isBacked && e.source === "on-chain" && (
                          <Link2 aria-hidden className="size-3 shrink-0 text-emerald-500/70" />
                        )}
                      </span>
                      <span className="flex items-baseline gap-2 text-xs">
                        <span className="font-mono tabular-nums text-foreground/90">{fmtAmount(e.amount)}</span>
                        <span className="w-16 text-right font-mono tabular-nums text-muted-foreground">
                          {fmtUsd(e.usdValue)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
