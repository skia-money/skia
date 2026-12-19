/**
 * sponsor-budget.ts — desk-side sponsorship budget automation (hardening Task 23).
 *
 * THE ECONOMICS: every gasless settlement draws on SkiaPaymaster's EntryPoint
 * deposit (the float). The per-WALLET quota (0.005 ETH/day/wallet,
 * sponsorDailyCapWei) bounds the DRAW side; this module automates the SUPPLY
 * side: monitor the float, raise alerts, and refill it from the SPONSOR lane
 * within a hard daily budget — so a busy trading day can never silently drain
 * the paymaster and take gasless settlement (the revenue path) down.
 *
 * DESIGN RULES (matching the desk's sovereignty posture):
 *   - On-chain truth stays on-chain: live reads of the paymaster's EP deposit;
 *     the SponsorBudgetEvent table is an audit/rate-limit ledger, never a source.
 *   - Fail-closed: without SKIA_SPONSOR_KEY the refill reports `needs-manual`
 *     with the exact runbook line — it never guesses, never moves funds from
 *     a fallback identity on a live network (the local-anvil relayer fallback
 *     in clients.ts is a DEV-only convenience and is refused here when the
 *     active network is not local-anvil).
 *   - Bounded: refills are capped per UTC day (SPONSOR_REFILL_MAX_PER_DAY_ETH)
 *     and leave gas dust in the SPONSOR lane. A runaway loop cannot drain it.
 *   - The alert ledger dedupes per hour per code — cron can call this every
 *     minute without flooding the audit trail.
 *
 * Env:
 *   SKIA_PAYMASTER_MIN_FLOAT_ETH      default 0.005 (one wallet-day of headroom)
 *   SKIA_PAYMASTER_REFILL_TARGET_ETH  default 0.05  (fund-paymaster's default)
 *   SKIA_SPONSOR_REFILL_MAX_PER_DAY_ETH default 0.05 (automation burn bound)
 *   SKIA_OPS_TOKEN                    gates POST /api/ops/sponsor-budget
 */
import { formatEther, parseEther, type Address } from "viem";
import { db } from "@/lib/db";
import { newId } from "@/lib/server/ids";
import { erc4337Info, getNetwork } from "@/lib/server/chain/network";
import { SKIA_PAYMASTER_ABI, sponsorDailyCapWei } from "@/lib/server/chain/smart-account";
import { publicClient, sponsorAddress, sponsorWalletClient } from "@/lib/server/chain/clients";
import { ChainError } from "@/lib/server/chain/errors";
import { toBaseUnits, truncateToDecimals } from "@/lib/server/quote-math";

/* ------------------------------------------------------------------ */
/* Policy                                                              */
/* ------------------------------------------------------------------ */

function envEth(name: string, fallback: string): bigint {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return parseEther(fallback);
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? parseEther(String(n)) : parseEther(fallback);
}

/** Paymaster float floor: below this, alerts fire and refill is attempted. */
export function paymasterMinFloatWei(): bigint {
  return envEth("SKIA_PAYMASTER_MIN_FLOAT_ETH", "0.005");
}

/** Refill target: refill tops the float up TO this level (not beyond). */
export function paymasterRefillTargetWei(): bigint {
  return envEth("SKIA_PAYMASTER_REFILL_TARGET_ETH", "0.05");
}

/** Hard daily bound on automation-driven refills (per UTC day). */
export function sponsorRefillMaxPerDayWei(): bigint {
  return envEth("SKIA_SPONSOR_REFILL_MAX_PER_DAY_ETH", "0.05");
}

/** Gas dust always left in the SPONSOR lane so it can still transact. */
const SPONSOR_GAS_DUST_WEI = parseEther("0.0002");

