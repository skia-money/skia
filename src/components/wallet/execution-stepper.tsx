"use client";

import { Fragment } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  Hash,
  Loader2,
  Lock,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { CommitResponse, QuoteResponse, RevealResponse } from "@/lib/wallet-types";
import { LayerBadge } from "./badges";
import { CopyText } from "./copy-text";
import { fmtAmount, truncateMid } from "./lib";

interface ExecutionStepperProps {
  quote: QuoteResponse;
  x402Paid: boolean;
  committing: boolean;
  revealing: boolean;
  commit: CommitResponse | null;
  commitHash: string | null;
  reveal: RevealResponse | null;
  quoteSecsLeft: number;
  revealSecsLeft: number;
  revealSecsTotal: number | null;
  onCommit: () => void;
  onReveal: () => void;
  onReset: () => void;
}

/** 3-step MEV-safe execution: Quote locked → Commit → Reveal & Settle. */
export function ExecutionStepper({
  quote,
  x402Paid,
  committing,
  revealing,
  commit,
  commitHash,
  reveal,
  quoteSecsLeft,
  revealSecsLeft,
  revealSecsTotal,
  onCommit,
  onReveal,
  onReset,
}: ExecutionStepperProps) {
  const currentStep = reveal ? 4 : commit ? 3 : 2;
  const sovereign = quote.layer === "sovereign";
  const revealPct = revealSecsTotal ? Math.max(0, (revealSecsLeft / revealSecsTotal) * 100) : 0;

  const steps = [
    { n: 1, label: "Quote locked", icon: Lock },
    { n: 2, label: "Commit", icon: Hash },
    { n: 3, label: "Reveal & Settle", icon: Eye },
  ] as const;

  return (
    <section
      aria-label="Execution progress"
      className="space-y-4 rounded-xl border border-border/60 bg-muted/10 p-4"
    >
      <ol className="flex items-start gap-2">
        {steps.map((step, i) => {
          const done = step.n < currentStep;
          const active = step.n === currentStep;
          const Icon = done ? Check : step.icon;
          return (
            <Fragment key={step.n}>
              {i > 0 && (
                <li
                  aria-hidden
                  className={cn("mt-4 h-px flex-1", step.n < currentStep ? "bg-emerald-500/50" : "bg-border")}
                />
              )}
              <li className="flex w-20 flex-col items-center gap-1.5 text-center" aria-current={active ? "step" : undefined}>
                <span
                  className={cn(
                    "flex size-9 items-center justify-center rounded-full border transition-colors",
                    done && "border-emerald-500/50 bg-emerald-500/15 text-emerald-400",
                    active &&
                      (sovereign
                        ? "border-violet-500/60 bg-violet-500/10 text-violet-300 sw-pulse"
                        : "border-amber-500/60 bg-amber-500/10 text-amber-300 sw-pulse-amber"),
                    !done && !active && "border-border text-muted-foreground",
                  )}
                >
                  <Icon aria-hidden className="size-4" />
                </span>
                <span className={cn("text-[11px] font-medium leading-tight", active ? "text-foreground" : "text-muted-foreground")}>
                  {step.label}
                </span>
              </li>
            </Fragment>
          );
        })}
      </ol>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={reveal ? "settled" : `step-${currentStep}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.18 }}
        >
          {currentStep === 2 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <LayerBadge layer={quote.layer} />
                <span>Quote</span>
                <CopyText value={quote.quoteId} display={truncateMid(quote.quoteId, 8, 6)} />
                {x402Paid && (
                  <Badge
                    variant="outline"
                    className="border-amber-500/40 bg-amber-500/10 font-mono text-[10px] text-amber-300"
                  >
                    402 → paid → 200
                  </Badge>
                )}
                <span className="ml-auto flex items-center gap-1.5 font-mono">
                  <Clock aria-hidden className="size-3.5" />
                  {quoteSecsLeft}s
                </span>
              </div>
              <Button
                onClick={onCommit}
                disabled={committing}
                className="h-11 w-full gap-2 bg-emerald-500 font-semibold text-emerald-950 hover:bg-emerald-400"
              >
                {committing ? (
                  <Loader2 aria-hidden className="size-4 animate-spin" />
                ) : (
                  <Lock aria-hidden className="size-4" />
                )}
                {committing ? "Committing…" : "Commit order (hide from mempool)"}
              </Button>
            </div>
          )}

          {currentStep === 3 && commit && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">commitId</span>
                <CopyText value={commit.commitId} display={truncateMid(commit.commitId, 8, 6)} />
                {commitHash && (
                  <>
                    <span className="ml-2 text-muted-foreground">hash</span>
                    <CopyText value={commitHash} display={truncateMid(commitHash, 8, 6)} />
                  </>
                )}
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <Clock aria-hidden className="size-3.5" />
                    Reveal window
                  </span>
                  <span className="font-mono">{revealSecsLeft > 0 ? `${revealSecsLeft}s left` : "window closed"}</span>
                </div>
                <Progress
                  aria-label="Reveal window remaining"
                  value={revealPct}
                  className="h-1.5 bg-amber-500/15 [&>div]:bg-amber-400"
                />
              </div>
              <p className="flex items-start gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/5 p-2.5 text-xs leading-relaxed text-violet-300">
                <EyeOff aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                Order details hidden from mempool — MEV-safe. Only the commitment hash is public until reveal.
              </p>
              {revealSecsLeft > 0 ? (
                <Button
                  onClick={onReveal}
                  disabled={revealing}
                  className="h-11 w-full gap-2 bg-emerald-500 font-semibold text-emerald-950 hover:bg-emerald-400"
                >
                  {revealing ? (
                    <Loader2 aria-hidden className="size-4 animate-spin" />
                  ) : (
                    <Eye aria-hidden className="size-4" />
                  )}
                  {revealing ? "Revealing & settling…" : "Reveal & Settle"}
                </Button>
              ) : (
                <Alert variant="destructive">
                  <AlertTriangle aria-hidden className="size-4" />
                  <AlertTitle>Reveal window closed</AlertTitle>
                  <AlertDescription>The commitment expired — start a new swap.</AlertDescription>
                </Alert>
              )}
            </div>
          )}

          {reveal && (
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", stiffness: 280, damping: 18 }}
              className="flex flex-col items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-5 text-center"
            >
              <CheckCircle2 aria-hidden className="size-10 text-emerald-400" />
              <p className="text-sm font-semibold text-emerald-300">Settled — trade executed</p>
              <p className="font-mono text-xs text-muted-foreground">
                {fmtAmount(reveal.settlement.soldAmount)} {reveal.settlement.soldToken}
                <ArrowRight aria-hidden className="mx-1 inline size-3 text-emerald-400" />
                <span className="text-emerald-400">
                  {fmtAmount(reveal.settlement.boughtAmount)} {reveal.settlement.boughtToken}
                </span>
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <Badge
                  variant="outline"
                  className={
                    reveal.onChain
                      ? "border-emerald-500/40 bg-emerald-500/10 font-mono text-[10px] text-emerald-400"
                      : "border-border/60 bg-muted/40 font-mono text-[10px] text-muted-foreground"
                  }
                >
                  {reveal.onChain
                    ? `on-chain${reveal.entryPoint === "swapAnySender" ? " · open order" : ""}`
                    : "simulated"}
                </Badge>
                {typeof reveal.blockNumber === "number" && (
                  <Badge variant="outline" className="border-border/60 bg-muted/40 font-mono text-[10px] text-muted-foreground">
                    block {reveal.blockNumber}
                  </Badge>
                )}
              </div>
              {reveal.onChain && reveal.explorerUrl ? (
                <a
                  href={reveal.explorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="View transaction on the block explorer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 px-2.5 py-1.5 font-mono text-xs text-emerald-400 transition-colors hover:bg-emerald-500/10"
                >
                  {truncateMid(reveal.txHash, 12, 8)}
                  <ExternalLink aria-hidden className="size-3" />
                </a>
              ) : (
                <CopyText
                  value={reveal.txHash}
                  display={truncateMid(reveal.txHash, 12, 8)}
                  className="font-mono text-xs"
                />
              )}
              <Button variant="outline" size="sm" onClick={onReset} className="h-9">
                New swap
              </Button>
              <span className="text-[11px] text-muted-foreground">
                {reveal.onChain
                  ? "Settled by a real SwapERC20 transaction — balances refreshed from the chain."
                  : "Simulated settlement — this stepper resets automatically."}
              </span>
            </motion.div>
          )}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
