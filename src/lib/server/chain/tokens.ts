/**
 * chain/tokens.ts — network-aware token address resolution.
 *
 * On the backed chain, tokens are the REAL deployed mock contracts from the
 * deployment registry; everywhere else the app keeps the deterministic
 * synthetic addresses (wallet-types.tokenAddress) for the simulated surface.
 * Hashing (commitment preimage), signing (EIP-712 order), and canonicalization
 * (commit/reveal) all resolve through THIS module so every layer agrees.
 */
import { TOKEN_DECIMALS, TokenSymbol, tokenAddress, ChainId } from "@/lib/wallet-types";
import { getNetwork, isChainBacked } from "./network";

/** Deployed registry address on the backed chain, else the synthetic address. */
export function resolveTokenAddress(chainId: ChainId, symbol: TokenSymbol): string {
  if (isChainBacked(chainId)) {
    const deployed = getNetwork().tokens[symbol];
    if (deployed) return deployed.address;
  }
  return tokenAddress(chainId, symbol);
}

/** Decimals for a (chain, symbol) — registry value on the backed chain. */
export function tokenDecimals(chainId: ChainId, symbol: TokenSymbol): number {
  if (isChainBacked(chainId)) {
    const deployed = getNetwork().tokens[symbol];
    if (deployed) return deployed.decimals;
  }
  return TOKEN_DECIMALS[symbol];
}

/** Explorer link for an address/tx on the active network, if it has one. */
export function explorerUrl(kind: "tx" | "address", value: string): string | null {
  const base = getNetwork().explorerUrl;
  if (!base) return null;
  return `${base.replace(/\/$/, "")}/${kind}/${value}`;
}