function startOfUtcDay(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/* ------------------------------------------------------------------ */
/* Alert ledger                                                        */
/* ------------------------------------------------------------------ */

export interface SponsorBudgetAlert {
  severity: "info" | "warning" | "critical";
  code: string;
  message: string;
}

async function recordEvent(input: {
  kind: "refill" | "alert";
  code?: string;
  depositWei: string;
  sponsorBalanceWei: string;
  amountWei?: string;
  txHash?: string;
  note?: string;
}): Promise<void> {
  try {
    await db.sponsorBudgetEvent.create({
      data: {
        id: newId("sb"),
        network: getNetwork().key,
        kind: input.kind,
        code: input.code ?? null,
        depositWei: input.depositWei,
        sponsorBalanceWei: input.sponsorBalanceWei,
        amountWei: input.amountWei ?? "0",
        txHash: input.txHash ?? "",
        note: input.note ?? "",
      },
    });
  } catch (err) {
    // The ledger must never take the paymaster path down with it.
    console.error("[sponsor-budget] ledger write failed:", (err as Error).message);
  }
}

/** Record an alert at most once per hour per code (cron-friendly dedupe). */
async function recordAlertDeduped(alert: SponsorBudgetAlert, depositWei: string, sponsorWei: string): Promise<void> {
  try {
    const since = new Date(Date.now() - 3600_000);
    const recent = await db.sponsorBudgetEvent.findFirst({
      where: { kind: "alert", code: alert.code, createdAt: { gte: since } },
      select: { id: true },
    });
    if (recent) return;
  } catch (err) {
    console.error("[sponsor-budget] dedupe check failed:", (err as Error).message);
  }
  await recordEvent({
    kind: "alert",
    code: alert.code,
    depositWei,
    sponsorBalanceWei: sponsorWei,
    note: `${alert.severity}: ${alert.message}`,
  });
}

/* ------------------------------------------------------------------ */
/* Status                                                              */
/* ------------------------------------------------------------------ */

export interface SponsorBudgetStatus {
  network: string;
  checkedAt: string;
  paymaster: {
    address: string;
    depositEth: string;
    minFloatEth: string;
    refillTargetEth: string;
    floatState: "ok" | "low" | "critical";
  };
  sponsorLane: {
    address: string;
    hasKey: boolean;
    balanceEth: string;
    refilledTodayEth: string;
    refillCapTodayEth: string;
    refillHeadroomEth: string;
  };
  perWallet: {
    capEthPerWalletPerDay: string;
    sponsoredTodayEth: string;
    walletsSponsoredToday: number;
    topSpender: { walletId: string; eth: string } | null;
  };
  alerts: SponsorBudgetAlert[];
}

/** Today's refill spend from the ledger (the rate-limit side). */
async function refilledTodayWei(): Promise<bigint> {
  const rows = await db.sponsorBudgetEvent.findMany({
    where: { kind: "refill", network: getNetwork().key, createdAt: { gte: startOfUtcDay() } },
    select: { amountWei: true },
  });
  return rows.reduce((acc, r) => acc + BigInt(r.amountWei || "0"), 0n);
}

/** Aggregate SponsoredOp rows for today (the draw side). */
async function drawToday(): Promise<{ totalWei: bigint; wallets: number; top: { walletId: string; wei: bigint } | null }> {
  const rows = await db.sponsoredOp.findMany({
    where: { createdAt: { gte: startOfUtcDay() }, status: { in: ["executed", "reverted", "pending"] } },
    select: { walletId: true, ethSponsored: true },
  });
  const per = new Map<string, bigint>();
  let total = 0n;
  for (const r of rows) {
    // ethSponsored is a decimal-ETH string — convert EXACTLY via string math
    // (a parseFloat round-trip would inject float dust into the audit numbers).
    // SP-05: stored records round down EXPLICITLY via truncateToDecimals —
    // same recorded semantics; malformed shapes now REFUSE instead of
    // silently mangling the audit numbers.
    const wei = BigInt(toBaseUnits(truncateToDecimals(r.ethSponsored || "0", 18), 18));
    total += wei;
    per.set(r.walletId, (per.get(r.walletId) ?? 0n) + wei);
  }
  let top: { walletId: string; wei: bigint } | null = null;
  for (const [walletId, wei] of per) if (!top || wei > top.wei) top = { walletId, wei };
  return { totalWei: total, wallets: per.size, top };
}

/** Live paymaster EP deposit (the on-chain truth). */
export async function paymasterDepositWei(): Promise<bigint> {
  try {
    const paymaster = erc4337Info().paymaster.address as Address;
    return (await publicClient().readContract({
      address: paymaster,
      abi: SKIA_PAYMASTER_ABI,
      functionName: "getDeposit",
    })) as bigint;
  } catch (err) {
    throw new ChainError(503, "CHAIN_UNAVAILABLE", `Paymaster deposit read failed: ${(err as Error).message}`, true);
  }
}

/**
 * Sponsor lane ADDRESS for telemetry. Returns null when no sponsor/relayer key
 * is present in this process on a public network (relayerAccount() refuses the
 * dev fallback there) — the monitor keeps working, monitor-only.
 */
function safeSponsorAddress(): string | null {
  try {
    return sponsorAddress();
  } catch {
    return null;
  }
}

export async function sponsorBudgetStatus(): Promise<SponsorBudgetStatus> {
  const net = getNetwork();
  const paymaster = erc4337Info().paymaster.address;
  const hasKey = !!(process.env.SKIA_SPONSOR_KEY || process.env.SKIA_SPONSOR_PRIVATE_KEY);
  const sponsorAddr = safeSponsorAddress();
  const [depositWei, sponsorWei] = await Promise.all([
    paymasterDepositWei(),
    sponsorAddr
      ? publicClient().getBalance({ address: sponsorAddr as Address }).catch(() => 0n)
      : Promise.resolve(0n),
  ]);

  const minFloat = paymasterMinFloatWei();
  const target = paymasterRefillTargetWei();
  const refillCap = sponsorRefillMaxPerDayWei();
  const [refilled, draw] = await Promise.all([refilledTodayWei(), drawToday()]);

  const headroom = refillCap > refilled ? refillCap - refilled : 0n;
  const floatState = depositWei >= minFloat ? "ok" : depositWei >= minFloat / 2n ? "low" : "critical";

  const alerts: SponsorBudgetAlert[] = [];
  if (floatState === "low") {
    alerts.push({
      severity: "warning",
      code: "PAYMASTER_FLOAT_LOW",
      message: `Paymaster float ${formatEther(depositWei)} ETH below the ${formatEther(minFloat)} ETH floor — refill recommended.`,
    });
  }
  if (floatState === "critical") {
    alerts.push({
      severity: "critical",
      code: "PAYMASTER_FLOAT_CRITICAL",
      message: `Paymaster float ${formatEther(depositWei)} ETH critically low — gasless settlement at risk.`,
    });
  }
  if (hasKey && sponsorWei <= SPONSOR_GAS_DUST_WEI) {
    alerts.push({
      severity: "critical",
      code: "SPONSOR_LANE_DRY",
      message: `SPONSOR lane ${sponsorAddr} holds ${formatEther(sponsorWei)} ETH — cannot refill the float. Fund the lane.`,
    });
  } else if (hasKey && floatState !== "ok" && sponsorWei - SPONSOR_GAS_DUST_WEI < target - depositWei) {
    alerts.push({
      severity: "warning",
      code: "SPONSOR_LANE_THIN",
      message: `SPONSOR lane cannot refill to target: holds ${formatEther(sponsorWei)} ETH, need ${formatEther(target - depositWei)}.`,
    });
  }
  if (floatState !== "ok" && headroom === 0n) {
    alerts.push({
      severity: "warning",
      code: "REFILL_CAP_REACHED",
      message: `Daily automation refill cap (${formatEther(refillCap)} ETH) exhausted — manual fund-paymaster run required.`,
    });
  }
  if (!hasKey) {
    alerts.push({
      severity: floatState === "ok" ? "info" : "warning",
      code: "SPONSOR_KEY_MISSING",
      message: "SKIA_SPONSOR_KEY not set in this process — automation is monitor-only here.",
    });
  }
  const capWei = sponsorDailyCapWei();
  if (draw.top && draw.top.wei >= capWei) {
    alerts.push({
      severity: "info",
      code: "WALLET_QUOTA_EXHAUSTED",
      message: `Wallet ${draw.top.walletId} hit its ${formatEther(capWei)} ETH/day sponsorship quota — enforcement active.`,
    });
  }

  return {
    network: net.key,
    checkedAt: new Date().toISOString(),
    paymaster: {
      address: paymaster,
      depositEth: formatEther(depositWei),
      minFloatEth: formatEther(minFloat),
      refillTargetEth: formatEther(target),
      floatState,
    },
    sponsorLane: {
      address: sponsorAddr ?? "",
      hasKey,
      balanceEth: formatEther(sponsorWei),
      refilledTodayEth: formatEther(refilled),
      refillCapTodayEth: formatEther(refillCap),
      refillHeadroomEth: formatEther(headroom),
    },
    perWallet: {
      capEthPerWalletPerDay: formatEther(capWei),
      sponsoredTodayEth: formatEther(draw.totalWei),
      walletsSponsoredToday: draw.wallets,
      topSpender: draw.top ? { walletId: draw.top.walletId, eth: formatEther(draw.top.wei) } : null,
    },
    alerts,
  };
}

/* ------------------------------------------------------------------ */
/* Auto-refill                                                         */
/* ------------------------------------------------------------------ */

export interface RefillResult {
  state: "no-action" | "refilled" | "capped" | "needs-manual" | "error";
  topUpEth?: string;
  txHash?: string;
  depositEth?: string;
  message: string;
}

/** Refill the paymaster float from the SPONSOR lane, bounded and audited. */
export async function autoRefill(): Promise<RefillResult> {
  const status = await sponsorBudgetStatus();
  const depositWei = parseEther(status.paymaster.depositEth);
  const sponsorWei = parseEther(status.sponsorLane.balanceEth);

  // Persist any alerts raised by the status pass (deduped) so the ledger
  // reflects what the monitor saw even when no refill was possible.
  for (const a of status.alerts) {
    if (a.severity !== "info") await recordAlertDeduped(a, depositWei.toString(), sponsorWei.toString());
  }

  if (status.paymaster.floatState === "ok") {
    return { state: "no-action", depositEth: status.paymaster.depositEth, message: "Float above floor — nothing to do." };
  }

  if (!status.sponsorLane.hasKey) {
    if (getNetwork().key !== "local-anvil") {
      return {
        state: "needs-manual",
        depositEth: status.paymaster.depositEth,
        message:
          "SKIA_SPONSOR_KEY not set — automation is monitor-only. Manual: bun run contracts:fund-paymaster " +
          `(with SKIA_SPONSOR_KEY exported) — float ${status.paymaster.depositEth} ETH, floor ${status.paymaster.minFloatEth} ETH.`,
      };
    }
    // local-anvil dev: the relayer-identity fallback is acceptable ONLY there.
  }

  const target = paymasterRefillTargetWei();
  const headroom = parseEther(status.sponsorLane.refillHeadroomEth);
  const needed = target > depositWei ? target - depositWei : 0n;
  const spendable = sponsorWei > SPONSOR_GAS_DUST_WEI ? sponsorWei - SPONSOR_GAS_DUST_WEI : 0n;
  const topUp = needed < headroom ? (needed < spendable ? needed : spendable) : headroom < spendable ? headroom : spendable;

  if (headroom === 0n) {
    return {
      state: "capped",
      depositEth: status.paymaster.depositEth,
      message: `Daily refill cap ${status.sponsorLane.refillCapTodayEth} ETH exhausted (${status.sponsorLane.refilledTodayEth} spent today) — manual run required.`,
    };
  }
  if (topUp <= 0n) {
    return {
      state: "needs-manual",
      depositEth: status.paymaster.depositEth,
      message: `SPONSOR lane too thin to refill (${status.sponsorLane.balanceEth} ETH) — fund the lane and re-run.`,
    };
  }

  const paymasterAddr = erc4337Info().paymaster.address as Address;
  try {
    const sponsor = sponsorWalletClient();
    const hash = await sponsor.writeContract({
      address: paymasterAddr,
      abi: [{ name: "deposit", type: "function", stateMutability: "payable", inputs: [], outputs: [] }] as const,
      functionName: "deposit",
      value: topUp,
    });
    const receipt = await publicClient().waitForTransactionReceipt({ hash, confirmations: 1 });
    if (receipt.status !== "success") throw new Error(`deposit tx ${hash} reverted`);

    await recordEvent({
      kind: "refill",
      depositWei: depositWei.toString(),
      sponsorBalanceWei: sponsorWei.toString(),
      amountWei: topUp.toString(),
      txHash: hash,
      note: `float ${status.paymaster.floatState} → auto-refill to target ${formatEther(target)}`,
    });

    const after = await paymasterDepositWei();
    return {
      state: "refilled",
      topUpEth: formatEther(topUp),
      txHash: hash,
      depositEth: formatEther(after),
      message: `Refilled ${formatEther(topUp)} ETH into the paymaster float; deposit now ${formatEther(after)} ETH.`,
    };
  } catch (err) {
    await recordAlertDeduped(
      {
        severity: "critical",
        code: "REFILL_TX_FAILED",
        message: `Auto-refill tx failed: ${(err as Error).message.slice(0, 200)}`,
      },
      depositWei.toString(),
      sponsorWei.toString()
    );
    return {
      state: "error",
      depositEth: status.paymaster.depositEth,
      message: `Auto-refill failed: ${(err as Error).message.slice(0, 300)}`,
    };
  }
}
