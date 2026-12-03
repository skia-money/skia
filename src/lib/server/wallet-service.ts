/**
 * wallet-service.ts — wallet lifecycle + balance aggregation.
 *
 * Item-4 model ("chain = source of truth, DB = audit trail"):
 *   - NEW wallets are real EOAs: a secp256k1 keypair is generated server-side
 *     and stored on the Wallet row (TESTNET CUSTODIAL — dev storage only).
 *     On the backed chain the wallet is funded for real: relayer sends gas +
 *     test USDC/DAI, so balances exist on-chain, not just in SQLite.
 *   - Summary balances for the backed chain are READ FROM THE CHAIN
 *     (viem multicall, see chain/balances.ts) and written back to the
 *     Balance table as audit snapshots. DB rows never override chain truth.
 *   - Non-backed chains (and legacy "simulated" wallets) keep DB-tracked
 *     balances, clearly labeled source: "simulated".
 */
import { db } from "@/lib/db";
import {
  BalanceEntry,
  ChainId,
  TOKEN_REFERENCE_RATE,
  TokenSymbol,
  WalletSummary,
  tokenAddress,
} from "@/lib/wallet-types";
import { buildTierStatus } from "@/lib/server/tier";
import { formatUsd } from "@/lib/server/quote-math";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { BACKED_CHAIN, describeNetwork, getNetwork, isChainBacked } from "@/lib/server/chain/network";
import { erc4337Info } from "@/lib/server/chain/network";
import { fetchOnChainBalances } from "@/lib/server/chain/balances";
import { bootstrapOnChainWallet, relayerGrant, fundUserGas, ONBOARDING_GRANTS } from "@/lib/server/chain/provisioning";
import { getAccountAddress, isAccountDeployed } from "@/lib/server/chain/smart-account";
import { explorerUrl } from "@/lib/server/chain/tokens";
import type { Balance, Wallet } from "@prisma/client";

/** Simulated (non-backed-chain) demo balances for new wallets.
 *  CONTRACT-5 cutover: demo seeds point at LIVE Phase-1 labels only — the
 *  dormant chains (taiko/bsc/polygon: no deployment, not tested) no longer
 *  surface in new wallets' portfolios. */
const NEW_WALLET_SEED: { chain: ChainId; token: TokenSymbol; amount: number }[] = [
  { chain: "ethereum", token: "USDC", amount: 5000 },
  { chain: "ethereum", token: "DAI", amount: 750 },
  { chain: "ethereum", token: "USDT", amount: 400 },
  { chain: "base", token: "USDC", amount: 2500 },
  { chain: "base", token: "USDT", amount: 1200 },
  { chain: "base", token: "DAI", amount: 800 },
  { chain: "robinhood", token: "USDT", amount: 950 },
  { chain: "mantle", token: "USDS", amount: 500 },
  { chain: "xlayer", token: "PYUSD", amount: 300 },
  { chain: "ink", token: "USDC", amount: 150 },
];

function usdEntry(chain: ChainId, token: TokenSymbol, amount: string, address: string, source: "on-chain" | "simulated"): BalanceEntry {
  const rate = TOKEN_REFERENCE_RATE[token] ?? 1;
  return {
    chain,
    token,
    amount,
    usdValue: formatUsd(parseFloat(amount) * rate),
    tokenAddress: address,
    source,
  };
}

function sortEntries(entries: BalanceEntry[]): BalanceEntry[] {
  return entries
    .map((e) => ({ ...e, sortKey: parseFloat(e.amount) * (TOKEN_REFERENCE_RATE[e.token] ?? 1) }))
    .sort((a, b) => b.sortKey - a.sortKey)
    .map(({ sortKey: _sortKey, ...rest }) => rest);
}

/** DB rows -> BalanceEntry list (simulated surface). */
function dbBalanceEntries(balances: Balance[]): BalanceEntry[] {
  return sortEntries(
    balances.map((b) =>
      usdEntry(
        b.chain as ChainId,
        b.token as TokenSymbol,
        b.amount,
        // Frontend display only; backend hashing uses chain/tokens resolver.
        simulatedTokenAddress(b.chain as ChainId, b.token as TokenSymbol),
        "simulated"
      )
    )
  );
}

