"use client";

/**
 * SmartWalletCard — Step 3 (ERC-4337) control panel for smart wallets.
 *
 * Shows the account-stack facts (canonical EntryPoint, SkiaAccountFactory,
 * SkiaPaymaster), the lazy-deployment state with a manual deploy affordance,
 * AI-agent session keys (issue / revoke, policy visible), and the sponsorship
 * ledger (today's sponsored gas vs the daily cap, paymaster float).
 * Rendered only when wallet.walletType === "smart".
 */

import { useCallback, useEffect, useState } from "react";
import { Bot, Copy, KeyRound, Loader2, Rocket, Trash2, Wallet2, Zap } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { truncateAddr } from "./lib";
import { api, toErrorMessage, useWalletStore } from "./use-wallet";
import { cn } from "@/lib/utils";

interface SmartStatus {
  smartAccount: {
    kind: "erc-4337";
    deployed: boolean;
    entryPoint: string;
    accountFactory: string;
    paymaster: string;
    accountSalt: string;
    sessionKeys: { id: string; address: string; expiry: string; dailyLimit: string; revoked: boolean }[];
  };
  sponsorship: {
    paymasterDepositEth: string;
    walletSponsoredOnChainEth: string;
    walletSponsoredTodayEth: string;
    dailyCapEth: string;
    recentOps: {
      id: string;
      purpose: string;
      status: string;
      ethSponsored: string;
      txHash: string;
      createdAt: string;
    }[];
  };
}

