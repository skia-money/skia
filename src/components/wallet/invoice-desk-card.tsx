"use client";

/**
 * InvoiceDeskCard — work-order step 3 console panel: the payment-intent
 * service over the event ledger. The desk (relayer) issues receivables; the
 * selected wallet is the DEBTOR. One attempt walks the golden path:
 * Request intent (10-minute Order template + fresh nonce) -> Sign (custodial
 * demo posture) -> Commit -> Reveal & settle (creditor-executed swap) — and
 * the invoiceId <-> attempt <-> nonce <-> txHash <-> chainId mapping is the
 * headline, rendered as the chain it is.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, BadgeCheck, FileText, Loader2, ReceiptText, ShieldCheck, Timer } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { truncateMid } from "./lib";
import { api, toErrorMessage, useWalletStore } from "./use-wallet";
import { cn } from "@/lib/utils";

/* ----------------------------------------------------------------- types */

interface Receivable {
  invoiceId: string;
  claimHash: string;
  issuer: string;
  debtor: string;
  currency: string;
  settleChainId: number;
  faceAmount: string;
  status: string;
  outstanding: string;
  paidToDate: string;
  creditedToDate: string;
  openDisputedAmount: string;
  overdue: boolean;
  lateFeeAccrued: string;
  surplus: string;
  dueAt: number;
}

interface Attempt {
  invoiceId: string;
  attemptId: string;
  attemptSeq: number;
  nonce: string;
  chainId: number;
  status: string;
  txHash: string | null;
  orderDigest: string | null;
  templateId: string;
  paymentCurrency: string | null;
  idempotencyKey: string;
  createdAt: string;
  expiresAt: string;
  receiptRefs: string[];
  failureReason: string | null;
}

interface InvoicesResponse {
  receivables: (Receivable & { eventCount?: number })[];
  count: number;
  nowSeconds: number;
  activeChain: { label: string; chainIdNumeric: number; swapErc20: string };
}

interface InvoiceDetailResponse {
  receivable: Receivable;
  attempts: Attempt[];
  sweep: { expired: number; scanned: number };
  nowSeconds: number;
}

interface OrderTemplate {
  signerWallet: string;
  signerToken: string;
  signerAmount: string;
  senderWallet: string;
  senderToken: string;
  senderAmount: string;
  protocolFee: string;
  nonce: string;
  expiry: string;
}

interface SignedOrder extends OrderTemplate {
  signature: string;
  signatureType: number;
}

const TERMINAL_STATUSES = new Set(["RECEIPTED", "FAILED", "EXPIRED"]);

/* Brand state tones (docs/brand/BRAND_GUIDE.md): pending amber while the
   invoice is in flight, Ice when settled, failed red, neutral zinc when
   rejected, voided or expired. The text label always carries the state. */
const STATUS_TONE: Record<string, string> = {
  ISSUED: "bg-pending/15 text-pending border-pending/30",
  ACKNOWLEDGED: "bg-pending/15 text-pending border-pending/30",
  PARTIALLY_PAID: "bg-pending/15 text-pending border-pending/30",
  SETTLED: "bg-ice/15 text-ice border-ice/30",
  REJECTED: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
  VOIDED: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
  DEFAULTED: "bg-failed/15 text-failed border-failed/30",
  INTENT_CREATED: "bg-pending/15 text-pending border-pending/30",
  ORDER_SIGNED: "bg-pending/15 text-pending border-pending/30",
  SUBMITTED: "bg-pending/15 text-pending border-pending/30",
  RECEIPTED: "bg-ice/15 text-ice border-ice/30",
  FAILED: "bg-failed/15 text-failed border-failed/30",
  EXPIRED: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
};

/** Human units (atomic -> decimal) for the card's own display. */
function toHuman(atomic: string, decimals = 6): string {
  const n = BigInt(atomic || "0");
  const whole = n / BigInt(10 ** decimals);
  const frac = n % BigInt(10 ** decimals);
  const fracStr = frac.toString().padStart(decimals, "0").replace(/0+$/, "");
  return fracStr ? `${whole}.${fracStr.slice(0, 4)}` : whole.toString();
}

