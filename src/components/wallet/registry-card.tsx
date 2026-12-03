"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Database, Layers, RefreshCw, Route as RouteIcon, ShieldCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { CHAINS, type ChainId } from "@/lib/wallet-types";
import type { RegistryAsset, RegistryResponse } from "@/lib/server/capital-registry";

import { CopyText } from "./copy-text";

/** Capability-graph axes (schema v0.2.0) — badge tones for the new fields. */
const LEGAL_CLASS_TONE: Record<string, string> = {
  "tokenized-debt-security": "bg-amber-500/15 text-amber-300",
  "tokenized-equity": "bg-amber-500/15 text-amber-300",
  "lp-receipt": "bg-sky-500/15 text-sky-300",
  "stablecoin": "bg-emerald-500/15 text-emerald-300",
  "native": "bg-muted text-muted-foreground",
  "derivative-receipt": "bg-rose-500/15 text-rose-300",
};

/**
 * RegistryCard — the dashboard face of the Capital State Registry read path
 * (GET /api/registry, the launch product). Public, wallet-independent:
 * REGISTRY READS NEVER GATE (RFC §6.6) and this panel is facts-only — no
 * recommendation surface, quotes stay the only executable numbers.
 */
const CHAIN_KEYS = Object.keys(CHAINS) as ChainId[];

const CAPITAL_STATE_TONE: Record<RegistryAsset["capitalState"], string> = {
  IDLE: "bg-muted text-muted-foreground",
  YIELD_ACCRUING: "bg-emerald-500/15 text-emerald-300",
  STAKED: "bg-amber-500/15 text-amber-300",
  WRAPPED: "bg-sky-500/15 text-sky-300",
};

const DEPLOYMENT_TONE: Record<RegistryAsset["deployment"], string> = {
  canonical: "bg-emerald-500/15 text-emerald-300",
  "accepted-undeployed": "bg-amber-500/15 text-amber-300",
  "external-live": "bg-sky-500/15 text-sky-300",
  "external-proposed": "bg-muted text-muted-foreground",
};

interface Filters {
  chainId: string; // "all" | chain key
  capitalState: string; // "all" | state
  symbol: string;
}

const DEFAULT_FILTERS: Filters = { chainId: "all", capitalState: "all", symbol: "" };

function buildQuery(f: Filters): string {
  const p = new URLSearchParams();
  if (f.chainId !== "all") p.set("chainId", f.chainId);
  if (f.capitalState !== "all") p.set("capitalState", f.capitalState);
  if (f.symbol.trim().length > 0) p.set("symbol", f.symbol.trim());
  const s = p.toString();
  return s.length > 0 ? `?${s}` : "";
}

function shortHash(hash: string): string {
  return hash.length > 18 ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : hash;
}