export function SmartWalletCard() {
  const wallet = useWalletStore((s) => s.wallet);
  const refresh = useWalletStore((s) => s.refresh);
  const [status, setStatus] = useState<SmartStatus | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ address: string; privateKey: string; expiry: string } | null>(null);
  const [revealed, setRevealed] = useState(false);

  const isSmart = wallet?.walletType === "smart";

  const loadStatus = useCallback(async () => {
    if (!wallet) return;
    try {
      const raw = await api<SmartStatus>(`/api/wallets/smart/${wallet.address}`);
      setStatus(raw);
    } catch (error) {
      console.error("smart status failed:", error);
    }
  }, [wallet]);

  useEffect(() => {
    if (isSmart) void loadStatus();
  }, [isSmart, loadStatus]);

  if (!isSmart || !wallet) return null;

  async function deploy() {
    setDeploying(true);
    try {
      const res = await api<{ txHash: string; blockNumber: number; note?: string }>(
        `/api/wallets/smart/${wallet!.address}/deploy`,
        { method: "POST" }
      );
      toast.success(res.note ? "Account already deployed" : "SkiaAccount deployed on-chain", {
        description: res.note ? undefined : `tx ${truncateAddr(res.txHash)} · block ${res.blockNumber}`,
      });
      await Promise.all([loadStatus(), refresh()]);
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setDeploying(false);
    }
  }

  async function issueKey() {
    setIssuing(true);
    setIssued(null);
    setRevealed(false);
    try {
      const res = await api<{ id: string; address: string; privateKey: string; expiry: string }>(
        `/api/wallets/smart/${wallet!.address}/session-keys`,
        { method: "POST", body: JSON.stringify({ expiryHours: 24, dailyLimitEth: "0.001" }) }
      );
      setIssued({ address: res.address, privateKey: res.privateKey, expiry: res.expiry });
      toast.success("Agent session key issued", {
        description: "Trade-only policy enforced on-chain (approve + swap + swapAnySender), 24h native cap 0.001 ETH.",
      });
      await loadStatus();
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setIssuing(false);
    }
  }

  async function revokeKey(id: string) {
    setRevokingId(id);
    try {
      await api(`/api/wallets/smart/${wallet!.address}/session-keys/${id}`, { method: "DELETE" });
      toast.success("Session key revoked on-chain");
      await loadStatus();
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setRevokingId(null);
    }
  }

  const sa = status?.smartAccount;
  const sp = status?.sponsorship;

  return (
    <Card className="border-violet-500/25 bg-card/70">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-sm">
          <span className="flex items-center gap-2">
            <Bot aria-hidden className="size-4 text-violet-300" />
            Smart Wallet
          </span>
          <Badge variant="outline" className="border-violet-500/40 bg-violet-500/10 text-violet-300">
            ERC-4337
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Deployment state */}
        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="flex items-center gap-2 text-xs font-medium">
                <Wallet2 aria-hidden className="size-3.5 text-muted-foreground" />
                SkiaAccount
                {sa?.deployed ? (
                  <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0 text-[10px] text-emerald-300">
                    DEPLOYED
                  </Badge>
                ) : (
                  <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 px-1.5 py-0 text-[10px] text-amber-300">
                    COUNTERFACTUAL
                  </Badge>
                )}
              </p>
              <p className="font-mono text-[10px] leading-relaxed text-muted-foreground">
                {sa ? (
                  <>
                    EP {truncateAddr(sa.entryPoint)} · PM {truncateAddr(sa.paymaster)}
                  </>
                ) : (
                  "loading stack…"
                )}
              </p>
            </div>
            {sa && !sa.deployed && (
              <Button
                size="sm"
                disabled={deploying}
                onClick={() => void deploy()}
                className="gap-1.5 border border-violet-500/40 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25"
              >
                {deploying ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <Rocket aria-hidden className="size-3.5" />}
                Deploy
              </Button>
            )}
          </div>
        </div>

        {/* Gasless note */}
        <div className="flex items-start gap-2.5 rounded-lg border border-violet-500/25 bg-violet-500/5 p-3">
          <Zap aria-hidden className="mt-0.5 size-4 shrink-0 text-violet-300" />
          <p className="text-xs leading-relaxed text-violet-200/90">
            <span className="font-semibold">Gasless settlement.</span> Every operation — deploy,
            approve + swap, session policy — is ONE UserOperation through the canonical EntryPoint
            v0.7, paid by SkiaPaymaster. The owner key remains a full EOA escape hatch.
          </p>
        </div>

        {/* Sponsorship ledger */}
        {sp && (
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="sponsored today" value={`${trimEth(sp.walletSponsoredTodayEth)} ETH`} />
            <Stat label="daily cap" value={`${trimEth(sp.dailyCapEth)} ETH`} />
            <Stat label="paymaster float" value={`${trimEth(sp.paymasterDepositEth)} ETH`} />
          </div>
        )}

        <Separator className="opacity-50" />

        {/* Session keys */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-xs font-semibold">
              <KeyRound aria-hidden className="size-3.5 text-violet-300" />
              Agent session keys
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={issuing}
              onClick={() => void issueKey()}
              className="h-7 gap-1.5 px-2 text-xs"
            >
              {issuing ? <Loader2 aria-hidden className="size-3 animate-spin" /> : <KeyRound aria-hidden className="size-3" />}
              Issue agent key
            </Button>
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Trade-only policy (approve + swap + swapAnySender on the deployed set), 24h expiry, 0.001
            ETH daily native cap — enforced in SkiaAccount.validateUserOp at the EntryPoint. Agents
            can never move tokens or ETH directly.
          </p>

          {issued && (
            <div className="rounded-lg border border-violet-500/30 bg-violet-500/5 p-3">
              <p className="text-[11px] font-medium text-violet-200">
                Key issued — <span className="font-mono">{truncateAddr(issued.address)}</span> · expires{" "}
                {new Date(issued.expiry).toLocaleTimeString()}
              </p>
              {revealed ? (
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(issued.privateKey).then(() => toast.success("Private key copied"))}
                  className="mt-1.5 flex w-full items-center gap-1.5 break-all rounded-md border border-border/50 bg-background/60 p-2 text-left font-mono text-[10px] text-muted-foreground hover:bg-accent/40"
                >
                  <Copy aria-hidden className="size-3 shrink-0" />
                  {issued.privateKey}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="mt-1.5 text-[11px] font-semibold text-violet-300 underline-offset-2 hover:underline"
                >
                  Reveal agent private key (testnet custodial)
                </button>
              )}
            </div>
          )}

          {sa && sa.sessionKeys.length > 0 && (
            <ScrollArea className="max-h-40 rounded-lg border border-border/40">
              <ul className="divide-y divide-border/40">
                {sa.sessionKeys.map((k) => {
                  const expired = Date.parse(k.expiry) < Date.now();
                  return (
                    <li key={k.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px]">{truncateAddr(k.address)}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {expired ? (
                            <span className="text-amber-300">expired</span>
                          ) : (
                            <>
                              expires {new Date(k.expiry).toLocaleString()} · cap {k.dailyLimit} ETH
                            </>
                          )}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={revokingId === k.id}
                        onClick={() => void revokeKey(k.id)}
                        className="h-7 gap-1 px-2 text-[11px] text-red-300 hover:bg-red-500/10 hover:text-red-200"
                        aria-label={`Revoke session key ${truncateAddr(k.address)}`}
                      >
                        {revokingId === k.id ? (
                          <Loader2 aria-hidden className="size-3 animate-spin" />
                        ) : (
                          <Trash2 aria-hidden className="size-3" />
                        )}
                        Revoke
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </ScrollArea>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border/50 bg-muted/20 px-2 py-2">
      <p className={cn("font-mono text-xs font-semibold")}>{value}</p>
      <p className="mt-0.5 text-[10px] text-muted-foreground">{label}</p>
    </div>
  );
}

function trimEth(v: string): string {
  const n = parseFloat(v);
  if (!isFinite(n)) return "0";
  if (n === 0) return "0";
  if (n < 0.0001) return n.toExponential(1);
  return n.toFixed(4);
}
