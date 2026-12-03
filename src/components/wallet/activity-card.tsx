"use client";

import { useEffect, useState } from "react";
import { ArrowRight, ArrowRightLeft, ChevronDown, ExternalLink, EyeOff, Globe, RefreshCw, TriangleAlert, Zap } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { LayerInfo } from "@/lib/wallet-types";
import { ChainBadge, LayerBadge } from "./badges";
import { CopyText } from "./copy-text";
import { fmtAmount, relTime, truncateMid } from "./lib";
import { api, toErrorMessage, useWalletStore } from "./use-wallet";

export function ActivityCard() {
  const trades = useWalletStore((s) => s.trades);
  const tradesLoading = useWalletStore((s) => s.tradesLoading);
  const loadTrades = useWalletStore((s) => s.loadTrades);

  const [layerInfo, setLayerInfo] = useState<LayerInfo | null>(null);
  const [layerLoading, setLayerLoading] = useState(true);
  const [layerError, setLayerError] = useState(false);

  useEffect(() => {
    void loadTrades();
  }, [loadTrades]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = await api<LayerInfo>("/api/layer-info");
        if (!cancelled) setLayerInfo(info);
      } catch (error) {
        console.error("layer-info failed:", error);
        toast.error(toErrorMessage(error));
        if (!cancelled) setLayerError(true);
      } finally {
        if (!cancelled) setLayerLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Registry-driven explorer: settled (on-chain) trade rows link their txHash
  // out for independent verification (item 7 — "every txHash gets a link").
  const explorerBase = layerInfo?.xTestnet?.settlementNetwork.explorer ?? null;

  return (
    <Card className="border-border/60 bg-card gap-4 py-4 sm:gap-6 sm:py-6">
      <CardHeader className="px-4 pb-0 sm:px-6">
        <div className="flex items-center justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <ArrowRightLeft aria-hidden className="size-4 text-emerald-400" />
              Activity
            </CardTitle>
            <CardDescription>Settlements and API layer metadata</CardDescription>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh trades"
            onClick={() => void loadTrades()}
            className="size-8"
          >
            <RefreshCw aria-hidden className={tradesLoading ? "size-3.5 animate-spin" : "size-3.5"} />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-2 sm:px-6">
        <Tabs defaultValue="trades">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="trades" className="h-9">
              Trades
            </TabsTrigger>
            <TabsTrigger value="layer" className="h-9">
              Layer Info
            </TabsTrigger>
          </TabsList>

          <TabsContent value="trades" className="mt-3">
            {tradesLoading ? (
              <div className="space-y-2" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-16 rounded-lg" />
                ))}
              </div>
            ) : trades.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
                <ArrowRightLeft aria-hidden className="size-6 opacity-50" />
                <p className="text-sm">No settlements yet — execute your first swap.</p>
              </div>
            ) : (
              <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
                {trades.map((t) => (
                  <li
                    key={t.id}
                    className="rounded-lg border border-border/40 p-3 transition-colors hover:bg-accent/20"
                  >
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono">
                        {fmtAmount(t.soldAmount)} {t.soldToken}
                        <ArrowRight aria-hidden className="size-3.5 shrink-0 text-emerald-400" />
                        <span className="text-emerald-400">
                          {fmtAmount(t.boughtAmount)} {t.boughtToken}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{relTime(t.timestamp)}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <ChainBadge chain={t.chainId} />
                      <LayerBadge layer={t.layer} compact />
                      {t.onChain != null && (
                        <Badge
                          variant="outline"
                          className={
                            t.onChain
                              ? "border-emerald-500/40 bg-emerald-500/10 px-1.5 font-mono text-[9px] uppercase text-emerald-400"
                              : "border-border/60 px-1.5 font-mono text-[9px] uppercase text-muted-foreground"
                          }
                        >
                          {t.onChain ? "on-chain" : "sim"}
                        </Badge>
                      )}
                      {t.onChain && explorerBase ? (
                        <a
                          href={`${explorerBase}/tx/${t.txHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="View transaction on the block explorer"
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 px-1.5 py-0.5 font-mono text-[11px] text-emerald-400 transition-colors hover:bg-emerald-500/10"
                        >
                          {truncateMid(t.txHash, 12, 8)}
                          <ExternalLink aria-hidden className="size-3" />
                        </a>
                      ) : (
                        <CopyText
                          value={t.txHash}
                          display={truncateMid(t.txHash, 12, 8)}
                          className="text-muted-foreground"
                        />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>

          <TabsContent value="layer" className="mt-3 space-y-4">
            {layerLoading ? (
              <div className="space-y-2" aria-busy="true">
                <Skeleton className="h-8 rounded-lg" />
                <Skeleton className="h-8 rounded-lg" />
                <Skeleton className="h-24 rounded-lg" />
              </div>
            ) : !layerInfo || layerError ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Layer info unavailable right now — it will appear once the API is reachable.
              </p>
            ) : (
              <>
                <div>
                  <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <Globe aria-hidden className="size-3.5" />
                    Supported chains
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {layerInfo.supportedChains.map((c) => (
                      <Badge key={c.name} variant="outline" className="gap-1.5 border-border/60">
                        {c.name}
                        <span className="font-mono text-[10px] text-muted-foreground">{c.chainIdNumeric}</span>
                      </Badge>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Supported tokens
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {layerInfo.supportedTokens.map((t) => (
                      <Badge key={t} variant="outline" className="border-border/60 font-mono text-xs">
                        {t}
                      </Badge>
                    ))}
                  </div>
                </div>

                {layerInfo.xTestnet && <TestnetDeployment info={layerInfo.xTestnet} />}
                {layerInfo.xTestnet?.canonicalSet && <CanonicalSet info={layerInfo.xTestnet.canonicalSet} />}

                <div className="grid gap-2 sm:grid-cols-2">
                  {layerInfo.layers.map((l) => (
                    <div key={l.name} className="rounded-lg border border-border/40 p-3 text-xs">
                      <div className="flex items-center gap-1.5 font-medium">
                        {l["x-deployment-layer"] === "sovereign" ? (
                          <EyeOff aria-hidden className="size-3.5 text-violet-300" />
                        ) : (
                          <Zap aria-hidden className="size-3.5 text-amber-300" />
                        )}
                        {l.name}
                      </div>
                      <dl className="mt-2 space-y-1 text-muted-foreground">
                        <div className="flex justify-between gap-3">
                          <dt>Monetization</dt>
                          <dd className="text-right">{l["x-monetization-model"]}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt>Rate limit</dt>
                          <dd className="truncate text-right font-mono">{l.rateLimitPolicy}</dd>
                        </div>
                      </dl>
                    </div>
                  ))}
                </div>

                <Collapsible>
                  <CollapsibleTrigger className="group flex w-full items-center justify-between rounded-lg border border-border/40 p-3 text-xs font-medium transition-colors hover:bg-accent/20">
                    Signed builder message
                    <ChevronDown
                      aria-hidden
                      className="size-3.5 transition-transform group-data-[state=open]:rotate-180"
                    />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <dl className="mt-2 space-y-2 rounded-lg border border-border/40 p-3 text-xs">
                      <Field label="message" value={layerInfo.signedBuilderMessage.message} />
                      <Field label="signature" value={layerInfo.signedBuilderMessage.signature} />
                      {Object.entries(layerInfo.signedBuilderMessage.verificationHint).map(([k, v]) => (
                        <Field key={k} label={k} value={String(v)} />
                      ))}
                    </dl>
                  </CollapsibleContent>
                </Collapsible>
              </>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-all font-mono text-[11px]">{value}</dd>
    </div>
  );
}

/** Live x-testnet deployment facts — mirrors info.x-testnet in the MVP spec. */
function TestnetDeployment({ info }: { info: NonNullable<LayerInfo["xTestnet"]> }) {
  const { settlementNetwork, contracts } = info;
  return (
    <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
      <h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-amber-300">
        <TriangleAlert aria-hidden className="size-3.5" />
        Testnet deployment
        <Badge variant="outline" className="ml-auto gap-1 border-amber-500/30 font-mono text-[10px] text-amber-200">
          {settlementNetwork.key}
          <span aria-hidden>·</span>chainId {settlementNetwork.chainIdNumeric}
        </Badge>
      </h3>

      <p className="mt-2 text-xs leading-relaxed text-amber-200/90">{info.custodyWarning}</p>

      <dl className="mt-2 space-y-1 text-xs text-muted-foreground">
        <div className="flex justify-between gap-3">
          <dt>Explorer</dt>
          <dd className="text-right">
            {settlementNetwork.explorer ? (
              <a
                href={settlementNetwork.explorer}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all font-mono text-[11px] text-emerald-400 underline-offset-2 hover:underline"
              >
                {settlementNetwork.explorer}
              </a>
            ) : (
              <span className="font-mono text-[11px]">null — verify txHash via RPC</span>
            )}
          </dd>
        </div>
      </dl>

      <div className="mt-2 space-y-1">
        {Object.entries(contracts).map(([name, c]) => (
          <div key={name} className="flex items-center justify-between gap-2 text-xs">
            <span className="shrink-0 text-muted-foreground">
              {name}
              {c.decimals !== undefined && <span className="ml-1 font-mono text-[10px]">{c.decimals}dp</span>}
            </span>
            <CopyText value={c.address} className="min-w-0 justify-end" />
          </div>
        ))}
      </div>

      {info.operationalWallets && (
        <div className="mt-3 rounded-md border border-amber-500/20 p-2">
          <p className="text-[10px] font-medium uppercase tracking-wide text-amber-200/80">
            Operational wallets — five-role topology
          </p>
          <div className="mt-1.5 space-y-1">
            {(
              [
                ["Deployer · factory owner (adminCall)", info.operationalWallets.deployer],
                ["Relayer · maker + inventory", info.operationalWallets.relayer],
                ["Treasury · fee recipient", info.operationalWallets.feeRecipient ?? info.operationalWallets.treasury],
                ["Sponsor · paymaster funder", info.operationalWallets.sponsor],
                info.operationalWallets.paymasterSigner
                  ? (["PaymasterSigner · sponsorship tickets", info.operationalWallets.paymasterSigner] as const)
                  : null,
              ].filter(Boolean) as readonly (readonly [string, string])[]
            ).map(([label, address]) => (
              <div key={label} className="flex items-center justify-between gap-2 text-xs">
                <span className="shrink-0 text-muted-foreground">{label}</span>
                <CopyText value={address} className="min-w-0 justify-end" />
              </div>
            ))}
          </div>
          {info.operationalWallets.note && (
            <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">{info.operationalWallets.note}</p>
          )}
        </div>
      )}

      {info.deterministicDeployment && (
        <div className="mt-3 rounded-md border border-amber-500/20 p-2">
          <p className="text-[10px] font-medium uppercase tracking-wide text-amber-200/80">
            Deterministic deployment — same addresses on every chain
          </p>
          <div className="mt-1.5 space-y-1">
            {(
              [
                ["Universal proxy · keyless", info.deterministicDeployment.universalProxy],
                ["SkiaFactory · CREATE2 hub", info.deterministicDeployment.skiaFactory],
              ] as const
            ).map(([label, address]) => (
              <div key={label} className="flex items-center justify-between gap-2 text-xs">
                <span className="shrink-0 text-muted-foreground">{label}</span>
                <CopyText value={address} className="min-w-0 justify-end" />
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="shrink-0 text-muted-foreground">Factory salt</span>
              <span className="truncate font-mono text-[10px] text-muted-foreground">
                keccak(&quot;{info.deterministicDeployment.factorySaltPreimage}&quot;)
              </span>
            </div>
          </div>
          {info.deterministicDeployment.note && (
            <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">{info.deterministicDeployment.note}</p>
          )}
        </div>
      )}

      <Collapsible>
        <CollapsibleTrigger className="group mt-2 flex w-full items-center justify-between rounded-md border border-amber-500/20 px-2 py-1.5 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/10">
          What is real vs simulated
          <ChevronDown
            aria-hidden
            className="size-3.5 transition-transform group-data-[state=open]:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="mt-2 space-y-2 text-xs">
            <div>
              <p className="mb-1 font-medium text-emerald-400">Real on-chain</p>
              <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                {info.real.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="mb-1 font-medium text-amber-300">Simulated (testnet scope)</p>
              <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                {info.simulated.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
            <p className="rounded-md border border-border/40 p-2 text-muted-foreground">
              <span className="text-foreground">Promotion: </span>
              <span className="break-all font-mono text-[10px]">{info.promotion}</span>
            </p>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/**
 * Canonical 7-chain deployment matrix (v0.2.0 "Pentad") — derived live from
 * deployments/*.json so the UI cannot drift from what is actually deployed.
 */
function CanonicalSet({ info }: { info: NonNullable<LayerInfo["xTestnet"]>["canonicalSet"] }) {
  if (!info) return null;
  const { canonicalAddresses, chains } = info;
  return (
    <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3">
      <h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-emerald-300">
        <Globe aria-hidden className="size-3.5" />
        Canonical set — 7 chains, one address set
        <Badge variant="outline" className="ml-auto border-emerald-500/30 font-mono text-[10px] text-emerald-200">
          v0.2.0
        </Badge>
      </h3>

      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{info.note}</p>

      <div className="mt-2 space-y-1">
        {(
          [
            ["SkiaFactory · CREATE2 hub", canonicalAddresses.factory],
            ["SwapERC20 · settlement", canonicalAddresses.swapErc20],
            canonicalAddresses.paymaster
              ? (["SkiaPaymaster · sponsorship", canonicalAddresses.paymaster] as const)
              : null,
          ].filter(Boolean) as readonly (readonly [string, string])[]
        ).map(([label, address]) => (
          <div key={label} className="flex items-center justify-between gap-2 text-xs">
            <span className="shrink-0 text-muted-foreground">{label}</span>
            <CopyText value={address} className="min-w-0 justify-end" />
          </div>
        ))}
      </div>

      <div className="mt-3 max-h-72 space-y-1.5 overflow-y-auto pr-1">
        {chains.map((c) => (
          <div
            key={c.key}
            className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md border border-emerald-500/20 px-2 py-1.5 text-xs"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] text-foreground">{c.key}</span>
              <Badge variant="outline" className="border-border/60 px-1.5 font-mono text-[9px] text-muted-foreground">
                {c.chainId || "?"}
              </Badge>
              <Badge variant="outline" className="border-border/60 px-1.5 font-mono text-[9px] text-muted-foreground">
                {c.nativeSymbol}
              </Badge>
              {!c.registryTxHashesCaptured && (
                <Badge
                  variant="outline"
                  className="border-amber-500/30 px-1.5 font-mono text-[9px] text-amber-300"
                  title="Some creation tx hashes not captured in the registry (L2 hasCode race) — contracts verified live by code presence"
                >
                  tx-hash gap
                </Badge>
              )}
            </span>
            <span className="flex items-center gap-2">
              {c.deployedAt && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {new Date(c.deployedAt).toISOString().slice(0, 16).replace("T", " ")}Z
                </span>
              )}
              {c.explorer ? (
                <a
                  href={c.explorer}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open the ${c.key} block explorer`}
                  className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400 underline-offset-2 hover:underline"
                >
                  explorer
                  <ExternalLink aria-hidden className="size-3" />
                </a>
              ) : (
                <span className="font-mono text-[10px] text-muted-foreground">no explorer</span>
              )}
            </span>
          </div>
        ))}
      </div>

      <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
        Derived live from <span className="font-mono">deployments/*.json</span> — the registries are the
        address source of truth; release notes: <span className="font-mono">docs/release-notes-v0.2.0.md</span>.
      </p>
    </div>
  );
}
