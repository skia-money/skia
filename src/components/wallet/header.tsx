"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Check, Copy, Loader2, Wallet } from "lucide-react";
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
          {/* Route mark: horizontal logo, Bone path with Ice block (dark theme) */}
          <Image
            src="/logo.svg"
            alt="Skia"
            width={197}
            height={56}
            priority
            className="h-7 w-auto shrink-0"
          />
          <Badge
            variant="outline"
            className="hidden shrink-0 border-ice/30 bg-ice/5 text-ice sm:inline-flex"
          >
            Agentic Quote API
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full border border-ice/30 bg-ice/10 px-2.5 py-1 text-xs text-ice md:inline-flex">
            <span aria-hidden className="size-1.5 rounded-full bg-ice" />
            Sovereign Tor v1.1.x · free quotes
          </span>
          <span className="hidden items-center gap-1.5 rounded-full border border-pending/30 bg-pending/10 px-2.5 py-1 text-xs text-pending md:inline-flex">
            <span aria-hidden className="size-1.5 rounded-full bg-pending" />
            Edge v1.6.3 · x402
          </span>
          {wallet ? (
            <button
              type="button"
              onClick={() => void copyAddress()}
              aria-label="Copy wallet address"
              title="Copy address"
              className="flex h-10 items-center gap-2 rounded-full border border-border/60 bg-card px-3 text-sm transition-colors hover:border-ice/60"
            >
              <Wallet aria-hidden className="size-3.5 text-ice" />
              <span className="font-mono">{truncateAddr(wallet.address)}</span>
              <span className="hidden font-mono text-ice sm:inline">{fmtUsd(wallet.totalUsd)}</span>
              {copied ? (
                <Check aria-hidden className="size-3.5 text-ice" />
              ) : (
                <Copy aria-hidden className="size-3.5 text-muted-foreground" />
              )}
            </button>
          ) : (
            <Button
              onClick={() => void createWallet()}
              disabled={creating}
              className="h-10 gap-2 bg-ice font-medium text-void hover:bg-ice/85"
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
