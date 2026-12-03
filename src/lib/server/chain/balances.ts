/**
 * chain/balances.ts — on-chain ERC20 balances via viem.
 *
 * READ PATH (source of truth): the chain answers "how much does this address
 * hold". viem's multicall batches every balanceOf into ONE RPC roundtrip on
 * networks where Multicall3 is deployed (Arbitrum Sepolia does). Vanilla anvil
 * does NOT predeploy Multicall3, so the first failure flips a per-process flag
 * and reads fall back to parallel individual balanceOf calls — same truth,
 * just more roundtrips. The DB never decides balances here; it only records
 * what the chain said (audit trail).
 */
import { erc20Abi, formatUnits, getAddress, type Address } from "viem";
import { ChainError } from "./errors";
import { publicClient } from "./clients";
import { getNetwork } from "./network";

/** Canonical Multicall3 (viem's default multicall contract address). */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as Address;

let multicallAvailable: boolean | null = null;

export interface OnChainBalance {
  symbol: string;
  address: string;
  decimals: number;
  /** Base units as decimal string (no float loss). */
  raw: string;
  /** Human decimal string. */
  amount: string;
}

/**
 * Read `address`'s balance for every deployed mock token on the active network.
 * Throws ChainError(CHAIN_UNAVAILABLE) when the RPC is unreachable — callers
 * decide the fallback (wallet summary degrades to simulated rows).
 */
export async function fetchOnChainBalances(holder: string): Promise<OnChainBalance[]> {
  const net = getNetwork();
  const client = publicClient();
  let holderAddr: Address;
  try {
    holderAddr = getAddress(holder);
  } catch {
    throw new ChainError(400, "INVALID_PARAM", `"${holder}" is not a valid EVM address.`);
  }

  const tokens = Object.values(net.tokens);
  if (tokens.length === 0) {
    throw new ChainError(503, "CHAIN_UNAVAILABLE", "No tokens deployed on the active network.", true);
  }

  const calls = tokens.map(
    (t) =>
      ({
        address: t.address as Address,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [holderAddr],
      }) as const
  );

  let results: bigint[];
  if (multicallAvailable !== false) {
    try {
      results = (await client.multicall({
        contracts: [...calls],
        allowFailure: false,
      })) as bigint[];
      multicallAvailable = true;
    } catch (err) {
      if (multicallAvailable === true) throw err; // was working before — real outage
      multicallAvailable = false; // e.g. vanilla anvil has no Multicall3 → fall back
      results = await Promise.all(
        calls.map((c) => client.readContract({ ...c }) as Promise<bigint>)
      );
    }
  } else {
    results = await Promise.all(
      calls.map((c) => client.readContract({ ...c }) as Promise<bigint>)
    );
  }

  return tokens.map((t, i) => {
    const raw = results[i];
    return {
      symbol: t.symbol,
      address: t.address,
      decimals: t.decimals,
      raw: raw.toString(),
      amount: formatUnits(raw, t.decimals),
    };
  });
}

/** Single-token balance (base units) — used for pre-settlement checks. */
export async function fetchOnChainBalance(holder: string, symbol: string): Promise<bigint> {
  const net = getNetwork();
  const token = net.tokens[symbol];
  if (!token) {
    throw new ChainError(400, "UNSUPPORTED_TOKEN", `${symbol} is not deployed on ${net.key}.`);
  }
  const bal = (await publicClient().readContract({
    address: token.address as Address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [getAddress(holder)],
  })) as bigint;
  return bal;
}
