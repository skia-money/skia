/**
 * sponsor-budget.ts — desk CLI for the sponsorship budget (hardening Task 23).
 *
 *   bun run ops:sponsor-budget                              # status only
 *   bun run ops:sponsor-budget -- --network arbitrum-sepolia
 *   bun run ops:sponsor-budget -- --auto-refill             # bounded refill attempt
 *   bun run ops:sponsor-budget -- --json                    # machine-readable
 *
 * Exit codes: 0 = no critical alerts; 1 = critical alert outstanding after any
 * action (cron/monitor can page on this); 2 = status unavailable (registry/RPC).
 */
const raw = process.argv.slice(2);
const argValue = (flag: string): string | undefined => {
  const i = raw.indexOf(flag);
  return i >= 0 ? raw[i + 1] : undefined;
};

const networkArg = argValue("--network");
if (networkArg) process.env.SKIA_EVM_NETWORK = networkArg;

const { sponsorBudgetStatus, autoRefill } = await import("@/lib/server/sponsor-budget");

async function main() {
  let status;
  try {
    status = await sponsorBudgetStatus();
  } catch (err) {
    console.error(`STATUS UNAVAILABLE: ${(err as Error).message}`);
    process.exit(2);
  }

  if (raw.includes("--json")) {
    const refill = raw.includes("--auto-refill") ? await autoRefill() : null;
    console.log(JSON.stringify({ status, refill }, null, 2));
    process.exit(status.alerts.some((a) => a.severity === "critical") ? 1 : 0);
  }

  console.log(`=== SPONSOR BUDGET — ${status.network} @ ${status.checkedAt} ===`);
  console.log(`paymaster float : ${status.paymaster.depositEth} ETH (floor ${status.paymaster.minFloatEth}, target ${status.paymaster.refillTargetEth}) — ${status.paymaster.floatState.toUpperCase()}`);
  console.log(`sponsor lane    : ${status.sponsorLane.address} — ${status.sponsorLane.balanceEth} ETH${status.sponsorLane.hasKey ? "" : " (NO KEY in this process — monitor-only)"}`);
  console.log(`refill budget   : ${status.sponsorLane.refilledTodayEth} / ${status.sponsorLane.refillCapTodayEth} ETH today (headroom ${status.sponsorLane.refillHeadroomEth})`);
  console.log(`wallet draw     : ${status.perWallet.sponsoredTodayEth} ETH across ${status.perWallet.walletsSponsoredToday} wallet(s) — cap ${status.perWallet.capEthPerWalletPerDay}/wallet/day${status.perWallet.topSpender ? ` — top ${status.perWallet.topSpender.walletId.slice(0, 10)}… ${status.perWallet.topSpender.eth} ETH` : ""}`);

  if (status.alerts.length === 0) {
    console.log("alerts          : none");
  } else {
    console.log("alerts          :");
    for (const a of status.alerts) console.log(`  [${a.severity.toUpperCase()}] ${a.code} — ${a.message}`);
  }

  if (raw.includes("--auto-refill")) {
    console.log("\n--- auto-refill attempt ---");
    const r = await autoRefill();
    console.log(`${r.state.toUpperCase()}: ${r.message}${r.txHash ? `\n  tx ${r.txHash}` : ""}`);
    const after = await sponsorBudgetStatus();
    const critical = after.alerts.filter((a) => a.severity === "critical");
    if (critical.length > 0) {
      console.log(`\nCRITICAL ALERTS OUTSTANDING (${critical.length}) — page the operator.`);
      process.exit(1);
    }
  } else if (status.alerts.some((a) => a.severity === "critical")) {
    console.log("\nCRITICAL ALERTS OUTSTANDING — re-run with --auto-refill (or fund the lane).");
    process.exit(1);
  }
  console.log("\nOK");
  process.exit(0);
}

main();
