/**
 * fund-operational-wallets.ts — operator tool for the four-role topology.
 *
 * Ensures each operational wallet holds a minimum native balance, topping up
 * from the DEPLOYER key when short. All movements are on-chain, receipt-checked,
 * and printed as explorer links. Idempotent — safe to re-run any time.
 *
 *   bun run wallets:fund                       # defaults for the active network
 *   bun run wallets:fund -- --relayer 0.004 --sponsor 0.03
 *
 * Roles (Task 17):
 *   DEPLOYER — owner + funder of last resort (must be funded; NOT topped up here)
 *   RELAYER  — maker signer + inventory lane (needs gas for faucet/approvals/grants)
 *   TREASURY — receive-only (fees + sweeps); deliberately NOT funded
 *   SPONSOR  — user gas grants + future ERC-4337 paymaster funder
 */
import { formatEther, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createPublicClient, createWalletClient, http, defineChain, type Chain } from "viem";
import { arbitrumSepolia } from "viem/chains";

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const keyOf = (...names: (string | undefined)[]): string | null => {
  for (const n of names) if (n && n.trim() !== "") return n.trim();
  return null;
};

const deployerKey = keyOf(process.env.SKIA_DEPLOYER_KEY, process.env.SKIA_DEPLOYER_PRIVATE_KEY, process.env.RELAYER_PRIVATE_KEY);
const relayerKey = keyOf(process.env.SKIA_RELAYER_KEY, process.env.SKIA_RELAYER_PRIVATE_KEY, process.env.RELAYER_PRIVATE_KEY);
const sponsorKey = keyOf(process.env.SKIA_SPONSOR_KEY, process.env.SKIA_SPONSOR_PRIVATE_KEY);
const treasuryKey = keyOf(process.env.SKIA_TREASURY_KEY, process.env.SKIA_TREASURY_PRIVATE_KEY);

if (!deployerKey) {
  console.error("SKIA_DEPLOYER_KEY missing — nothing to fund from.");
  process.exit(1);
}
if ((process.env.SKIA_EVM_NETWORK ?? "local-anvil") === "local-anvil") {
  console.log("local-anvil: dev key auto-funds itself; nothing to do.");
  process.exit(0);
}

const network = process.env.SKIA_EVM_NETWORK ?? "arbitrum-sepolia";
const RPC = process.env.SKIA_EVM_RPC_ARBITRUM_SEPOLIA ?? "https://sepolia-rollup.arbitrum.io/rpc";
const chain: Chain =
  network === "arbitrum-sepolia"
    ? arbitrumSepolia
    : defineChain({
        id: 31337,
        name: "local-anvil",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: { default: { http: [RPC] } },
        testnet: true,
      });

const explorer = network === "arbitrum-sepolia" ? "https://sepolia.arbiscan.io" : null;

const pc = createPublicClient({ chain, transport: http(RPC) });
const deployer = privateKeyToAccount(deployerKey as `0x${string}`);
const wallet = createWalletClient({ account: deployer, chain, transport: http(RPC) });

const DEFAULT_MIN_RELAYER = parseEther("0.002");
const DEFAULT_MIN_SPONSOR = parseEther("0.02");
const minRelayer = parseEther(argValue("--relayer") ?? "0.002");
const minSponsor = parseEther(argValue("--sponsor") ?? "0.02");

interface Target {
  role: string;
  address: string;
  min: bigint;
  funded: boolean; // treasury is receive-only — never funded by this tool
}
const targets: Target[] = [
  { role: "RELAYER", address: privateKeyToAccount((relayerKey ?? deployerKey) as `0x${string}`).address, min: minRelayer, funded: true },
  { role: "SPONSOR", address: privateKeyToAccount((sponsorKey ?? relayerKey ?? deployerKey) as `0x${string}`).address, min: minSponsor, funded: true },
  ...(treasuryKey
    ? [{ role: "TREASURY (receive-only, reported only)", address: privateKeyToAccount(treasuryKey as `0x${string}`).address, min: 0n, funded: false }]
    : []),
];

async function main() {
  let deployerBal = await pc.getBalance({ address: deployer.address });
  console.log(`deployer ${deployer.address}: ${formatEther(deployerBal)} ETH`);

  for (const t of targets) {
    const bal = await pc.getBalance({ address: t.address as `0x${string}` });
    const short = t.min > bal;
    console.log(
      `${t.role} ${t.address}: ${formatEther(bal)} ETH` +
        (t.funded ? ` (min ${formatEther(t.min)})` : "") +
        (short && t.funded ? " — TOPPING UP" : short ? " — receive-only, no top-up by design" : " — ok")
    );
    if (!short || !t.funded) continue;
    const need = t.min - bal;
    if (deployerBal < need + parseEther("0.001")) {
      console.error(`  deployer cannot cover ${formatEther(need)} ETH — fund the deployer first.`);
      process.exit(1);
    }
    const hash = await wallet.sendTransaction({ to: t.address as `0x${string}`, value: need });
    const rcpt = await pc.waitForTransactionReceipt({ hash });
    if (rcpt.status !== "success") throw new Error(`${t.role} top-up reverted`);
    deployerBal -= need;
    console.log(`  tx ${hash}${explorer ? `  ${explorer}/tx/${hash}` : ""}`);
  }
  console.log("\nDONE — four-role topology funded.");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("FUND FAILED:", e);
    process.exit(1);
  });