export function RegistryCard() {
  const [data, setData] = useState<RegistryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const etagRef = useRef<string | null>(null);
  const dataRef = useRef<RegistryResponse | null>(null);

  const load = useCallback(async (f: Filters) => {
    setLoading(true);
    setError(null);
    try {
      const headers: HeadersInit = {};
      if (etagRef.current) headers["If-None-Match"] = etagRef.current;
      const res = await fetch(`/api/registry${buildQuery(f)}`, { headers });
      if (res.status === 304 && dataRef.current) {
        // R4-20 revalidation: content unchanged, keep the snapshot.
        setData(dataRef.current);
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { code?: string; message?: string } | null;
        throw new Error(body?.message ?? `registry read failed (${res.status})`);
      }
      const payload = (await res.json()) as RegistryResponse;
      etagRef.current = res.headers.get("ETag");
      dataRef.current = payload;
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registry read failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filters);
  }, [load, filters]);

  const assets = data?.assets ?? [];
  const routes = data?.routes ?? [];
  const liveChains = new Set(assets.map((a) => a.chainId)).size;
  const executableRoutes = routes.filter((r) => r.executableNow).length;

  return (
    <Card className="border-border/60 bg-card gap-4 py-4 sm:gap-6 sm:py-6" aria-label="Capital State Registry">
      <CardHeader className="px-4 pb-0 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <Database aria-hidden className="size-4 text-emerald-300" />
              Capital State Registry
              <Badge variant="outline" className="font-mono text-[10px]">
                {data?.attestation.registryVersion ?? "v0.2.0"}
              </Badge>
              {data?.stale ? (
                <Badge variant="destructive" className="text-[10px]">
                  stale · {data.staleDetail.length} group{data.staleDetail.length === 1 ? "" : "s"} degraded
                </Badge>
              ) : (
                <Badge className="bg-emerald-500/15 text-emerald-300 text-[10px]">
                  <ShieldCheck aria-hidden className="size-3" />
                  fresh
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              Facts, not advice — reads never gate. {assets.length} assets · {routes.length} routes ({executableRoutes} executable now) · {liveChains} chains
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {data ? (
              <CopyText
                value={data.attestation.payloadHash}
                display={shortHash(data.attestation.payloadHash)}
                className="border bg-background/60 font-mono"
                title="Copy attestation payloadHash (RFC 8785 JCS, RA-1)"
              />
            ) : null}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Refresh registry"
              onClick={() => void load(filters)}
              className="size-8"
            >
              <RefreshCw aria-hidden className={cn("size-3.5", loading && "animate-spin")} />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 px-4 pb-2 sm:px-6">
        {/* Filter row — server-side filters (GET /api/registry query contract). */}
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={filters.chainId}
            onValueChange={(v) => setFilters((f) => ({ ...f, chainId: v }))}
          >
            <SelectTrigger aria-label="Filter by chain" className="h-8 w-[150px] text-xs">
              <SelectValue placeholder="Chain" />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="all">All chains</SelectItem>
              {CHAIN_KEYS.map((k) => (
                <SelectItem key={k} value={k}>
                  {CHAINS[k].name}
                  {CHAINS[k].status === "dormant" ? " (dormant)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={filters.capitalState}
            onValueChange={(v) => setFilters((f) => ({ ...f, capitalState: v }))}
          >
            <SelectTrigger aria-label="Filter by capital state" className="h-8 w-[150px] text-xs">
              <SelectValue placeholder="Capital state" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All states</SelectItem>
              <SelectItem value="IDLE">IDLE</SelectItem>
              <SelectItem value="YIELD_ACCRUING">YIELD_ACCRUING</SelectItem>
              <SelectItem value="STAKED">STAKED</SelectItem>
              <SelectItem value="WRAPPED">WRAPPED</SelectItem>
            </SelectContent>
          </Select>
          <Input
            aria-label="Filter by symbol"
            placeholder="Symbol (e.g. USDC)"
            value={filters.symbol}
            onChange={(e) => setFilters((f) => ({ ...f, symbol: e.target.value }))}
            className="h-8 w-[140px] text-xs"
          />
          {CHAINS[filters.chainId as ChainId]?.status === "dormant" ? (
            <span className="text-[11px] text-muted-foreground">
              Dormant chain — empty result is the friendly read (never an error).
            </span>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : loading && !data ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-2/3" />
          </div>
        ) : (
          <Tabs defaultValue="assets">
            <TabsList className="h-8">
              <TabsTrigger value="assets" className="gap-1.5 text-xs">
                <Database aria-hidden className="size-3" />
                Assets ({assets.length})
              </TabsTrigger>
              <TabsTrigger value="routes" className="gap-1.5 text-xs">
                <RouteIcon aria-hidden className="size-3" />
                Routes ({routes.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="assets" className="mt-2">
              <div className="max-h-72 overflow-y-auto rounded-md border" tabIndex={0} aria-label="Registry assets">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-muted/80 backdrop-blur">
                    <tr className="text-muted-foreground">
                      <th className="px-3 py-2 font-medium">Chain</th>
                      <th className="px-3 py-2 font-medium">Symbol</th>
                      <th className="px-3 py-2 font-medium">State</th>
                      <th className="px-3 py-2 font-medium">Exposure</th>
                      <th className="hidden px-3 py-2 font-medium md:table-cell">Legal class</th>
                      <th className="px-3 py-2 font-medium">Deployment</th>
                      <th className="px-3 py-2 text-right font-medium">Yield</th>
                      <th className="hidden px-3 py-2 font-medium sm:table-cell">Freshness</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assets.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">
                          No assets match the filter — honest emptiness is the answer, not an error.
                        </td>
                      </tr>
                    ) : (
                      assets.map((a) => (
                        <tr key={`${a.chainId}:${a.symbol}`} className="border-t border-border/50">
                          <td className="px-3 py-1.5 font-medium">{CHAINS[a.chainId]?.name ?? a.chainId}</td>
                          <td className="px-3 py-1.5 font-mono">
                            {a.symbol}
                            {a.referenceAsset ? <span className="text-[10px] text-muted-foreground"> · {a.referenceAsset}</span> : null}
                          </td>
                          <td className="px-3 py-1.5">
                            <Badge className={cn("text-[10px]", CAPITAL_STATE_TONE[a.capitalState])}>
                              {a.capitalState}
                            </Badge>
                          </td>
                          <td className="px-3 py-1.5">{a.exposure}</td>
                          <td className="hidden px-3 py-1.5 md:table-cell">
                            {a.legalClass ? (
                              <Badge variant="outline" className={cn("text-[10px]", LEGAL_CLASS_TONE[a.legalClass] ?? "")}>
                                {a.legalClass}
                                {a.legalClassSource === "verified" ? " · verified" : ""}
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-3 py-1.5">
                            <Badge variant="outline" className={cn("text-[10px]", DEPLOYMENT_TONE[a.deployment])}>
                              {a.deployment}
                            </Badge>
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                            {a.yield?.rateBps != null ? `${a.yield.rateBps} bps` : "—"}
                          </td>
                          <td className="hidden px-3 py-1.5 text-muted-foreground sm:table-cell">{a.freshnessClass}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </TabsContent>

            <TabsContent value="routes" className="mt-2">
              <div className="max-h-72 overflow-y-auto rounded-md border" tabIndex={0} aria-label="Registry routes">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-muted/80 backdrop-blur">
                    <tr className="text-muted-foreground">
                      <th className="px-3 py-2 font-medium">Route</th>
                      <th className="px-3 py-2 font-medium">Chain</th>
                      <th className="px-3 py-2 font-medium">Class</th>
                      <th className="hidden px-3 py-2 font-medium sm:table-cell">Executor</th>
                      <th className="px-3 py-2 font-medium">Executable</th>
                      <th className="px-3 py-2 text-right font-medium">Latency</th>
                    </tr>
                  </thead>
                  <tbody>
                    {routes.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                          No routes match the filter.
                        </td>
                      </tr>
                    ) : (
                      routes.map((r) => (
                        <tr key={r.routeId} className="border-t border-border/50">
                          <td className="px-3 py-1.5 font-mono">
                            {r.fromSymbol}→{r.toSymbol}
                          </td>
                          <td className="px-3 py-1.5">{CHAINS[r.chainId]?.name ?? r.chainId}</td>
                          <td className="px-3 py-1.5">
                            <Badge variant="outline" className="text-[10px]">{r.class}</Badge>
                          </td>
                          <td className="hidden px-3 py-1.5 text-muted-foreground sm:table-cell">{r.executor}</td>
                          <td className="px-3 py-1.5">
                            {r.executableNow ? (
                              <Badge className="bg-emerald-500/15 text-emerald-300 text-[10px]">now</Badge>
                            ) : r.activationTier ? (
                              <Badge variant="outline" className="text-[10px] text-muted-foreground">
                                <Layers aria-hidden className="mr-1 size-2.5" />
                                tier-gated {r.activationTier}
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px] text-muted-foreground">
                                <Layers aria-hidden className="mr-1 size-2.5" />
                                phase-gated
                              </Badge>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                            {r.latencySeconds.typical}s
                            {r.latencySeconds.worst != null ? ` / ${r.latencySeconds.worst}s` : " / ∞"}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </TabsContent>
          </Tabs>
        )}

        {data ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {data.note} Valid until{" "}
            <span className="font-mono">{new Date(Number(data.attestation.validUntil) * 1000).toISOString()}</span> (TTL
            ≤ 24h, RA-2). Signer: {data.attestation.signer ?? "null (keyless dev posture, RA-4 open)"}.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