function simulatedTokenAddress(chain: ChainId, symbol: TokenSymbol): string {
  // Synthetic addresses come from the shared deterministic function.
  // (On the backed chain custodial wallets get registry addresses instead.)
  return tokenAddress(chain, symbol);
}

/**
 * Create a REAL server-custodial testnet wallet:
 *   1. generate secp256k1 keypair, persist (address + TESTNET key)
 *   2. seed simulated demo balances for the non-backed chains
 *   3. bootstrap the backed chain ON-CHAIN: relayer gas grant + USDC/DAI grants
 *      (best-effort: if the RPC is down the wallet still exists — chain truth
 *      simply shows zeros until a faucet tap succeeds)
 */
export async function createCustodialWallet(
  label?: string
): Promise<{ wallet: Wallet & { balances: Balance[] }; bootstrapError: string | null }> {
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);

  const wallet = await db.wallet.create({
    data: {
      address: account.address,
      label: label ?? null,
      privateKey,
      custody: "server-custodial",
      balances: {
        create: NEW_WALLET_SEED.map((s) => ({
          chain: s.chain,
          token: s.token,
          amount: String(s.amount),
        })),
      },
    },
    include: { balances: true },
  });

  let bootstrapError: string | null = null;
  try {
    await bootstrapOnChainWallet(account.address);
  } catch (err) {
    bootstrapError = (err as Error).message ?? "on-chain bootstrap failed";
    console.error("[wallet-service] on-chain bootstrap failed:", bootstrapError);
  }
  return { wallet, bootstrapError };
}

export function toBalanceEntries(balances: Balance[]): BalanceEntry[] {
  return dbBalanceEntries(balances);
}

/**
 * Create a server-custodial ERC-4337 SMART WALLET (Step 3):
 *   1. generate the OWNER key (testnet custodial — also the permanent EOA
 *      sovereignty escape hatch)
 *   2. compute the COUNTERFACTUAL account address from SkiaAccountFactory
 *      (CREATE2 over owner+salt+canonical EntryPoint; zero gas, chain-free)
 *   3. persist the Wallet row (walletType "smart")
 *   4. provision test funds: relayer token grants now; the account contract
 *      itself deploys LAZILY with the first sponsored UserOperation.
 *
 * Gas policy: smart wallets deliberately get NO gas grant — their ops are
 * sponsored by SkiaPaymaster. A tiny grant is still sent as the escape-hatch
 * float (the owner EOA can always act directly if 4337 infra ever vanished).
 */
export async function createSmartWallet(
  label?: string
): Promise<{ wallet: Wallet & { balances: Balance[] }; bootstrapError: string | null; counterfactualAddress: string }> {
  const privateKey = generatePrivateKey();
  const owner = privateKeyToAccount(privateKey);
  const salt = 0n;

  const account = await getAccountAddress(owner.address, salt);
  const accountChecksummed = account;

  const wallet = await db.wallet.create({
    data: {
      address: accountChecksummed,
      label: label ?? null,
      privateKey,
      custody: "server-custodial",
      walletType: "smart",
      accountSalt: salt.toString(),
      balances: {
        create: NEW_WALLET_SEED.map((s) => ({
          chain: s.chain,
          token: s.token,
          amount: String(s.amount),
        })),
      },
    },
    include: { balances: true },
  });

  let bootstrapError: string | null = null;
  try {
    // Tokens land at the counterfactual address (works pre-deployment).
    for (const [symbol, amount] of Object.entries(ONBOARDING_GRANTS)) {
      await relayerGrant(accountChecksummed, symbol, amount);
    }
    // Tiny escape-hatch gas float (NOT the op-gas lane — SkiaPaymaster pays that).
    await fundUserGas(accountChecksummed, 1_000_000_000_000_000n); // 0.001 ETH
  } catch (err) {
    bootstrapError = (err as Error).message ?? "on-chain bootstrap failed";
    console.error("[wallet-service] smart-wallet bootstrap failed:", bootstrapError);
  }
  return { wallet, bootstrapError, counterfactualAddress: accountChecksummed };
}

/**
 * Build the wallet summary. For server-custodial wallets the backed chain's
 * balances come from the CHAIN (multicall) and are written back to SQLite as
 * audit snapshots; everything else stays DB-tracked ("simulated").
 */
