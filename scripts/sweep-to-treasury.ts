/**
 * sweep-to-treasury.ts — move realized revenue from the RELAYER to the TREASURY.
 *
 * The protocol fee reaches TREASURY natively (SwapERC20.feeWallet — every
 * settlement emits a fee Transfer to it). The SPREAD, however, accrues inside
 * the relayer's inventory (it receives senderToken, pays signerToken+fee).
 * This tool sweeps that retained spread on demand so treasury ends up holding
 * BOTH revenue streams:
 *
 *   fee    — automatic, per-trade, on-chain (feeWallet)
 *   spread — operator-swept via this script (payout lane)
 *
 * Usage:
 *   bun run wallets:sweep                                   # dry report
 *   bun run wallets:sweep -- --token DAI --amount 0.0691604333384232
 *   bun run wallets:sweep -- --token USDC --amount 25
 *   bun run wallets:sweep -- --eth --amount 0.001
 *
 * Amounts convert decimal-string -> base units EXACTLY (no float math).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, erc20Abi, formatEther, http } from "viem";
import { arbitrumSepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const keyOf = (...names: (string | undefined)[]): string | null => {
  for (const n of names) if (n && n.trim() !== "") return n.trim();
  return null;
};

const network = process.env.SKIA_EVM_NETWORK ?? "local-anvil";
const relayerKey = keyOf(process.env.SKIA_RELAYER_KEY, process.env.SKIA_RELAYER_PRIVATE_KEY, process.env.RELAYER_PRIVATE_KEY);
const treasuryKey = keyOf(process.env.SKIA_TREASURY_KEY, process.env.SKIA_TREASURY_PRIVATE_KEY);
const treasuryAddr = process.env.SKIA_TREASURY_ADDRESS ?? null;

if (!relayerKey) {
  console.error("SKIA_RELAYER_KEY missing — nothing to sweep from.");
  process.exit(1);
}

const registryFile = path.join(process.cwd(), "deployments", `${network}.json`);
const reg = JSON.parse(readFileSync(registryFile, "utf8")) as {
  chainId: number;
  rpc: string;
  explorer: string | null;
  contracts: Record<string, { address: string; constructorArgs: unknown[] }>;
};

const pc = createPublicClient({ chain: arbitrumSepolia, transport: http(reg.rpc) });
const relayer = privateKeyToAccount(relayerKey as `0x${string}`);
const wallet = createWalletClient({ account: relayer, chain: arbitrumSepolia, transport: http(reg.rpc) });
const treasury = (treasuryKey
  ? privateKeyToAccount(treasuryKey as `0x${string}`).address
  : treasuryAddr) as `0x${string}`;

if (!treasury) {
  console.error("TREASURY target missing (set SKIA_TREASURY_KEY or SKIA_TREASURY_ADDRESS).");
  process.exit(1);
}

/** Exact decimal-string -> base-units (no float loss). */
function toBaseUnits(decimal: string, decimals: number): bigint {
  const [int, frac = ""] = decimal.split(".");
  if (!/^\d*$/.test(int) || !/^\d*$/.test(frac)) throw new Error(`bad amount "${decimal}"`);
  return BigInt(`${int || "0"}${(frac + "0".repeat(decimals)).slice(0, decimals)}`);
}

function tokenRecord(symbol: string): { address: string; decimals: number } {
  const entry = reg.contracts[`Mock${symbol}`];
  if (!entry) throw new Error(`${symbol} is not deployed on ${network}`);
  const [, , decimals] = entry.constructorArgs as [string, string, number];
  return { address: entry.address, decimals };
}

async function main() {
  const ethBal = await pc.getBalance({ address: relayer.address });
  console.log(`relayer ${relayer.address}`);
  console.log(`treasury ${treasury}`);
  console.log(`relayer ETH: ${formatEther(ethBal)}`);
  for (const symbol of ["USDC", "DAI"]) {
    const t = tokenRecord(symbol);
    const bal = (await pc.readContract({
      address: t.address as `0x${string}`,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [relayer.address],
    })) as bigint;
    console.log(`relayer ${symbol}: ${bal} base units (${t.decimals}dp)`);
  }

  const ethAmt = argValue("--eth") ? argValue("--amount") : undefined;
  const token = argValue("--token");
  const amount = argValue("--amount");
  if (!ethAmt && !token) {
    console.log("\nDry report only — pass --token <SYMBOL> --amount <decimal> (or --eth) to sweep.");
    return;
  }
  if (ethAmt) {
    const raw = toBaseUnits(amount ?? "0", 18);
    const hash = await wallet.sendTransaction({ to: treasury, value: raw });
    const rcpt = await pc.waitForTransactionReceipt({ hash });
    if (rcpt.status !== "success") throw new Error("ETH sweep reverted");
    console.log(`\nSWEPT ${formatEther(raw)} ETH -> treasury`);
    console.log(`tx ${hash}${reg.explorer ? `  ${reg.explorer}/tx/${hash}` : ""}`);
    return;
  }
  if (!token || !amount) throw new Error("--token and --amount required");
  const t = tokenRecord(token);
  const raw = toBaseUnits(amount, t.decimals);
  if (raw === 0n) throw new Error("amount rounds to zero base units at token precision");
  const hash = await wallet.writeContract({
    address: t.address as `0x${string}`,
    abi: erc20Abi,
    functionName: "transfer",
    args: [treasury, raw],
  });
  const rcpt = await pc.waitForTransactionReceipt({ hash });
  if (rcpt.status !== "success") throw new Error("token sweep reverted");
  console.log(`\nSWEPT ${amount} ${token} (${raw} base units) -> treasury`);
  console.log(`tx ${hash}${reg.explorer ? `  ${reg.explorer}/tx/${hash}` : ""}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("SWEEP FAILED:", e);
    process.exit(1);
  });
