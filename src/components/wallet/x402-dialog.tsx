"use client";

import { AlertTriangle, Loader2, Zap } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import type { X402PaymentRequest } from "@/lib/wallet-types";
import { CopyText } from "./copy-text";
import { fromBaseUnits, truncateAddr, truncateMid } from "./lib";

interface X402DialogProps {
  open: boolean;
  payment: X402PaymentRequest | null;
  /** Raw X-Payment-Request header, shown if decoding failed. */
  rawHeader: string | null;
  busy: boolean;
  retrying: boolean;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
}

/** Dialog for the HTTP 402 → x402 payment → retry dance on the Edge layer. */
export function X402Dialog({
  open,
  payment,
  rawHeader,
  busy,
  retrying,
  onConfirm,
  onOpenChange,
}: X402DialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md border-amber-500/30">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10"
            >
              <Zap className="size-4 text-amber-300" />
            </span>
            x402 Payment Required
            <Badge
              variant="outline"
              className="ml-auto border-amber-500/40 bg-amber-500/10 font-mono text-[10px] text-amber-300"
            >
              HTTP 402
            </Badge>
          </DialogTitle>
          <DialogDescription>
            The Cleartext Edge layer paywalled this quote. Approve a simulated ERC-20 payment to
            unlock the paid quote — then the request is retried automatically.
          </DialogDescription>
        </DialogHeader>

        {payment ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-border/60 bg-muted/20 p-4">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-muted-foreground">Amount</span>
                <span className="font-mono text-xl font-semibold tabular-nums text-amber-300">
                  {fromBaseUnits(payment.amount, payment.asset?.decimals ?? 6)}{" "}
                  {payment.asset?.symbol ?? "USDC"}
                </span>
              </div>
              <Separator className="my-3" />
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">Pay to</dt>
                  <dd>
                    <CopyText value={payment.payTo} display={truncateAddr(payment.payTo)} />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">Network</dt>
                  <dd className="font-mono">{payment.network}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">Purpose</dt>
                  <dd className="font-mono">{payment.purpose}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">Payment ID</dt>
                  <dd>
                    <CopyText value={payment.paymentId} display={truncateMid(payment.paymentId, 10, 6)} />
                  </dd>
                </div>
              </dl>
            </div>
            {payment.memo ? (
              <p className="text-xs italic text-muted-foreground">“{payment.memo}”</p>
            ) : null}
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-200">
            <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span className="break-all font-mono">
              {rawHeader ?? "Payment request payload unavailable."}
            </span>
          </div>
        )}

        <DialogFooter>
          <Button
            onClick={onConfirm}
            disabled={busy || !payment}
            className="h-11 w-full gap-2 bg-amber-400 font-semibold text-amber-950 hover:bg-amber-300"
          >
            {busy && <Loader2 aria-hidden className="size-4 animate-spin" />}
            {retrying ? "Fetching paid quote…" : busy ? "Verifying payment…" : "Sign & Pay (simulated)"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
