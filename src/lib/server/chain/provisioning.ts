/**
 * chain/provisioning.ts — keeps the settlement parties funded on the active
 * network so quoted orders are ALWAYS fillable and user wallets can act.
 *
 * Relayer (maker/signer): needs signerToken balance ≥ signerAmount + protocol
 * fee and a standing allowance to SwapERC20. Mock tokens have a public
 * faucet() (1M units/call) — the relayer tops itself up lazily. This is a
 * TESTNET stand-in for real market-maker inventory.
 *
 * User (taker, server-custodial key): needs gas (the SPONSOR key sends ETH at
 * onboarding — gas lane isolated from maker inventory since Task 17) and test
 * funds (the relayer grants USDC/DAI at onboarding; the faucet button tops
 * up). The user grants SwapERC20 an exact-amount allowance at settlement time
 * — minimal approval, custodial-safe.
 */
import { erc20Abi, maxUint256, parseEther, type Address } from "viem";
import { relayerAddress } from "@/lib/server/order-crypto";
import { ChainError } from "./errors";
import { publicClient, relayerWalletClient, sponsorWalletClient } from "./clients";
import { getNetwork } from "./network";
import { fetchOnChainBalance } from "./balances";

const FAUCET_ABI = [
  {
    name: "faucet",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
] as const;

/** Gas grant handed to new custodial wallets (network-appropriate). */
function gasGrantWei(): bigint {
  const eth = Number(process.env.SKIA_USER_GAS_GRANT_ETH ?? 0);
  if (eth > 0) return parseEther(String(eth));
  const net = getNetwork();
  // Cheap-grant lanes: fee posture measured at 0.01 gwei class (arbitrum-sepolia
  // calm-L2 default; robinhood-testnet 5-block sample 0.01 gwei flat, Nov-22
  // probe) — 0.01 ETH covers ~10^6 settlements of headroom there. The 1 ETH
  // fallback stays for gwei-tens chains (polygon/posture-unmeasured networks).
  const cheapGrant =
    net.key === "arbitrum-sepolia" ||
    net.key === "robinhood-testnet";
  return cheapGrant ? parseEther("0.01") : parseEther("1");
}

/** Onboarding grant per token (decimal units). */
export const ONBOARDING_GRANTS: Record<string, string> = { USDC: "1000", DAI: "750" };
/** Faucet tap per token (decimal units). */
export const FAUCET_GRANTS: Record<string, string> = { USDC: "250", DAI: "250" };

/** Standing relayer approvals are permanent (MaxUint256) — cache per process. */
const approvedTokens = new Set<string>();

function tokenByAddressOrThrow(tokenAddress: string): { symbol: string; address: string; decimals: number } {
  const net = getNetwork();
  for (const t of Object.values(net.tokens)) {
    if (t.address.toLowerCase() === tokenAddress.toLowerCase()) return t;
  }
  throw new ChainError(
    500,
    "UNSUPPORTED_TOKEN",
    `Token ${tokenAddress} is not part of the ${net.key} deployment (cannot provision inventory).`
  );
}

async function sendTx(label: string, fn: () => Promise<`0x${string}`>): Promise<`0x${string}`> {
  const hash = await fn();
  const receipt = await publicClient().waitForTransactionReceipt({ hash, confirmations: 1 });
  if (receipt.status !== "success") {
    throw new ChainError(502, `PROVISION_FAILED`, `${label} reverted on-chain.`, true);
  }
  return hash;
}

/**
 * Ensure the relayer can sell `neededRaw` of `tokenAddress` through SwapERC20:
 * balance ≥ needed (self-faucet on shortage) and allowance ≥ needed
 * (MaxUint256 approval, once per token per process).
 */
export async function ensureRelayerInventory(tokenAddress: string, neededRaw: bigint): Promise<void> {
  const net = getNetwork();
  const token = tokenByAddressOrThrow(tokenAddress);
  const relayer = relayerAddress();

  if (!approvedTokens.has(token.address)) {
    const allowance = (await publicClient().readContract({
      address: token.address as Address,
      abi: erc20Abi,
      functionName: "allowance",
      args: [relayer as Address, net.swapErc20 as Address],
    })) as bigint;
    if (allowance < neededRaw) {
      await sendTx("relayer approve", () =>
        relayerWalletClient().writeContract({
          address: token.address as Address,
          abi: erc20Abi,
          functionName: "approve",
          args: [net.swapErc20 as Address, maxUint256],
        })
      );
    }
    approvedTokens.add(token.address);
  }

  const balance = await fetchOnChainBalance(relayer, token.symbol);
  if (balance < neededRaw) {
    // MockERC20-only top-up: the testnet stand-in for real maker inventory.
    await sendTx("relayer faucet mint", () =>
      relayerWalletClient().writeContract({
        address: token.address as Address,
        abi: FAUCET_ABI,
        functionName: "faucet",
        args: [],
      })
    );
    const topped = await fetchOnChainBalance(relayer, token.symbol);
    if (topped < neededRaw) {
      throw new ChainError(
        503,
        "RELAYER_INVENTORY",
        `Relayer ${token.symbol} inventory (${topped}) cannot cover the quoted size (${neededRaw}).`,
        true
      );
    }
  }
}

/**
 * SPONSOR sends test ETH so a custodial user wallet can pay gas.
 * Gas lane is isolated from the relayer's maker inventory (Task 17): a
 * sponsored wallet can never drain trading float, and relayer insolvency
 * can never strand user wallets without gas.
 *
 * `weiOverride` lets callers shrink the grant (smart wallets get a small
 * ESCAPE-HATCH float only — their op gas is paid by SkiaPaymaster).
 */
export async function fundUserGas(userAddress: string, weiOverride?: bigint): Promise<`0x${string}`> {
  return sendTx("sponsor gas grant", () =>
    sponsorWalletClient().sendTransaction({
      to: userAddress as Address,
      value: weiOverride ?? gasGrantWei(),
    })
  );
}

/** Relayer transfers `amountDecimal` of `symbol` to the user (test funds). */
export async function relayerGrant(
  userAddress: string,
  symbol: string,
  amountDecimal: string
): Promise<{ symbol: string; txHash: string; amount: string }> {
  const net = getNetwork();
  const token = net.tokens[symbol];
  if (!token) {
    throw new ChainError(400, "UNSUPPORTED_TOKEN", `${symbol} is not deployed on ${net.key}.`);
  }
  // Exact decimal-string → base units conversion (no float loss).
  const [int, frac = ""] = amountDecimal.split(".");
  const raw = BigInt(`${int || "0"}${(frac + "0".repeat(token.decimals)).slice(0, token.decimals)}`);
  await ensureRelayerInventory(token.address, raw);
  const hash = await sendTx(`relayer ${symbol} grant`, () =>
    relayerWalletClient().writeContract({
      address: token.address as Address,
      abi: erc20Abi,
      functionName: "transfer",
      args: [userAddress as Address, raw],
    })
  );
  return { symbol, txHash: hash, amount: amountDecimal };
}

/**
 * On-chain bootstrap for a NEW custodial wallet: gas + token grants.
 * Individual failures are retried by the faucet button later — callers may
 * treat this as best-effort (summary shows chain truth either way).
 */
export async function bootstrapOnChainWallet(
  userAddress: string
): Promise<{ gasTxHash: string; grants: { symbol: string; txHash: string; amount: string }[] }> {
  const gasTxHash = await fundUserGas(userAddress);
  const grants: { symbol: string; txHash: string; amount: string }[] = [];
  for (const [symbol, amount] of Object.entries(ONBOARDING_GRANTS)) {
    grants.push(await relayerGrant(userAddress, symbol, amount));
  }
  return { gasTxHash, grants };
}

/** Faucet tap for a custodial wallet on the backed chain. */
export async function onChainFaucet(
  userAddress: string
): Promise<{ grants: { symbol: string; txHash: string; amount: string }[] }> {
  const grants: { symbol: string; txHash: string; amount: string }[] = [];
  for (const [symbol, amount] of Object.entries(FAUCET_GRANTS)) {
    grants.push(await relayerGrant(userAddress, symbol, amount));
  }
  return { grants };
}

/**
 * Gas self-heal for the faucet lane: when a custodial wallet's native balance
 * is below half a grant (e.g. it was created during a sponsor-dry window and
 * its bootstrap gas leg failed), the faucet tap restores gas BEFORE granting
 * tokens — otherwise the wallet holds test funds it can never spend on
 * settlement. Same sponsor lane + same grant size as onboarding (Task 17
 * isolation preserved); no-op when the wallet already has gas.
 */
export async function ensureUserGas(
  userAddress: string
): Promise<{ toppedUp: boolean; txHash?: string; grantWei: string }> {
  const grant = gasGrantWei();
  const balance = await publicClient().getBalance({ address: userAddress as Address });
  if (balance >= grant / 2n) {
    return { toppedUp: false, grantWei: grant.toString() };
  }
  const txHash = await sendTx("sponsor gas top-up", () =>
    sponsorWalletClient().sendTransaction({
      to: userAddress as Address,
      value: grant,
    })
  );
  return { toppedUp: true, txHash, grantWei: grant.toString() };
}
