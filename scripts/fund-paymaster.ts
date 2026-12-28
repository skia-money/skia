/**
 * fund-paymaster.ts — capitalizes SkiaPaymaster on ANY canonical network
 * (Task 34: extended from arbitrum-only to the full 7-chain canonical set).
 *
 * Two lanes, both idempotent (re-runs converge to the targets):
 *   1. STAKE (anti-DoS requirement of the EntryPoint for paymasters):
 *      one-time, owner-gated (paymaster.owner == SkiaFactory), so it goes
 *      through the deployer's factory.adminCall{value} lane:
 *        SkiaFactory.adminCall{value}(SkiaPaymaster, addStake(86400))
 *   2. DEPOSIT (the gas float that actually pays for sponsored UserOps):
 *      permissionless paymaster.deposit{value}() — funded by the SPONSOR key,
 *      the designated paymaster funder since Task 17. Re-run to top up.
 *
 * Env: SKIA_SPONSOR_KEY, SKIA_DEPLOYER_KEY,
 *      SKIA_EVM_RPC_<NETWORK> (optional per-chain override),
 *      SKIA_PAYMASTER_DEPOSIT_ETH (default 0.05), SKIA_PAYMASTER_STAKE_ETH
 *      (default 0.002), SKIA_PAYMASTER_UNSTAKE_DELAY (default 86400).
 *
 * Usage: bun scripts/fund-paymaster.ts --network <canonical-network-key>
 * Networks: arbitrum-sepolia base-sepolia ethereum-sepolia robinhood-testnet
 *           mantle-sepolia ink-sepolia xlayer-testnet unichain-mainnet
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  formatEther,
  http,
  parseEther,
  type Address,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const CANONICAL_NETWORKS = {
  "arbitrum-sepolia": { chainId: 421614, rpc: "https://sepolia-rollup.arbitrum.io/rpc", currency: "AETH" },
  "base-sepolia": { chainId: 84532, rpc: "https://sepolia.base.org", currency: "ETH" },
  "ethereum-sepolia": { chainId: 11155111, rpc: "https://ethereum-sepolia-rpc.publicnode.com", currency: "ETH" },
  "robinhood-testnet": { chainId: 46630, rpc: "https://rpc.testnet.chain.robinhood.com", currency: "ETH" },
  "mantle-sepolia": { chainId: 5003, rpc: "https://rpc.sepolia.mantle.xyz", currency: "MNT" },
  "ink-sepolia": { chainId: 763373, rpc: "https://rpc-gel-sepolia.inkonchain.com", currency: "ETH" },
  "xlayer-testnet": { chainId: 1952, rpc: "https://testrpc.xlayer.tech/terigon", currency: "OKB" },
  "unichain-mainnet": { chainId: 130, rpc: "https://mainnet.unichain.org", currency: "ETH" },
} as const;

type NetworkKey = keyof typeof CANONICAL_NETWORKS;

const networkName = (argValue("--network") ?? process.env.SKIA_EVM_NETWORK ?? "arbitrum-sepolia") as NetworkKey;
const spec = CANONICAL_NETWORKS[networkName];
if (!spec) {
  console.error(`Unknown network "${networkName}". Canonical: ${Object.keys(CANONICAL_NETWORKS).join(", ")}`);
  process.exit(1);
}

const rpcUrl =
  process.env[`SKIA_EVM_RPC_${networkName.toUpperCase().replace(/-/g, "_")}`] ?? spec.rpc;

const chain = defineChain({
  id: spec.chainId,
  name: networkName,
  nativeCurrency: { name: spec.currency, symbol: spec.currency, decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
});

const ROOT = resolve(import.meta.dir, "..");
const registry = JSON.parse(
  await readFile(`${ROOT}/deployments/${networkName}.json`, "utf8")
) as {
  erc4337?: {
    entryPoint?: { address?: string };
    paymaster?: { address?: string };
  };
  deterministic?: { factory?: { address?: string } };
};

const entryPoint = registry.erc4337?.entryPoint?.address as string | undefined;
const paymaster = registry.erc4337?.paymaster?.address as string | undefined;
const factory = registry.deterministic?.factory?.address as string | undefined;
if (!entryPoint || !paymaster || !factory) {
  console.error(
    `deployments/${networkName}.json has no erc4337 block — run contracts:deploy first.`
  );
  process.exit(1);
}

const depositTarget = parseEther(process.env.SKIA_PAYMASTER_DEPOSIT_ETH ?? "0.05");
const stakeTarget = parseEther(process.env.SKIA_PAYMASTER_STAKE_ETH ?? "0.002");
const unstakeDelay = Number(process.env.SKIA_PAYMASTER_UNSTAKE_DELAY ?? "86400");

const publicClient = createPublicClient({ chain, transport: http(rpcUrl, { timeout: 30_000 }) });

function walletFrom(key: string | undefined, label: string) {
  if (!key || key.trim() === "") {
    console.error(`ERROR: ${label} requires its key (env).`);
    process.exit(1);
  }
  return createWalletClient({
    account: privateKeyToAccount(key.trim() as `0x${string}`),
    chain,
    transport: http(rpcUrl, { timeout: 30_000 }),
  });
}

const EP_ABI = [
  {
    name: "getDepositInfo",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [
      { name: "deposit", type: "uint256" },
      { name: "staked", type: "bool" },
      { name: "stake", type: "uint112" },
      { name: "unstakeDelaySec", type: "uint32" },
      { name: "withdrawTime", type: "uint48" },
    ],
  },
] as const;

const PAYMASTER_ABI = [
  {
    name: "deposit",
    type: "function",
    stateMutability: "payable",
    inputs: [],
    outputs: [],
  },
] as const;

const FACTORY_ABI = [
  {
    name: "adminCall",
    type: "function",
    stateMutability: "payable",
    inputs: [
      { name: "target", type: "address" },
      { name: "data", type: "bytes" },
    ],
    outputs: [{ name: "", type: "bytes" }],
  },
] as const;

async function main() {
  console.log(`=== SkiaPaymaster funding — ${networkName} (chainId ${spec.chainId}) ===`);
  console.log(`entryPoint: ${entryPoint}`);
  console.log(`paymaster:  ${paymaster}`);
  console.log(`rpc:        ${rpcUrl}`);

  const info = (await publicClient.readContract({
    address: entryPoint as Address,
    abi: EP_ABI,
    functionName: "getDepositInfo",
    args: [paymaster as Address],
  })) as [bigint, boolean, bigint, number, bigint];

  const [deposit, staked, stake, delaySec] = info;
  console.log(
    `current: deposit ${formatEther(deposit)} ETH | stake ${formatEther(stake)} ETH | ` +
      `staked ${staked} | unstakeDelay ${delaySec}s`
  );

  // 1) stake lane (deployer -> factory.adminCall -> paymaster.addStake -> EP)
  if (Number(delaySec) < unstakeDelay || stake < stakeTarget) {
    const topUp = stake >= stakeTarget ? 0n : stakeTarget - stake;
    const needDelay = Number(delaySec) < unstakeDelay;
    if (topUp > 0n || needDelay) {
      const deployer = walletFrom(process.env.SKIA_DEPLOYER_KEY, "stake lane (deployer)");
      const data = encodeFunctionData({
        abi: [{ name: "addStake", type: "function", stateMutability: "payable", inputs: [{ type: "uint32" }], outputs: [] }],
        functionName: "addStake",
        args: [unstakeDelay],
      });
      console.log(
        `[stake] sending ${formatEther(topUp)} ETH with addStake(${unstakeDelay}) via SkiaFactory.adminCall`
      );
      const hash = await deployer.writeContract({
        address: factory as Address,
        abi: FACTORY_ABI,
        functionName: "adminCall",
        args: [paymaster as Address, data],
        value: topUp,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
      if (receipt.status !== "success") throw new Error("stake adminCall reverted");
      console.log(`[stake] tx ${hash}`);
    }
  } else {
    console.log(`[stake] already staked with delay ${delaySec}s >= ${unstakeDelay}s and stake >= target — skip`);
  }

  // 2) deposit lane (SPONSOR -> paymaster.deposit -> EP deposit) — fund-limited
  //    convergent: deposit the full top-up when affordable, otherwise the
  //    largest partial the sponsor can pay for (never strand the float idle).
  if (deposit < depositTarget) {
    const topUp = depositTarget - deposit;
    const sponsor = walletFrom(process.env.SKIA_SPONSOR_KEY, "deposit lane (sponsor)");
    const sponsorBalance = await publicClient.getBalance({ address: sponsor.account.address });
    const gasReserve = parseEther(process.env.SKIA_DEPOSIT_GAS_RESERVE_ETH ?? "0.0005");
    let value = topUp;
    let mode = "full top-up";
    if (sponsorBalance < topUp + gasReserve) {
      const affordable = sponsorBalance - gasReserve;
      if (affordable <= parseEther("0.001")) {
        throw new Error(
          `sponsor ${sponsor.account.address} balance ${formatEther(sponsorBalance)} cannot fund any ` +
            `meaningful deposit — faucet-gated, runbook line recorded`
        );
      }
      value = affordable;
      mode = `fund-limited PARTIAL (${formatEther(value)} of ${formatEther(topUp)} target gap)`;
    }
    console.log(`[deposit] ${mode} (sponsor lane) to reach ${formatEther(depositTarget)} target`);
    const hash = await sponsor.writeContract({
      address: paymaster as Address,
      abi: PAYMASTER_ABI,
      functionName: "deposit",
      value,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
    if (receipt.status !== "success") throw new Error("paymaster deposit reverted");
    console.log(`[deposit] tx ${hash}`);
  } else {
    console.log(`[deposit] deposit ${formatEther(deposit)} ETH >= target — skip`);
  }

  const after = (await publicClient.readContract({
    address: entryPoint as Address,
    abi: EP_ABI,
    functionName: "getDepositInfo",
    args: [paymaster as Address],
  })) as [bigint, boolean, bigint, number, bigint];
  console.log(
    `after: deposit ${formatEther(after[0])} ETH | stake ${formatEther(after[2])} ETH | unstakeDelay ${after[3]}s`
  );
  console.log("=== SkiaPaymaster ready to sponsor ===");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\nFUND FAILED:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
