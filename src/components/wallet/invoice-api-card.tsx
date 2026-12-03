"use client";

/**
 * InvoiceApiCard — work-order step 4 console panel: the REST+MCP surface over
 * the event ledger + payment-intent substrate. SEVEN /v1 endpoints (spec
 * docs/mvp-spec-v0.4.7.yaml, the v0.4.7 forward contract now SERVED) + FIVE
 * MCP tools (issue_invoice, acknowledge_invoice, pay_invoice, dispute_invoice,
 * get_receivable — names locked in the release notes) on the /api/mcp server.
 * The live console speaks JSON-RPC to the real MCP server — tools/list and a
 * read-path tools/call (get_receivable) run from the browser; write-path
 * tools proxy the /v1 endpoints with bearer forwarding (no forked settlement
 * logic).
 */

import { useCallback, useEffect, useState } from "react";
import { Braces, FileText, Loader2, Plug, ServerCog } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useWalletStore } from "./use-wallet";
import { cn } from "@/lib/utils";

/* ----------------------------------------------------------------- data */

const ENDPOINTS: { method: "GET" | "POST"; path: string; op: string; note: string }[] = [
  { method: "POST", path: "/v1/invoices", op: "issueInvoice", note: "issuer-signed InvoiceClaim (D-INV-1) -> claimHash · R-4 gate runs here (422 on overlap / no declaration)" },
  { method: "POST", path: "/v1/invoices/{id}/ack", op: "acknowledgeInvoice", note: "debtor countersignature — ack|reject, one endpoint" },
  { method: "POST", path: "/v1/invoices/{id}/dispute", op: "disputeInvoice", note: "partial disputes; SUPERSEDES, never sums" },
  { method: "POST", path: "/v1/invoices/{id}/credit-notes", op: "issueCreditNote", note: "the ONLY second EIP-712 type (CreditNotice)" },
  { method: "POST", path: "/v1/invoices/{id}/payments", op: "createPaymentIntent", note: "10-min Order template + fresh nonce (R-2)" },
  { method: "GET", path: "/v1/invoices/{id}/receivable", op: "getInvoiceReceivable", note: "pure fold view — status never stored" },
  { method: "GET", path: "/v1/receivables", op: "listReceivables", note: "two-sided book; lexicographic cursor" },
];

const TOOLS: { name: string; note: string; write: boolean }[] = [
  { name: "issue_invoice", note: "POST /v1/invoices · bearer = issuer", write: true },
  { name: "acknowledge_invoice", note: "POST …/ack · bearer = debtor", write: true },
  { name: "pay_invoice", note: "POST …/payments · 10-min template + mapping", write: true },
  { name: "dispute_invoice", note: "POST …/dispute · never blocks payment", write: true },
  { name: "get_receivable", note: "GET …/receivable · issuer|debtor read", write: false },
];

interface McpCall {
  label: string;
  ok: boolean;
  detail: string;
  body: string | null;
  at: string;
}

const METHOD_TONE: Record<string, string> = {
  GET: "border-sky-500/30 bg-sky-500/10 text-sky-400",
  POST: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
};

/* ----------------------------------------------------------- component */

