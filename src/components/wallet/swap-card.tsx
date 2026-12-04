"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpDown,
  EyeOff,
  Loader2,
  Sparkles,
  Timer,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { CHAINS, CHAIN_IDS, SUPPORTED_TOKENS } from "@/lib/wallet-types";
import type {
  AirSwapOrder,
  ChainId,
  CommitResponse,
  PaymentVerification,
  QuoteRequest,
  QuoteResponse,
  RevealResponse,
  TokenSymbol,
  X402PaymentRequest,
} from "@/lib/wallet-types";

import { ExecutionStepper } from "./execution-stepper";
import { decodeBase64Json, fmtAmount, fromBaseUnits, truncateAddr } from "./lib";
import {
  ApiError,
  api,
  apiRaw,
  responseToError,
  toErrorMessage,
  useWalletStore,
} from "./use-wallet";
import { useNow, countdownFrom } from "./use-countdown";
import { X402Dialog } from "./x402-dialog";

import { Badge } from "@/components/ui/badge";

function arrayIncludes<T>(arr: readonly T[], v: T): boolean {
  return arr.includes(v);
}

type Layer = "sovereign" | "edge";

export function SwapCard() {
  const wallet = useWalletStore((s) => s.wallet);
  const swapChain = useWalletStore((s) => s.swapChain);
  const setSwapChain = useWalletStore((s) => s.setSwapChain);
  const refresh = useWalletStore((s) => s.refresh);
  const loadTrades = useWalletStore((s) => s.loadTrades);
  const loadTier = useWalletStore((s) => s.loadTier);
  const loadLeaderboard = useWalletStore((s) => s.loadLeaderboard);

  const [layer, setLayer] = useState<Layer>("sovereign");
  const [tokenIn, setTokenIn] = useState<TokenSymbol>("USDC");
  const [tokenOut, setTokenOut] = useState<TokenSymbol>("DAI");
  const [amount, setAmount] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [x402Paid, setX402Paid] = useState(false);
  const [payment, setPayment] = useState<X402PaymentRequest | null>(null);
  const [rawPaymentHeader, setRawPaymentHeader] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commit, setCommit] = useState<CommitResponse | null>(null);
  const [commitHash, setCommitHash] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [reveal, setReveal] = useState<RevealResponse | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [flipCount, setFlipCount] = useState(0);

  const quoteBodyRef = useRef<QuoteRequest | null>(null);
  const quoteSetAtRef = useRef(Date.now());
  const commitSetAtRef = useRef(Date.now());
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const now = useNow(quote != null || commit != null);
  const quoteCd = countdownFrom(quote?.expiry, quoteSetAtRef.current, now);
  const revealCd = countdownFrom(commit?.revealDeadline, commitSetAtRef.current, now);
  const expired = quote != null && quoteCd.secondsLeft <= 0;
  const quotePct = quoteCd.totalSeconds
    ? Math.max(0, (quoteCd.secondsLeft / quoteCd.totalSeconds) * 100)
    : 0;

  // On the chain-backed chain only the DEPLOYED tokens are tradable (every
  // issued order must settle through the real contracts).
  const settlement = wallet?.settlementNetwork;
  const isBackedChain = settlement != null && swapChain === settlement.backedChain;
  const tokenOptions = useMemo<TokenSymbol[]>(() => {
    if (isBackedChain && settlement?.reachable && settlement.tokens.length > 0) {
      return settlement.tokens.map((t) => t.symbol as TokenSymbol);
    }
    return [...SUPPORTED_TOKENS];
  }, [isBackedChain, settlement]);

  // Keep selections valid when the chain switch shrinks the token set.
  useEffect(() => {
    if (!arrayIncludes(tokenOptions, tokenIn)) setTokenIn("USDC");
    if (!arrayIncludes(tokenOptions, tokenOut) || tokenOut === tokenIn) setTokenOut(tokenIn === "USDC" ? "DAI" : "USDC");
    // tokenIn/tokenOut intentionally omitted: only the token-set change should re-run this.
  }, [tokenOptions]);

  // Any input change invalidates the current quote & execution state.
  useEffect(() => {
    setQuote(null);
    setCommit(null);
    setReveal(null);
    setCommitHash(null);
    setError(null);
    setX402Paid(false);
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, [swapChain, tokenIn, tokenOut, layer, amount]);

  // Clear the auto-reset timer on unmount.
  useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, []);

  const balanceEntry = useMemo(
    () => wallet?.balances.find((b) => b.chain === swapChain && b.token === tokenIn) ?? null,
    [wallet, swapChain, tokenIn],
  );

  const amountNum = Number.parseFloat(amount);
  const validAmount = Number.isFinite(amountNum) && amountNum > 0 && tokenIn !== tokenOut;
  const insufficient =
    validAmount && balanceEntry != null && amountNum > Number.parseFloat(balanceEntry.amount);
  const canQuote = validAmount && balanceEntry != null && !insufficient && !quoting;

  function handleError(err: unknown) {
    console.error("SwapCard:", err);
    setError({
      code: err instanceof ApiError ? err.code : "error",
      message: toErrorMessage(err),
    });
    toast.error(toErrorMessage(err), {
      description: err instanceof ApiError ? `code: ${err.code}` : undefined,
    });
  }

  function applyQuote(q: QuoteResponse) {
    quoteSetAtRef.current = Date.now();
    setQuote(q);
    setCommit(null);
    setReveal(null);
    setCommitHash(null);
    toast.success(
      layer === "sovereign" ? "Sovereign quote received (free)" : "Edge quote received (x402 paid)",
      { description: `${fmtAmount(q.amountIn)} ${q.tokenIn} → ${fmtAmount(q.amountOut)} ${q.tokenOut}` },
    );
  }

  function extractQuote(raw: unknown): QuoteResponse {
    if (raw && typeof raw === "object" && "quote" in raw) {
      const inner = (raw as { quote?: unknown }).quote;
      if (inner && typeof inner === "object" && "quoteId" in inner) return inner as QuoteResponse;
    }
    return raw as QuoteResponse;
  }

  async function getQuote() {
    if (!validAmount || insufficient) return;
    setError(null);
    setQuoting(true);
    setX402Paid(false);
    const body: QuoteRequest = { chainId: swapChain, tokenIn, tokenOut, amountIn: amount };
    quoteBodyRef.current = body;
    try {
      if (layer === "sovereign") {
        // Sovereign Tor layer: free discovery quote via GET.
        const params = new URLSearchParams({ chainId: swapChain, tokenIn, tokenOut, amountIn: amount });
        const q = await api<QuoteResponse>(`/api/quote?${params.toString()}`);
        applyQuote(q);
      } else {
        // Cleartext Edge layer: x402-paid POST quote. First response is expected to be 402.
        const res = await apiRaw("/api/quote", { method: "POST", body: JSON.stringify(body) });
        if (res.status === 402) {
          const header = res.headers.get("X-Payment-Request");
          setRawPaymentHeader(header);
          const decoded = header ? decodeBase64Json<X402PaymentRequest>(header) : null;
          if (!decoded) {
            toast.error("Received HTTP 402 but the X-Payment-Request header was missing or malformed");
          }
          setPayment(decoded);
          return;
        }
        if (!res.ok) throw await responseToError(res);
        const raw: unknown = await res.json();
        applyQuote(extractQuote(raw));
      }
    } catch (err) {
      handleError(err);
    } finally {
      setQuoting(false);
    }
  }

  async function confirmPayment() {
    const body = quoteBodyRef.current;
    if (!payment || !body) return;
    setError(null);
    setPaying(true);
    try {
      const verification = await api<PaymentVerification>("/api/payment/verify", {
        method: "POST",
        body: JSON.stringify({ paymentId: payment.paymentId, payer: wallet?.address }),
      });
      if (verification.status === "failed") {
        throw new ApiError("The simulated payment could not be verified", "payment_failed", 402);
      }
      toast.success("x402 payment confirmed", {
        description: `${fromBaseUnits(payment.amount, payment.asset?.decimals ?? 6)} ${
          payment.asset?.symbol ?? "USDC"
        } paid to ${truncateAddr(payment.payTo)}`,
      });
      // Retry the identical POST /api/quote — now expected to return 200 {quote, payment}.
      setRetrying(true);
      const res = await apiRaw("/api/quote", { method: "POST", body: JSON.stringify(body) });
      if (!res.ok) throw await responseToError(res);
      const raw: unknown = await res.json();
      const q = extractQuote(raw);
      setPayment(null);
      setX402Paid(true);
      applyQuote(q);
    } catch (err) {
      handleError(err);
    } finally {
      setPaying(false);
      setRetrying(false);
    }
  }

  async function doCommit() {
    if (!quote || !wallet || expired) return;
    if (quote.routeSource && quote.routeSource !== "relayer") {
      setError({
        code: "VENUE_ROUTE",
        message: `This quote is a ${quote.routeSource} Poros venue route (no Skia maker order to commit). Execute it against the venue directly, or request a relayer quote.`,
      });
      return;
    }
    setError(null);
    setCommitting(true);
    try {
      // Step 1: derive the commitment hash (real keccak256, EVM-encoded preimage).
      const hashRes = await api<{ commitmentHash: string; commitNonce: string }>(
        "/api/commitment-hash",
        {
          method: "POST",
          body: JSON.stringify({
            signerWallet: quote.signerWallet,
            signerToken: quote.signerToken,
            signerAmount: quote.signerAmount,
            senderWallet: wallet.address,
            senderToken: quote.senderToken,
            senderAmount: quote.senderAmount,
            commitmentExpiry: quote.expiry,
          }),
        },
      );
      setCommitHash(hashRes.commitmentHash);
      // Step 2: commit it on-chain (simulated).
      const c = await api<CommitResponse>("/api/commit", {
        method: "POST",
        body: JSON.stringify({
          commitmentHash: hashRes.commitmentHash,
          commitNonce: hashRes.commitNonce,
          signerWallet: quote.signerWallet,
          signerToken: quote.signerToken,
          signerAmount: quote.signerAmount,
          senderWallet: wallet.address,
          senderToken: quote.senderToken,
          senderAmount: quote.senderAmount,
          commitmentExpiry: quote.expiry,
          chainId: quote.chainId,
          quoteId: quote.quoteId,
        }),
      });
      commitSetAtRef.current = Date.now();
      setCommit(c);
      toast.success("Order committed", { description: "Hidden from the mempool until reveal" });
    } catch (err) {
      handleError(err);
    } finally {
      setCommitting(false);
    }
  }

  async function doReveal() {
    if (!quote || !commit || !wallet || expired) return;
    if (!quote.unsignedIntent) {
      setError({
        code: "VENUE_ROUTE",
        message: "Venue-route quotes carry no maker order to reveal; execute the route against the venue directly.",
      });
      return;
    }
    setError(null);
    setRevealing(true);
    try {
      const intent = quote.unsignedIntent;
      const order: AirSwapOrder = {
        nonce: intent.nonce,
        expiry: intent.expiry,
        signerWallet: quote.signerWallet,
        signerToken: quote.signerToken,
        signerAmount: quote.signerAmount,
        protocolFee: intent.protocolFee,
        senderWallet: wallet.address,
        senderToken: quote.senderToken,
        senderAmount: quote.senderAmount,
        signature: intent.makerSignature, // REAL EIP-712 maker signature from the quote
        signatureType: intent.signatureType,
      };
      const r = await api<RevealResponse>("/api/reveal", {
        method: "POST",
        body: JSON.stringify({ commitId: commit.commitId, order }),
      });
      setReveal(r);
      toast.success("Swap settled", {
        description: `${fmtAmount(r.settlement.soldAmount)} ${r.settlement.soldToken} → ${fmtAmount(
          r.settlement.boughtAmount,
        )} ${r.settlement.boughtToken}`,
      });
      void refresh();
      void loadTrades();
      void loadTier();
      void loadLeaderboard();
      resetTimerRef.current = setTimeout(() => resetSwap(), 6000);
    } catch (err) {
      handleError(err);
    } finally {
      setRevealing(false);
    }
  }

  function resetSwap() {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    setQuote(null);
    setCommit(null);
    setReveal(null);
    setCommitHash(null);
    setError(null);
    setX402Paid(false);
  }

  function flipDirection() {
    setTokenIn(tokenOut);
    setTokenOut(tokenIn);
    setFlipCount((c) => c + 1);
  }

  const rate = quote ? Number.parseFloat(quote.rate) : NaN;

  return (
    <Card className="border-border/60 bg-card gap-4 py-4 sm:gap-6 sm:py-6">
      <CardHeader className="px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <ArrowLeftRight aria-hidden className="size-4 text-emerald-400" />
              Swap
            </CardTitle>
            <CardDescription>Sovereign & Edge quotes with MEV-safe commit → reveal settlement</CardDescription>
          </div>
          <Select value={swapChain} onValueChange={(v) => setSwapChain(v as ChainId)}>
            <SelectTrigger aria-label="Select chain" className="h-11 w-[190px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHAIN_IDS.map((c) => (
                <SelectItem key={c} value={c}>
                  <span className="flex items-center gap-2">
                    {CHAINS[c].name}
                    <span className="font-mono text-xs text-muted-foreground">
                      {CHAINS[c].chainIdNumeric}
                    </span>
                    {CHAINS[c].status === "dormant" && (
                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        · dormant (Phase 1: no deployment)
                      </span>
                    )}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          {isBackedChain && settlement ? (
            <>
              <Badge
                variant="outline"
                className={
                  settlement.reachable
                    ? "border-emerald-500/40 bg-emerald-500/10 px-1.5 font-mono text-[9px] uppercase text-emerald-400"
                    : "border-amber-500/40 bg-amber-500/10 px-1.5 font-mono text-[9px] uppercase text-amber-400"
                }
              >
                {settlement.reachable ? "on-chain settlement" : "chain offline"}
              </Badge>
              {wallet?.walletType === "smart" && (
                <Badge
                  variant="outline"
                  className="border-violet-500/40 bg-violet-500/10 px-1.5 font-mono text-[9px] uppercase text-violet-300"
                >
                  gasless · erc-4337
                </Badge>
              )}
              <span className="font-mono">
                settles on {settlement.key} (chainId {settlement.chainIdNumeric}) — txHashes are verifiable
              </span>
            </>
          ) : (
            <span>simulated chain — balances and settlement are DB-tracked</span>
          )}
        </p>
      </CardHeader>

      <CardContent className="space-y-4 px-4 sm:px-6">
        {/* Layer toggle: violet = Sovereign (free), amber = Edge (x402) */}
        <div role="group" aria-label="Quote layer" className="grid w-full grid-cols-2 gap-2">
          <Button
            type="button"
            variant="outline"
            aria-pressed={layer === "sovereign"}
            onClick={() => setLayer("sovereign")}
            className={cn(
              "h-10 gap-2",
              layer === "sovereign"
                ? "border-violet-500/60 bg-violet-500/15 text-violet-300 hover:bg-violet-500/25 hover:text-violet-200"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <EyeOff aria-hidden className="size-4" />
            Sovereign · free
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-pressed={layer === "edge"}
            onClick={() => setLayer("edge")}
            className={cn(
              "h-10 gap-2",
              layer === "edge"
                ? "border-amber-500/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 hover:text-amber-200"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Zap aria-hidden className="size-4" />
            Edge · x402
          </Button>
        </div>

        {/* You sell */}
        <div className="rounded-xl border border-border/60 bg-muted/30 p-4">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="swap-amount-in" className="text-xs text-muted-foreground">
              You sell
            </Label>
            <span className="font-mono text-[11px] text-muted-foreground">
              {CHAINS[swapChain].name} · {CHAINS[swapChain].chainIdNumeric}
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <Select
              value={tokenIn}
              onValueChange={(v) => {
                const t = v as TokenSymbol;
                setTokenIn(t);
                if (t === tokenOut) setTokenOut(tokenIn);
              }}
            >
              <SelectTrigger
                aria-label="Token to sell"
                className="h-11 w-[118px] shrink-0 font-mono font-medium"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {tokenOptions.map((t) => (
                  <SelectItem key={t} value={t} className="font-mono">
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              id="swap-amount-in"
              value={amount}
              onChange={(e) => {
                const v = e.target.value;
                if (/^\d{0,15}(\.\d{0,8})?$/.test(v)) setAmount(v);
              }}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              aria-label="Amount to sell"
              className="h-11 flex-1 border-0 bg-transparent text-right font-mono text-lg tabular-nums focus-visible:ring-0"
            />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-xs">
            <span
              className={cn(
                "text-muted-foreground",
                insufficient && "font-medium text-amber-400",
              )}
              aria-live="polite"
            >
              {insufficient
                ? `Insufficient ${tokenIn} balance on ${CHAINS[swapChain].name}`
                : balanceEntry
                  ? `Available: ${fmtAmount(balanceEntry.amount)} ${tokenIn}`
                  : `No ${tokenIn} on ${CHAINS[swapChain].name} yet — try the faucet`}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={!balanceEntry}
              onClick={() => balanceEntry && setAmount(balanceEntry.amount)}
            >
              Max
            </Button>
          </div>
        </div>

        {/* Swap direction */}
        <div className="relative flex justify-center">
          <button
            type="button"
            onClick={flipDirection}
            aria-label="Swap buy and sell tokens"
            className="relative z-10 -my-5 flex size-10 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground shadow-sm transition-colors hover:border-emerald-500/50 hover:text-emerald-400"
          >
            <motion.span
              animate={{ rotate: flipCount * 180 }}
              transition={{ type: "spring", stiffness: 260, damping: 20 }}
            >
              <ArrowUpDown aria-hidden className="size-4" />
            </motion.span>
          </button>
        </div>

        {/* You buy (readonly, computed after quote) */}
        <div className="rounded-xl border border-border/60 bg-muted/10 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">You buy (estimated)</span>
            {x402Paid && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                402 → paid → 200
              </span>
            )}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="flex h-11 w-[118px] shrink-0 items-center rounded-md border border-input bg-background/40 px-3 font-mono text-sm font-medium text-muted-foreground">
              {tokenOut}
            </span>
            <span
              aria-live="polite"
              className="flex-1 text-right font-mono text-lg tabular-nums text-foreground/90"
            >
              {quote && !expired ? fmtAmount(quote.amountOut) : "—"}
            </span>
          </div>
          {quote && !expired ? (
            <>
              <p className="mt-2 font-mono text-[11px] text-muted-foreground">
                1 {tokenIn} ≈ {Number.isFinite(rate) ? fmtAmount(rate) : quote.rate} {tokenOut} · fee{" "}
                {quote.dynamicFeeApplied} · tier {quote.tier}
              </p>
              {quote.routeSource && quote.routeSource !== "relayer" && (
                <p className="mt-1 font-mono text-[11px] text-amber-300">
                  Poros venue route ({quote.routeSource}) · pool {quote.route?.poolAddress?.slice(0, 10)}… ·
                  fee tier {quote.route?.feeTierBps ?? "?"} bps · no maker order to commit
                </p>
              )}
            </>
          ) : (
            <p className="mt-2 font-mono text-[11px] text-muted-foreground">
              Get a quote to see the locked rate, fee and tier.
            </p>
          )}
        </div>

        {expired && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden className="size-4" />
            <AlertTitle>Quote expired — request a new one</AlertTitle>
            <AlertDescription>The locked rate is no longer valid.</AlertDescription>
          </Alert>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden className="size-4" />
            <AlertTitle className="font-mono text-xs">{error.code}</AlertTitle>
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        )}

        {/* Quote CTA — hidden while a live quote drives the execution stepper */}
        {(!quote || expired) && (
          <Button
            onClick={() => void getQuote()}
            disabled={!canQuote}
            className="h-12 w-full gap-2 bg-emerald-500 font-semibold text-emerald-950 hover:bg-emerald-400"
          >
            {quoting ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : layer === "sovereign" ? (
              <Sparkles aria-hidden className="size-4" />
            ) : (
              <Zap aria-hidden className="size-4" />
            )}
            {quoting
              ? "Fetching quote…"
              : layer === "sovereign"
                ? "Get free Sovereign quote"
                : "Get Edge quote · 0.0001 USDC"}
          </Button>
        )}

        {quote && !expired && (
          <div className="space-y-3">
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <Timer aria-hidden className="size-3.5 shrink-0" />
              <span className="font-mono">Quote expires in {quoteCd.secondsLeft}s</span>
              <Progress
                aria-label="Quote time remaining"
                value={quotePct}
                className="h-1.5 flex-1 bg-emerald-500/15 [&>div]:bg-emerald-500"
              />
            </div>
            <ExecutionStepper
              quote={quote}
              x402Paid={x402Paid}
              committing={committing}
              revealing={revealing}
              commit={commit}
              commitHash={commitHash}
              reveal={reveal}
              quoteSecsLeft={quoteCd.secondsLeft}
              revealSecsLeft={revealCd.secondsLeft}
              revealSecsTotal={revealCd.totalSeconds}
              onCommit={() => void doCommit()}
              onReveal={() => void doReveal()}
              onReset={resetSwap}
            />
          </div>
        )}
      </CardContent>

      <X402Dialog
        open={payment != null}
        payment={payment}
        rawHeader={rawPaymentHeader}
        busy={paying || retrying}
        retrying={retrying}
        onConfirm={() => void confirmPayment()}
        onOpenChange={(o) => {
          if (!o) {
            setPayment(null);
            setRawPaymentHeader(null);
          }
        }}
      />
    </Card>
  );
}
