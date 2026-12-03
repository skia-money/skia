"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, ChevronDown, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import type { WebhookSubscriptionResponse } from "@/lib/wallet-types";
import { relTime } from "./lib";
import { api, asArray, toErrorMessage, useWalletStore } from "./use-wallet";

const WEBHOOK_EVENTS = ["quote.confirmed", "order.settled", "tier.changed"] as const;

export function WebhooksCard() {
  const wallet = useWalletStore((s) => s.wallet);
  const [open, setOpen] = useState(false);
  const [subs, setSubs] = useState<WebhookSubscriptionResponse[]>([]);
  const [loading, setLoading] = useState(false);
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>(["order.settled"]);
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const loadedOnce = useRef(false);

  const loadSubs = useCallback(async () => {
    setLoading(true);
    try {
      const raw = await api<unknown>("/api/webhook/subscriptions");
      setSubs(asArray<WebhookSubscriptionResponse>(raw, ["subscriptions", "items"]));
    } catch (error) {
      console.error("loadSubscriptions failed:", error);
      toast.error(toErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && !loadedOnce.current && wallet) {
      loadedOnce.current = true;
      void loadSubs();
    }
  }, [open, wallet, loadSubs]);

  function toggleEvent(event: string, checked: boolean) {
    setEvents((prev) =>
      checked ? Array.from(new Set([...prev, event])) : prev.filter((e) => e !== event),
    );
  }

  async function createSub() {
    const trimmed = url.trim();
    if (!/^https?:\/\/.+/.test(trimmed)) {
      toast.error("Enter a valid callback URL (http/https)");
      return;
    }
    if (events.length === 0) {
      toast.error("Pick at least one event");
      return;
    }
    setCreating(true);
    try {
      await api<WebhookSubscriptionResponse>("/api/webhook/subscriptions", {
        method: "POST",
        body: JSON.stringify({ callbackUrl: trimmed, events }),
      });
      toast.success("Webhook subscription created", { description: `${trimmed} · ${events.join(", ")}` });
      setUrl("");
      await loadSubs();
    } catch (error) {
      console.error("createSubscription failed:", error);
      toast.error(toErrorMessage(error));
    } finally {
      setCreating(false);
    }
  }

  async function deleteSub(id: string) {
    setDeletingId(id);
    try {
      await api<void>(`/api/webhook/subscriptions/${id}`, { method: "DELETE" });
      setSubs((prev) => prev.filter((s) => s.subscriptionId !== id));
      toast.success("Subscription deleted");
    } catch (error) {
      console.error("deleteSubscription failed:", error);
      toast.error(toErrorMessage(error));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <Card className="border-border/60 bg-card py-4 sm:py-6">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CardHeader className="px-4 pb-0 sm:px-6">
          <CollapsibleTrigger className="group flex w-full items-center justify-between gap-2 rounded-lg text-left">
            <CardTitle className="flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground">
              <Bell aria-hidden className="size-4" />
              Webhooks
              {subs.length > 0 && <span className="font-mono text-xs">({subs.length})</span>}
            </CardTitle>
            <ChevronDown
              aria-hidden
              className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
            />
          </CollapsibleTrigger>
        </CardHeader>
        <CollapsibleContent>
          <CardContent className="space-y-4 px-4 pb-1 pt-4 sm:px-6">
            <div className="space-y-2.5">
              <Input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://agent.example/hooks/swap"
                inputMode="url"
                autoComplete="off"
                aria-label="Callback URL"
                className="h-10 font-mono text-xs"
              />
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {WEBHOOK_EVENTS.map((ev) => (
                  <label key={ev} className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                    <Checkbox
                      checked={events.includes(ev)}
                      onCheckedChange={(v) => toggleEvent(ev, v === true)}
                      aria-label={`Subscribe to ${ev}`}
                    />
                    <span className="font-mono">{ev}</span>
                  </label>
                ))}
              </div>
              <Button
                size="sm"
                onClick={() => void createSub()}
                disabled={creating}
                className="h-9 gap-1.5 bg-emerald-500 font-medium text-emerald-950 hover:bg-emerald-400"
              >
                {creating ? (
                  <Loader2 aria-hidden className="size-3.5 animate-spin" />
                ) : (
                  <Plus aria-hidden className="size-3.5" />
                )}
                Subscribe
              </Button>
            </div>

            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {loading ? (
                <p className="py-2 text-xs text-muted-foreground">Loading subscriptions…</p>
              ) : subs.length === 0 ? (
                <p className="py-2 text-xs text-muted-foreground">No subscriptions yet.</p>
              ) : (
                subs.map((s) => (
                  <div
                    key={s.subscriptionId}
                    className="flex items-center gap-2 rounded-lg border border-border/40 px-2.5 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs">{s.callbackUrl}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-1">
                        {(s.events ?? []).map((ev) => (
                          <Badge
                            key={ev}
                            variant="outline"
                            className="px-1 py-0 font-mono text-[9px] text-muted-foreground"
                          >
                            {ev}
                          </Badge>
                        ))}
                        <span className="ml-1 text-[10px] text-muted-foreground">
                          {s.createdAt ? relTime(s.createdAt) : ""}
                        </span>
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Delete subscription"
                      onClick={() => void deleteSub(s.subscriptionId)}
                      disabled={deletingId === s.subscriptionId}
                      className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      {deletingId === s.subscriptionId ? (
                        <Loader2 aria-hidden className="size-3.5 animate-spin" />
                      ) : (
                        <Trash2 aria-hidden className="size-3.5" />
                      )}
                    </Button>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}