function countdown(expiresAtIso: string, nowMs: number): string {
  const left = Math.floor((Date.parse(expiresAtIso) - nowMs) / 1000);
  if (left <= 0) return "expired";
  const m = Math.floor(left / 60);
  const s = left % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/* ------------------------------------------------------------- component */

export function InvoiceDeskCard() {
  const wallet = useWalletStore((s) => s.wallet);
  const [book, setBook] = useState<InvoicesResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<InvoiceDetailResponse | null>(null);
  const [amount, setAmount] = useState("1000");
  const [currency, setCurrency] = useState("USDC");
  const [issuing, setIssuing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [signedOrder, setSignedOrder] = useState<SignedOrder | null>(null);
  const [commitId, setCommitId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isDebtor = !!(
    wallet &&
    detail &&
    wallet.address.toLowerCase() === detail.receivable.debtor.toLowerCase()
  );

  const loadBook = useCallback(async () => {
    try {
      const res = await api<InvoicesResponse>("/api/invoices");
      setBook(res);
      setSelectedId((cur) => cur ?? res.receivables[0]?.invoiceId ?? null);
    } catch (error) {
      console.error("invoice book failed:", error);
    }
  }, []);

  const loadDetail = useCallback(async (invoiceId: string) => {
    try {
      const res = await api<InvoiceDetailResponse>(`/api/invoices/${invoiceId}`);
      setDetail(res);
    } catch (error) {
      console.error("invoice detail failed:", error);
    }
  }, []);

  useEffect(() => {
    void loadBook();
    const t = setInterval(() => void loadBook(), 15000);
    return () => clearInterval(t);
  }, [loadBook]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const liveAttempt = useMemo(
    () => detail?.attempts.find((a) => !TERMINAL_STATUSES.has(a.status)) ?? null,
    [detail],
  );

  async function issueDemo() {
    if (!wallet) return;
    setIssuing(true);
    try {
      const res = await api<{ invoiceId: string }>("/api/invoices/demo", {
        method: "POST",
        body: JSON.stringify({ debtor: wallet.address, currency, humanAmount: amount }),
      });
      toast.success(`Invoice issued: ${res.invoiceId}`, { description: "desk-signed InvoiceClaim (D-INV-1); the ledger appended ISSUE" });
      setSelectedId(res.invoiceId);
      await loadBook();
      await loadDetail(res.invoiceId);
    } catch (error) {
      toast.error("Demo issue failed", { description: toErrorMessage(error) });
    } finally {
      setIssuing(false);
    }
  }

  async function requestIntent(invoiceId: string) {
    setBusy(invoiceId);
    try {
      const res = await api<{ attempt: { id: string; nonce: string; attemptSeq: number }; expiresAt: number }>(
        `/api/invoices/${invoiceId}/payments`,
        { method: "POST", body: JSON.stringify({ templateId: "swap-direct" }) },
      );
      setSignedOrder(null);
      setCommitId(null);
      toast.success(`Intent created: attempt #${res.attempt.attemptSeq}`, {
        description: `fresh nonce ${res.attempt.nonce.slice(0, 12)}… · 10-minute Order template (expiry ${new Date(res.expiresAt * 1000).toLocaleTimeString()})`,
      });
      await loadDetail(invoiceId);
      await loadBook();
    } catch (error) {
      toast.error("Intent failed", { description: toErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  async function signOrder(invoiceId: string, attemptId: string) {
    setBusy(attemptId);
    try {
      const res = await api<{ orderDigest: string; order: SignedOrder }>(
        `/api/invoices/${invoiceId}/payments/sign`,
        { method: "POST", body: JSON.stringify({ attemptId }) },
      );
      setSignedOrder(res.order);
      toast.success("Order signed (custodial demo)", {
        description: `debtor signature bound; orderDigest ${truncateMid(res.orderDigest, 10, 8)}`,
      });
      await loadDetail(invoiceId);
    } catch (error) {
      toast.error("Sign failed", { description: toErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  async function commitOrder(invoiceId: string, attemptId: string) {
    if (!signedOrder) return;
    setBusy(attemptId);
    try {
      const commitNonce = `0x${Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("")}`;
      const hashRes = await api<{ commitmentHash: string }>("/api/commitment-hash", {
        method: "POST",
        body: JSON.stringify({
          signerWallet: signedOrder.signerWallet,
          signerToken: signedOrder.signerToken,
          signerAmount: signedOrder.signerAmount,
          senderWallet: signedOrder.senderWallet,
          senderToken: signedOrder.senderToken,
          senderAmount: signedOrder.senderAmount,
          commitmentExpiry: signedOrder.expiry,
          commitNonce,
        }),
      });
      const res = await api<{ commitId: string }>("/api/commit", {
        method: "POST",
        body: JSON.stringify({
          commitmentHash: hashRes.commitmentHash,
          commitNonce,
          signerWallet: signedOrder.signerWallet,
          signerToken: signedOrder.signerToken,
          signerAmount: signedOrder.signerAmount,
          senderWallet: signedOrder.senderWallet,
          senderToken: signedOrder.senderToken,
          senderAmount: signedOrder.senderAmount,
          commitmentExpiry: signedOrder.expiry,
          attemptId,
        }),
      });
      setCommitId(res.commitId);
      toast.success("Commit accepted", { description: `commitId ${truncateMid(res.commitId, 8, 6)}; attempt SUBMITTED (the lanes bound via attemptId)` });
      await loadDetail(invoiceId);
    } catch (error) {
      toast.error("Commit failed", { description: toErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  }

  async function revealOrder(invoiceId: string, attemptId: string) {
    if (!signedOrder || !commitId) return;
    setBusy(attemptId);
    try {
      const res = await api<{
        txHash: string;
        mapping: { attemptId: string; nonce: string; chainId: number; txHash: string; status: string };
        invoiceStatusAfter: string;
        paymentEventId: string;
      }>("/api/reveal", {
        method: "POST",
        body: JSON.stringify({ commitId, attemptId, order: signedOrder }),
      });
      toast.success("Swap receipted: attempt RECEIPTED", {
        description: `tx ${truncateMid(res.txHash, 10, 8)} · PAYMENT event ${res.paymentEventId} · invoice ${res.invoiceStatusAfter}`,
      });
      setSignedOrder(null);
      setCommitId(null);
      await loadDetail(invoiceId);
      await loadBook();
    } catch (error) {
      toast.error("Reveal failed", { description: toErrorMessage(error) });
      await loadDetail(invoiceId);
    } finally {
      setBusy(null);
    }
  }

  if (!wallet) return null;

  return (
    <Card className="border-ice/20 bg-zinc-950/60">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ReceiptText className="h-4 w-4 text-ice" aria-hidden />
            Invoice desk: payment intents
            <Badge variant="outline" className="border-ice/30 bg-ice/10 text-ice">
              step 3
            </Badge>
          </CardTitle>
          {book ? (
            <Badge variant="outline" className="border-zinc-700 text-zinc-400">
              active chain {book.activeChain.label} · {book.activeChain.chainIdNumeric}
            </Badge>
          ) : null}
        </div>
        <p className="text-xs text-zinc-500">
          The desk (relayer) issues receivables; your wallet is the DEBTOR. One attempt = one fresh nonce (R-2),
          one 10-minute Order template, settled over the existing commit/reveal lanes.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* demo issue */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1">
            <label className="text-xs text-zinc-500" htmlFor="invoice-amount">
              Face amount
            </label>
            <Input
              id="invoice-amount"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
              inputMode="decimal"
              className="h-9"
            />
          </div>
          <div className="w-full space-y-1 sm:w-36">
            <label className="text-xs text-zinc-500">Currency</label>
            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="USDC">USDC</SelectItem>
                <SelectItem value="DAI">DAI</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button onClick={() => void issueDemo()} disabled={issuing || !amount} className="h-9 sm:mb-0">
            {issuing ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
            Issue invoice (desk-signed)
          </Button>
        </div>

        <Separator />

        {/* receivable book */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">Receivable book</span>
            <span className="text-xs text-zinc-600">{book ? `${book.count} invoice(s)` : "loading…"}</span>
          </div>
          <div className="max-h-44 overflow-y-auto pr-1">
            <div className="space-y-1.5">
              {(book?.receivables ?? []).map((r) => (
                <button
                  key={r.invoiceId}
                  type="button"
                  onClick={() => setSelectedId(r.invoiceId)}
                  className={cn(
                    "flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors",
                    selectedId === r.invoiceId
                      ? "border-ice/40 bg-ice/5"
                      : "border-zinc-800 bg-zinc-900/40 hover:border-zinc-700",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="font-mono text-xs text-zinc-400">{truncateMid(r.invoiceId, 8, 6)}</span>
                    <Badge variant="outline" className={cn("text-[10px]", STATUS_TONE[r.status] ?? "text-zinc-400")}>
                      {r.status}
                    </Badge>
                    {r.overdue ? (
                      <Badge variant="outline" className="border-failed/30 bg-failed/10 text-[10px] text-failed">
                        overdue
                      </Badge>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-xs text-zinc-400">
                    {toHuman(r.outstanding)} / {toHuman(r.faceAmount)} {r.currency}
                  </span>
                </button>
              ))}
              {book && book.receivables.length === 0 ? (
                <p className="py-3 text-center text-xs text-zinc-600">No invoices yet; issue one above.</p>
              ) : null}
            </div>
          </div>
        </div>

        {/* selected invoice detail */}
        {detail ? (
          <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-medium text-zinc-200">
                <ShieldCheck className="h-4 w-4 text-ice" aria-hidden />
                {truncateMid(detail.receivable.invoiceId, 10, 8)}
                <Badge variant="outline" className={cn("text-[10px]", STATUS_TONE[detail.receivable.status])}>
                  {detail.receivable.status}
                </Badge>
              </span>
              <span className="text-xs text-zinc-500">
                outstanding {toHuman(detail.receivable.outstanding)} {detail.receivable.currency} · paid{" "}
                {toHuman(detail.receivable.paidToDate)} · credited {toHuman(detail.receivable.creditedToDate)}
                {detail.receivable.openDisputedAmount !== "0"
                  ? ` · disputed ${toHuman(detail.receivable.openDisputedAmount)}`
                  : null}
              </span>
            </div>

            {/* attempts + mapping */}
            <div className="space-y-2">
              {detail.attempts.length === 0 ? (
                <p className="py-2 text-xs text-zinc-600">No payment attempts yet.</p>
              ) : null}
              {detail.attempts
                .slice()
                .reverse()
                .map((a) => {
                  const isLive = !TERMINAL_STATUSES.has(a.status);
                  const isCurrent = liveAttempt?.attemptId === a.attemptId;
                  return (
                    <div key={a.attemptId} className="space-y-2 rounded-md border border-zinc-800 bg-zinc-950/60 p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-2">
                          <Badge variant="outline" className={cn("text-[10px]", STATUS_TONE[a.status])}>
                            {a.status}
                          </Badge>
                          <span className="text-xs text-zinc-400">
                            attempt #{a.attemptSeq} · <span className="font-mono">{truncateMid(a.attemptId, 8, 6)}</span>
                          </span>
                        </span>
                        {isLive ? (
                          <span className="flex items-center gap-1 text-xs text-pending">
                            <Timer className="h-3.5 w-3.5" aria-hidden />
                            {countdown(a.expiresAt, nowMs)}
                          </span>
                        ) : (
                          <span className="text-[10px] text-zinc-600">{a.failureReason ? truncateMid(a.failureReason, 28, 0) : "terminal"}</span>
                        )}
                      </div>

                      {/* THE MAPPING — the product */}
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-500">
                        <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5">
                          inv {truncateMid(a.invoiceId, 6, 4)}
                        </span>
                        <ArrowRight className="h-3 w-3 text-zinc-700" aria-hidden />
                        <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5">
                          at {truncateMid(a.attemptId, 6, 4)}#{a.attemptSeq}
                        </span>
                        <ArrowRight className="h-3 w-3 text-zinc-700" aria-hidden />
                        <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5">
                          nonce {truncateMid(a.nonce, 6, 4)}
                        </span>
                        <ArrowRight className="h-3 w-3 text-zinc-700" aria-hidden />
                        <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5">chain {a.chainId}</span>
                        <ArrowRight className="h-3 w-3 text-zinc-700" aria-hidden />
                        {a.txHash ? (
                          <span className="rounded border border-ice/30 bg-ice/10 px-1.5 py-0.5 text-ice">
                            tx {truncateMid(a.txHash, 8, 6)}
                          </span>
                        ) : (
                          <span className="rounded border border-dashed border-zinc-800 px-1.5 py-0.5 text-zinc-700">
                            tx —
                          </span>
                        )}
                      </div>

                      {/* the golden-path stepper */}
                      {isCurrent && isDebtor ? (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {a.status === "INTENT_CREATED" ? (
                            <Button size="sm" variant="outline" className="h-8" disabled={busy === a.attemptId} onClick={() => void signOrder(a.invoiceId, a.attemptId)}>
                              {busy === a.attemptId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BadgeCheck className="h-3.5 w-3.5" />}
                              Sign order (custodial demo)
                            </Button>
                          ) : null}
                          {a.status === "ORDER_SIGNED" ? (
                            <Button size="sm" variant="outline" className="h-8" disabled={busy === a.attemptId || !signedOrder} onClick={() => void commitOrder(a.invoiceId, a.attemptId)}>
                              {busy === a.attemptId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                              Commit
                            </Button>
                          ) : null}
                          {a.status === "SUBMITTED" ? (
                            <Button size="sm" className="h-8" disabled={busy === a.attemptId || !signedOrder || !commitId} onClick={() => void revealOrder(a.invoiceId, a.attemptId)}>
                              {busy === a.attemptId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ReceiptText className="h-3.5 w-3.5" />}
                              Reveal &amp; settle
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
            </div>

            {detail.attempts.length > 0 && !liveAttempt ? (
              <div className="flex items-center justify-between pt-1">
                <span className="text-xs text-zinc-600">
                  No live attempt; the next one takes the next attemptSeq and a FRESH nonce (R-2).
                </span>
                <Button size="sm" variant="secondary" className="h-8" disabled={busy === "new"} onClick={() => void requestIntent(detail.receivable.invoiceId)}>
                  {busy === "new" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Request intent
                </Button>
              </div>
            ) : null}
            {detail.attempts.length === 0 ? (
              <div className="flex justify-end">
                <Button size="sm" variant="secondary" className="h-8" disabled={busy === "new"} onClick={() => void requestIntent(detail.receivable.invoiceId)}>
                  {busy === "new" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Request intent
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