export function InvoiceApiCard() {
  const wallet = useWalletStore((s) => s.wallet);
  const [latestInvoiceId, setLatestInvoiceId] = useState<string | null>(null);
  const [calls, setCalls] = useState<McpCall[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [toolCount, setToolCount] = useState<number | null>(null);

  const loadLatest = useCallback(async () => {
    try {
      const res = await fetch("/api/invoices", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { receivables?: { invoiceId: string; debtor: string }[] };
      const mine = data.receivables?.find((r) => wallet && r.debtor.toLowerCase() === wallet.address.toLowerCase());
      setLatestInvoiceId(mine?.invoiceId ?? data.receivables?.[0]?.invoiceId ?? null);
    } catch {
      /* the console reads are best-effort */
    }
  }, [wallet]);

  useEffect(() => {
    void loadLatest();
    const t = setInterval(() => void loadLatest(), 20000);
    return () => clearInterval(t);
  }, [loadLatest]);

  async function rpc(method: string, params: Record<string, unknown>, label: string) {
    setBusy(label);
    const at = new Date().toLocaleTimeString();
    try {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
      });
      // Notifications answer 202 Accepted with an empty body (the stateless
      // MCP server's spec-correct posture — never an error).
      if (res.status === 202) {
        setCalls((c) => [{ label, ok: true, detail: `${method} accepted (202, notification)`, body: null, at }, ...c].slice(0, 6));
        return null;
      }
      const text = await res.text();
      if (!text.trim()) {
        setCalls((c) => [{ label, ok: true, detail: `${method} ok (empty body)`, body: null, at }, ...c].slice(0, 6));
        return null;
      }
      const json = JSON.parse(text) as { result?: Record<string, unknown>; error?: { code: number; message: string } };
      if (json.error) {
        setCalls((c) => [{ label, ok: false, detail: `${json.error!.code}: ${json.error!.message}`, body: null, at }, ...c].slice(0, 6));
        return null;
      }
      const result = json.result ?? {};
      if (method === "tools/list") {
        const tools = (result.tools as { name: string }[] | undefined) ?? [];
        setToolCount(tools.length);
      }
      setCalls((c) => [
        { label, ok: true, detail: `${method} ok`, body: JSON.stringify(result, null, 2), at },
        ...c,
      ].slice(0, 6));
      return result;
    } catch (err) {
      setCalls((c) => [{ label, ok: false, detail: err instanceof Error ? err.message : "rpc failed", body: null, at }, ...c].slice(0, 6));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function runToolsList() {
    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "skia-console", version: "0.1.0" } }, "initialize");
    await rpc("tools/list", {}, "tools/list");
    await rpc("notifications/initialized", {}, "initialized");
  }

  async function runGetReceivable() {
    if (!wallet) return;
    if (!latestInvoiceId) {
      setCalls((c) => [{ label: "get_receivable", ok: false, detail: "no invoice on the ledger yet — issue one from the desk above first", body: null, at: new Date().toLocaleTimeString() }, ...c].slice(0, 6));
      return;
    }
    await rpc(
      "tools/call",
      { name: "get_receivable", arguments: { invoiceId: latestInvoiceId, readerAddress: wallet.address } },
      `tools/call · get_receivable (${latestInvoiceId})`,
    );
  }

  return (
    <Card className="border-sky-500/20 bg-zinc-950/60">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Plug className="h-4 w-4 text-sky-400" aria-hidden />
            REST + MCP — Invoice Surface
            <Badge variant="outline" className="border-sky-500/30 bg-sky-500/10 text-sky-400">
              step 4
            </Badge>
          </CardTitle>
          {toolCount !== null ? (
            <Badge variant="outline" className="border-zinc-700 text-zinc-400">
              {toolCount} tools live on /api/mcp
            </Badge>
          ) : null}
        </div>
        <p className="text-xs text-zinc-500">
          The v0.4.7 forward contract, SERVED: seven /v1 endpoints over the event ledger + payment-intent substrate, and five
          MCP tools proxying them with bearer forwarding — one substrate, no forked settlement logic.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-2">
          {/* the seven endpoints */}
          <section aria-label="REST endpoints" className="rounded-lg border border-zinc-800/80 bg-zinc-900/40">
            <div className="flex items-center gap-2 border-b border-zinc-800/80 px-3 py-2">
              <FileText className="h-3.5 w-3.5 text-zinc-500" aria-hidden />
              <h3 className="text-xs font-medium text-zinc-300">7 REST endpoints — /v1 namespace</h3>
            </div>
            <div className="max-h-56 overflow-y-auto" style={{ scrollbarWidth: "thin" }}>
              <ul className="divide-y divide-zinc-800/60">
                {ENDPOINTS.map((e) => (
                  <li key={`${e.method} ${e.path}`} className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className={cn("px-1.5 py-0 font-mono text-[10px]", METHOD_TONE[e.method])}>
                        {e.method}
                      </Badge>
                      <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-300">{e.path}</code>
                    </div>
                    <p className="mt-1 text-[10px] leading-4 text-zinc-500">
                      <span className="font-mono text-zinc-400">{e.op}</span> — {e.note}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* the five tools */}
          <section aria-label="MCP tools" className="rounded-lg border border-zinc-800/80 bg-zinc-900/40">
            <div className="flex items-center gap-2 border-b border-zinc-800/80 px-3 py-2">
              <ServerCog className="h-3.5 w-3.5 text-zinc-500" aria-hidden />
              <h3 className="text-xs font-medium text-zinc-300">5 MCP tools — /api/mcp (JSON-RPC)</h3>
            </div>
            <ul className="divide-y divide-zinc-800/60">
              {TOOLS.map((t) => (
                <li key={t.name} className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className={cn("px-1.5 py-0 font-mono text-[10px]", t.write ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-sky-500/30 bg-sky-500/10 text-sky-400")}>
                      {t.write ? "write" : "read"}
                    </Badge>
                    <code className="font-mono text-[11px] text-zinc-300">{t.name}</code>
                  </div>
                  <p className="mt-1 font-mono text-[10px] leading-4 text-zinc-500">{t.note}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>

        {/* live console */}
        <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Braces className="h-3.5 w-3.5 text-zinc-500" aria-hidden />
              <h3 className="text-xs font-medium text-zinc-300">Live MCP console — JSON-RPC to /api/mcp</h3>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="h-8 border-zinc-700 text-xs text-zinc-300 hover:bg-zinc-800" onClick={() => void runToolsList()} disabled={busy !== null}>
                {busy === "tools/list" ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
                initialize + tools/list
              </Button>
              <Button size="sm" variant="outline" className="h-8 border-sky-500/40 text-xs text-sky-300 hover:bg-sky-500/10" onClick={() => void runGetReceivable()} disabled={busy !== null || !wallet}>
                {busy !== null && busy.startsWith("tools/call") ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
                tools/call · get_receivable
              </Button>
            </div>
          </div>
          {calls.length === 0 ? (
            <p className="mt-2 text-[11px] text-zinc-600">
              Run tools/list to enumerate the server (16 tools: 11 quote-plane + 5 invoice), then tools/call to read the
              latest receivable through the real MCP server.
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              {calls.map((c, i) => (
                <div key={`${c.at}-${i}`} className={cn("rounded-md border px-2.5 py-2", c.ok ? "border-emerald-500/20 bg-emerald-500/5" : "border-red-500/20 bg-red-500/5")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("font-mono text-[10px]", c.ok ? "text-emerald-400" : "text-red-400")}>
                      {c.ok ? "ok" : "error"} · {c.label}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-600">{c.at}</span>
                  </div>
                  {!c.ok ? <p className="mt-1 text-[11px] text-zinc-400">{c.detail}</p> : null}
                  {c.body ? (
                    <pre className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-4 text-zinc-400">{c.body}</pre>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>

        <p className="text-[11px] leading-4 text-zinc-600">
          Write-path tools (issue / acknowledge / pay / dispute) require EIP-712 signatures from the acting party — the MCP
          layer forwards them to /v1 with bearer auth and never forks settlement logic. Settlement itself rides the EXISTING
          /api/commit → /api/reveal lanes (attemptId-bound), which is why the desk card above remains the golden path.
        </p>
      </CardContent>
    </Card>
  );
}
