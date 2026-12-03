/**
 * chain/clients.ts — viem clients for the active settlement network.
 * All writes go through wallet clients built from server-held keys.
 * Four-role operational topology (Task 17):
 *   - deployer: contract owner + funder (SKIA_DEPLOYER_KEY) — deploy scripts only.
 *   - relayer: the maker (signer) key from order-crypto (SKIA_RELAYER_KEY or
 *     the public anvil dev key — see order-crypto.ts key policy). Holds and
 *     moves maker INVENTORY (token lane).
 *   - sponsor: gas-grant lane for user wallets + future ERC-4337 paymaster
 *     funder (SKIA_SPONSOR_KEY; falls back to the relayer identity on
 *     local-anvil dev setups so the sandbox keeps working keyless).
 *   - treasury: fee recipient (SKIA_TREASURY_KEY) — passive on the runtime
 *     path; the sweep script uses it explicitly. Not cached here.
 *   - user: the TESTNET CUSTODIAL key stored on the Wallet row (item-2 slice:
 *     real keypair, server-hosted, dev storage only).
 */
import { createPublicClient, createWalletClient, http, type PublicClient } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { relayerAccount } from "@/lib/server/order-crypto";
import { getNetwork } from "./network";

let cachedPublic: PublicClient | null = null;

export function publicClient(): PublicClient {
  const net = getNetwork();
  if (!cachedPublic) {
    cachedPublic = createPublicClient({
      chain: net.viemChain,
      transport: http(net.rpcUrl, { timeout: 10_000, retryCount: 1 }),
    });
  }
  return cachedPublic;
}

export function relayerWalletClient() {
  const account: PrivateKeyAccount = relayerAccount();
  return createWalletClient({
    account,
    chain: getNetwork().viemChain,
    transport: http(getNetwork().rpcUrl, { timeout: 10_000, retryCount: 1 }),
  });
}

/**
 * Sponsor lane: pays user gas grants (and, post-4337, funds the SkiaPaymaster).
 * Falls back to the relayer identity when SKIA_SPONSOR_KEY is unset — the
 * single-key dev posture — so local-anvil keeps working without secrets.
 */
export function sponsorWalletClient() {
  const raw =
    process.env.SKIA_SPONSOR_KEY ||
    process.env.SKIA_SPONSOR_PRIVATE_KEY ||
    null;
  const account = raw
    ? privateKeyToAccount(raw.trim() as `0x${string}`)
    : relayerAccount();
  return createWalletClient({
    account,
    chain: getNetwork().viemChain,
    transport: http(getNetwork().rpcUrl, { timeout: 10_000, retryCount: 1 }),
  });
}

export function sponsorAddress(): string {
  const raw = process.env.SKIA_SPONSOR_KEY || process.env.SKIA_SPONSOR_PRIVATE_KEY;
  return raw
    ? privateKeyToAccount(raw.trim() as `0x${string}`).address
    : relayerAccount().address;
}

/** Wallet client for a server-custodial testnet user key (Wallet.privateKey). */
export function userWalletClient(privateKey: string) {
  const account = privateKeyToAccount(privateKey as `0x${string}`);
  return createWalletClient({
    account,
    chain: getNetwork().viemChain,
    transport: http(getNetwork().rpcUrl, { timeout: 10_000, retryCount: 1 }),
  });
}
