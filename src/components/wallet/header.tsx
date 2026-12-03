"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Loader2, RefreshCw, Wallet } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useWalletStore } from "./use-wallet";
import { fmtUsd, truncateAddr } from "./lib";

export function Header() {
  const wallet = useWalletStore((s) => s.wallet);
  const creating = useWalletStore((s) => s.creating);
  const createWallet = useWalletStore((s) => s.createWallet);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(id);
  }, [copied]);

  async function copyAddress() {
    if (!wallet) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
      toast.success("Address copied to clipboard");
    } catch {
      toast.error("Could not copy address");
    }
  }

  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4 lg:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/15"
          >
            <RefreshCw className="size-4 text-emerald-400" />
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-semibold tracking-tight">Skia</span>
            <Badge
              variant="outline"
              className="hidden shrink-0 border-emerald-500/30 bg-emerald-500/5 text-emerald-400 sm:inline-flex"
            >
              Agentic Quote API
            </Badge>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-xs text-violet-300 md:inline-flex">
            <span aria-hidden className="size-1.5 rounded-full bg-violet-400" />
            Sovereign Tor v1.1.x · free quotes
          </span>
          <span className="hidden items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-300 md:inline-flex">
            <span aria-hidden className="size-1.5 rounded-full bg-amber-400" />
            Edge v1.6.3 · x402
          </span>
          {wallet ? (
            <button
              type="button"
              onClick={() => void copyAddress()}
              aria-label="Copy wallet address"
              title="Copy address"
              className="flex h-10 items-center gap-2 rounded-full border border-border/60 bg-card px-3 text-sm transition-colors hover:border-emerald-500/40"
            >
              <Wallet aria-hidden className="size-3.5 text-emerald-400" />
              <span className="font-mono">{truncateAddr(wallet.address)}</span>
              <span className="hidden font-mono text-emerald-400 sm:inline">{fmtUsd(wallet.totalUsd)}</span>
              {copied ? (
                <Check aria-hidden className="size-3.5 text-emerald-400" />
              ) : (
                <Copy aria-hidden className="size-3.5 text-muted-foreground" />
              )}
            </button>
          ) : (
            <Button
              onClick={() => void createWallet()}
              disabled={creating}
              className="h-10 gap-2 bg-emerald-500 font-medium text-emerald-950 hover:bg-emerald-400"
            >
              {creating ? (
                <Loader2 aria-hidden className="size-4 animate-spin" />
              ) : (
                <Wallet aria-hidden className="size-4" />
              )}
              Create Wallet
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
