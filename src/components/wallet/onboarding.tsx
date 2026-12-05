"use client";

import { motion } from "framer-motion";
import { Bot, EyeOff, Link2, Loader2, ShieldCheck, ShieldAlert, Sparkles, Zap } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useWalletStore } from "./use-wallet";

const bullets = [
  {
    icon: EyeOff,
    tone: "border-ice/30 bg-ice/10 text-ice",
    title: "Sovereign Tor Core: free quotes",
    body: "Quote discovery over the Tor hidden service (v1.1.x). No payment, no tracking; monetized only at the settlement spread.",
  },
  {
    icon: Zap,
    tone: "border-pending/30 bg-pending/10 text-pending",
    title: "Cleartext Edge: x402 paid quotes",
    body: "Premium SLA quotes behind an HTTP 402 paywall (v1.6.3). Pay 0.0001 USDC per quote with the x402 agent protocol.",
  },
  {
    icon: ShieldCheck,
    tone: "border-ice/30 bg-ice/10 text-ice",
    title: "Commit, then reveal",
    body: "The server records a commitment that binds an intent to a taker under an expiry; the order is revealed at settlement.",
  },
  {
    icon: Link2,
    tone: "border-ice/30 bg-ice/10 text-ice",
    title: "Real on-chain settlement (Arbitrum)",
    body: "Arbitrum balances live on a real EVM: quotes are signed SwapERC20 orders and reveals execute the actual swap; verify every txHash.",
  },
];

export function Onboarding() {
  const createWallet = useWalletStore((s) => s.createWallet);
  const creating = useWalletStore((s) => s.creating);
  const createSmartWallet = useWalletStore((s) => s.createSmartWallet);
  const creatingSmart = useWalletStore((s) => s.creatingSmart);

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
      className="mx-auto w-full max-w-xl py-4 lg:py-10"
      aria-label="Wallet onboarding"
    >
      <Card className="border-border/60 bg-card/70 py-6 sm:py-8">
        <div className="flex flex-col items-center gap-6 px-4 text-center sm:px-8">
          <div className="flex size-16 items-center justify-center rounded-2xl border border-ice/30 bg-ice/15 shadow-[0_0_48px_-10px_rgba(92,214,255,0.45)]">
            <ShieldCheck aria-hidden className="size-8 text-ice" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Welcome to Skia
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              A wallet and swap terminal powered by the Skia settlement API: free liquidity
              discovery, commit then reveal settlement, and orders signed by the relayer.
            </p>
          </div>
          <ul className="flex w-full flex-col gap-3 text-left">
            {bullets.map((b) => (
              <li
                key={b.title}
                className="flex items-start gap-3 rounded-xl border border-border/40 bg-muted/20 p-3.5"
              >
                <span
                  aria-hidden
                  className={cn(
                    "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border",
                    b.tone,
                  )}
                >
                  <b.icon className="size-4" />
                </span>
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">{b.title}</span>
                  <span className="block text-xs leading-relaxed text-muted-foreground">{b.body}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="grid w-full gap-2 sm:grid-cols-2">
            <Button
              size="lg"
              disabled={creating || creatingSmart}
              onClick={() => void createWallet()}
              className="h-12 gap-2 bg-ice text-base font-semibold text-void hover:bg-ice/85"
            >
              {creating ? (
                <Loader2 aria-hidden className="size-5 animate-spin" />
              ) : (
                <Sparkles aria-hidden className="size-5" />
              )}
              {creating ? "Creating…" : "EOA wallet"}
            </Button>
            <Button
              size="lg"
              disabled={creating || creatingSmart}
              onClick={() => void createSmartWallet()}
              className="h-12 gap-2 border border-ice/40 bg-ice/15 text-base font-semibold text-ice hover:bg-ice/25"
            >
              {creatingSmart ? (
                <Loader2 aria-hidden className="size-5 animate-spin" />
              ) : (
                <Bot aria-hidden className="size-5" />
              )}
              {creatingSmart ? "Creating…" : "Smart wallet"}
            </Button>
          </div>
          <p className="-mt-3 text-xs leading-relaxed text-muted-foreground">
            <span className="font-semibold text-ice">Smart wallet (ERC-4337)</span>: sponsored
            settlement (the SkiaPaymaster pays every operation), session keys delegate AI agents
            with spending caps, and the account deploys lazily with the first trade. The owner key
            stays a full EOA escape hatch either way.
          </p>
          <div
            role="note"
            aria-label="Testnet custodial warning"
            className="flex w-full items-start gap-3 rounded-xl border border-pending/40 bg-pending/10 p-3.5 text-left"
          >
            <ShieldAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-pending" />
            <span className="space-y-0.5">
              <span className="block text-sm font-semibold text-pending">
                Testnet custodial: the server holds your key
              </span>
              <span className="block text-xs leading-relaxed text-pending/80">
                Your testnet keypair is generated server-side and stored in the app database so
                settlements can be signed for you. Dev storage only: never hold real value here.
              </span>
            </span>
          </div>
          <p className="font-mono text-[11px] text-muted-foreground">
            Testnet environment: Arbitrum funds are real on-chain test tokens; other chains are simulated.
          </p>
        </div>
      </Card>
    </motion.section>
  );
}