export async function buildWalletSummary(wallet: Wallet & { balances: Balance[] }): Promise<WalletSummary> {
  const custodial = wallet.custody === "server-custodial";
  let entries: BalanceEntry[] = dbBalanceEntries(wallet.balances);
  let settlementNetwork: WalletSummary["settlementNetwork"] | undefined;
  let chainError: string | null = null;

  if (custodial) {
    const net = getNetwork();
    const deployedTokens = Object.values(net.tokens);
    try {
      const onChain = await fetchOnChainBalances(wallet.address);
      // Chain truth replaces any backed-chain DB rows (incl. legacy seeds).
      entries = entries.filter((e) => e.chain !== BACKED_CHAIN);
      entries.push(
        ...sortEntries(
          onChain.map((b) =>
            usdEntry(
              BACKED_CHAIN,
              b.symbol as TokenSymbol,
              b.amount,
              b.address,
              "on-chain"
            )
          )
        )
      );
      // Audit trail: record what the chain said.
      for (const b of onChain) {
        await db.balance.upsert({
          where: {
            walletId_chain_token: {
              walletId: wallet.id,
              chain: BACKED_CHAIN,
              token: b.symbol,
            },
          },
          create: {
            walletId: wallet.id,
            chain: BACKED_CHAIN,
            token: b.symbol,
            amount: b.amount,
          },
          update: { amount: b.amount },
        });
      }
      settlementNetwork = {
        key: net.key,
        chainIdNumeric: net.chainIdNumeric,
        backedChain: BACKED_CHAIN,
        explorerUrl: net.explorerUrl,
        swapErc20: net.swapErc20,
        tokens: deployedTokens.map((t) => ({ ...t })),
        reachable: true,
      };
    } catch (err) {
      chainError = (err as Error).message ?? "chain read failed";
      console.error("[wallet-service] on-chain balance read failed:", chainError);
      // Degrade honestly: keep DB rows, mark the network unreachable.
      settlementNetwork = {
        key: net.key,
        chainIdNumeric: net.chainIdNumeric,
        backedChain: BACKED_CHAIN,
        explorerUrl: net.explorerUrl,
        swapErc20: net.swapErc20,
        tokens: deployedTokens.map((t) => ({ ...t })),
        reachable: false,
      };
      entries = entries.map((e) =>
        e.chain === BACKED_CHAIN ? { ...e, source: "simulated" as const } : e
      );
    }
  }

  const totalUsd = formatUsd(entries.reduce((acc, b) => acc + parseFloat(b.usdValue), 0));
  const tier = await buildTierStatus(wallet.address);
  const smart = wallet.walletType === "smart";
  let smartAccount: WalletSummary["smartAccount"];
  if (smart) {
    const info = erc4337Info();
    const deployed = await isAccountDeployed(wallet.address).catch(() => false);
    const sessionKeys = await db.sessionKey.findMany({
      where: { walletId: wallet.id, revoked: false },
      orderBy: { createdAt: "desc" },
    });
    smartAccount = {
      kind: "erc-4337",
      deployed,
      entryPoint: info.entryPoint.address,
      accountFactory: info.accountFactory.address,
      paymaster: info.paymaster.address,
      accountSalt: wallet.accountSalt ?? "0",
      sessionKeys: sessionKeys.map((k) => ({
        id: k.id,
        address: k.address,
        expiry: k.expiry.toISOString(),
        dailyLimit: k.dailyLimit,
        revoked: k.revoked,
      })),
    };
  }
  return {
    address: wallet.address,
    label: wallet.label,
    createdAt: wallet.createdAt.toISOString(),
    balances: sortEntries(entries),
    totalUsd,
    tier,
    custody: (wallet.custody as WalletSummary["custody"]) ?? "simulated",
    walletType: (wallet.walletType as WalletSummary["walletType"]) ?? "eoa",
    ...(smartAccount ? { smartAccount } : {}),
    settlementNetwork,
  };
}

export async function findWalletByAddress(address: string) {
  return db.wallet.findUnique({ where: { address }, include: { balances: true } });
}

/** Convenience for logging/ops. */
export function describeSettlementNetwork(): string {
  try {
    return describeNetwork(getNetwork());
  } catch {
    return "no settlement network configured";
  }
}

/** Whether this app chain's settlement runs on the active network. */
export { isChainBacked };
