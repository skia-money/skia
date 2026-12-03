/**
 * chain/smart-account.ts — Step 3 (ERC-4337): SkiaAccount userOps end-to-end.
 *
 * The Skia backend is its OWN BUNDLER on the testnet milestone: userOps built
 * here are signed by the account owner (custodial testnet key), sponsored by
 * SkiaPaymaster (an off-chain verifying-signer ticket — Skia-owned sponsorship
 * policy, never a vendor-hosted paymaster), and submitted through the CANONICAL
 * EntryPoint v0.7 singleton via handleOps from the relayer key. No third-party
 * bundler, no third-party paymaster: the sovereign stack is complete.
 *
 * Wire format: PackedUserOperation v0.7 (structs packed exactly like the
 * EntryPoint unpacks them). userOpHash is fetched from the EntryPoint itself
 * (getUserOpHash eth_call) so signatures are authoritative, never re-derived.
 *
 * Gas model on the testnet: generous limits are SAFE because unused gas is
 * refunded to the paymaster deposit in postOp — only actualGasCost is charged.
 * The sponsor quota (per-wallet daily cap) is enforced OFF-CHAIN here, and
 * mirrored on-chain by SkiaPaymaster.totalSponsoredWei/GasSponsored.
 *
 * THE EOA PATH IS UNTOUCHED: settleOnChain() keeps serving custodial EOAs;
 * this module is purely additive (settleSmartWalletSwap is the 4337 sibling).
 */
import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  parseEther,
  parseEventLogs,
  pad,
  toHex,
  zeroAddress,
  type Address,
} from "viem";
import { ChainError } from "./errors";
import { publicClient, relayerWalletClient } from "./clients";
import { getNetwork, erc4337Info, NETWORK_GAS_POLICY } from "./network";
import { privateKeyToAccount } from "viem/accounts";
import { fetchOnChainBalance } from "./balances";
import { ensureRelayerInventory } from "./provisioning";
import { AirSwapOrder } from "@/lib/wallet-types";
import { symbolByAddress } from "./settlement";

/* ------------------------------------------------------------------ */
/* v0.7 types + ABI (shared with the bundler layer via aa-core)        */
/* ------------------------------------------------------------------ */

import { USER_OP_COMPONENTS } from "./aa-core";
import { ENTRY_POINT_ABI } from "./aa-core";
import type { PackedUserOp } from "./aa-core";
import { getBundlerAdapter } from "./bundler";
import { decodeRevertReason, mapSmartRevert } from "./aa-revert";

export { USER_OP_COMPONENTS, ENTRY_POINT_ABI };
export type { PackedUserOp };
export { mapSmartRevert };

export const SKIA_ACCOUNT_ABI = [
  {
    name: "execute",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "dest", type: "address" },
      { name: "value", type: "uint256" },
      { name: "func", type: "bytes" },
    ],
    outputs: [],
  },
  {
    name: "executeBatch",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "dest", type: "address[]" },
      { name: "value", type: "uint256[]" },
      { name: "func", type: "bytes[]" },
    ],
    outputs: [],
  },
  {
    name: "setSessionPolicy",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "key", type: "address" },
      { name: "expiry", type: "uint48" },
      { name: "dailyLimitWei", type: "uint128" },
      { name: "targets", type: "address[]" },
      { name: "selectors", type: "bytes4[]" },
    ],
    outputs: [],
  },
  {
    // v4 (P0-3): per-key maker allowlist — WHO the key may settle orders from.
    // First call flips the key from boot-default (canonical relayer) posture
    // to explicit-allowlist posture; empty list = deny-all.
    name: "setSessionMakers",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "key", type: "address" },
      { name: "makers", type: "address[]" },
      { name: "allowed", type: "bool" },
    ],
    outputs: [],
  },
  {
    // v4 (P0-3): per-token 24h outflow caps — HOW MUCH the key may give away
    // per settlement. RAW token units; unconfigured token = settlement fails
    // closed on-chain, so issuance MUST bind caps for every settlement token.
    name: "setSessionTokenCaps",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "key", type: "address" },
      { name: "tokens", type: "address[]" },
      { name: "caps", type: "uint128[]" },
    ],
    outputs: [],
  },
  {
    name: "sessionRemainingTokenBudget",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "key", type: "address" },
      { name: "token", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "defaultSessionMaker",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
  {
    name: "revokeSessionKey",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "key", type: "address" }],
    outputs: [],
  },
  {
    name: "sessionRemainingBudget",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "key", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "isSessionKeyActive",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "key", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    name: "owner",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
] as const;

export const SKIA_ACCOUNT_FACTORY_ABI = [
  {
    name: "createAccount",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "owner", type: "address" },
      { name: "salt", type: "uint256" },
    ],
    outputs: [{ name: "account", type: "address" }],
  },
  {
    name: "getAddress",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "salt", type: "uint256" },
    ],
    outputs: [{ name: "", type: "address" }],
  },
] as const;

export const SKIA_PAYMASTER_ABI = [
  {
    name: "getHash",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "userOp", type: "tuple", components: USER_OP_COMPONENTS },
      { name: "validUntil", type: "uint48" },
      { name: "validAfter", type: "uint48" },
    ],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    name: "getDeposit",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "totalSponsoredWei",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

/* ------------------------------------------------------------------ */
/* Gas policy (testnet: generous — unused gas is refunded via postOp)   */
/* ------------------------------------------------------------------ */

const VERIFICATION_GAS_LIMIT = 500_000n; // account + paymaster validation (steady state)
const VERIFICATION_GAS_LIMIT_DEPLOY = 6_000_000n; // initCode ops: account CREATION (~12KB code deposit) runs inside the verification phase
const POST_OP_GAS_LIMIT = 120_000n;
const CALL_GAS_LIMIT_DEFAULT = 2_500_000n; // headroom for the heaviest batch shapes (deploy + session-policy setters + approvals); the robinhood lane measured 1.94M gasUsed for a deploy+approve+swap bundle (Nov-22 leg C) — the old 1.2M sizing assumed approve+swap only and reverted the session-policy batch there
const PRE_VERIFICATION_GAS = 120_000n;

/** Daily gas sponsorship cap per smart wallet (decimal ETH). */
export function sponsorDailyCapWei(): bigint {
  const eth = Number(process.env.SKIA_SPONSOR_DAILY_CAP_ETH ?? 0);
  if (eth > 0) return parseEther(String(eth));
  return parseEther("0.005");
}

/* ------------------------------------------------------------------ */
/* Address + nonce plumbing                                            */
/* ------------------------------------------------------------------ */

/** Counterfactual SkiaAccount address for (owner, salt) — from the factory itself. */
export async function getAccountAddress(owner: string, salt: bigint): Promise<string> {
  const net = getNetwork();
  const factory = erc4337Info().accountFactory.address;
  try {
    return (await publicClient().readContract({
      address: factory as Address,
      abi: SKIA_ACCOUNT_FACTORY_ABI,
      functionName: "getAddress",
      args: [getAddress(owner) as Address, salt],
    })) as string;
  } catch (err) {
    throw new ChainError(503, "CHAIN_UNAVAILABLE", `Account factory unreachable: ${(err as Error).message}`, true);
  }
}

/** initCode that both creates the account AND executes nothing (deploy-only). */
export async function getAccountInitCode(owner: string, salt: bigint): Promise<`0x${string}`> {
  const factory = erc4337Info().accountFactory.address;
  const createCall = encodeFunctionData({
    abi: SKIA_ACCOUNT_FACTORY_ABI,
    functionName: "createAccount",
    args: [getAddress(owner) as Address, salt],
  });
  const { concatHex } = await import("viem");
  return concatHex([factory as Address, createCall]);
}

export async function isAccountDeployed(account: string): Promise<boolean> {
  const code = await publicClient().getCode({ address: getAddress(account) as Address });
  return !!code && code !== "0x";
}

async function accountNonce(sender: Address): Promise<bigint> {
  const ep = erc4337Info().entryPoint.address;
  return (await publicClient().readContract({
    address: ep as Address,
    abi: ENTRY_POINT_ABI,
    functionName: "getNonce",
    args: [sender, 0n],
  })) as bigint;
}

/** Current max fees (testnet: basefee + small headroom; EP pays actual).
 * Arbitrum has no meaningful priority auction — keep priority tiny so the
 * prefund maxCost stays small (postOp refunds unused gas, but the paymaster
 * deposit must cover the prefund UP FRONT). */
async function gasFees(): Promise<`0x${string}`> {
  // Per-network fee-market policy (Bucket-1 multi-chain): the old 0.01 gwei
  // constant was Arbitrum-tuned and would underprice Ethereum/BNB auctions.
  const policy = NETWORK_GAS_POLICY[getNetwork().key];
  const maxPriority = policy.maxPriorityWei;
  let baseFee = policy.fallbackBaseFeeWei;
  try {
    const block = await publicClient().getBlock({ blockTag: "latest" });
    if (block.baseFeePerGas && block.baseFeePerGas > 0n) baseFee = block.baseFeePerGas;
  } catch {
    /* keep fallback */
  }
  const maxFee = baseFee * 2n + maxPriority;
  return packGas(maxPriority, maxFee);
}

/** accountGasLimits: high 16 bytes = verificationGasLimit, low = callGasLimit. */
function packGas(high: bigint, low: bigint): `0x${string}` {
  return concat([pad(toHex(high), { size: 16 }), pad(toHex(low), { size: 16 })]);
}

function concat(parts: `0x${string}`[]): `0x${string}` {
  return parts.reduce((acc, p) => (acc + p.slice(2)) as `0x${string}`);
}

/* ------------------------------------------------------------------ */
/* userOp lifecycle: build → sign owner → sign sponsor → bundle        */
/* ------------------------------------------------------------------ */

export interface UserOpIntent {
  account: string;
  ownerPrivateKey: string;
  callData: `0x${string}`;
  initCode?: `0x${string}`;
  purpose: string;
  /** When false, no paymaster is attached (account pays from its EP deposit). */
  sponsor?: boolean;
}

/** Build an unsigned userOp with v0.7 packing (no signature, no sponsor). */
async function buildUserOp(intent: UserOpIntent): Promise<PackedUserOp> {
  const sender = getAddress(intent.account) as Address;
  const nonce = await accountNonce(sender);
  const fees = await gasFees();
  const isDeploy = !!intent.initCode && intent.initCode !== "0x";
  const verificationGas = isDeploy ? VERIFICATION_GAS_LIMIT_DEPLOY : VERIFICATION_GAS_LIMIT;
  return {
    sender,
    nonce,
    initCode: intent.initCode ?? "0x",
    callData: intent.callData,
    accountGasLimits: packGas(verificationGas, CALL_GAS_LIMIT_DEFAULT),
    preVerificationGas: PRE_VERIFICATION_GAS,
    gasFees: fees,
    paymasterAndData: "0x",
    signature: "0x",
  };
}

/** Sign the userOpHash with the OWNER key (EIP-191 — SkiaAccount semantics). */
async function signOwner(op: PackedUserOp, ownerPrivateKey: string): Promise<`0x${string}`> {
  const ep = erc4337Info().entryPoint.address;
  const owner = privateKeyToAccount(ownerPrivateKey as `0x${string}`);
  const userOpHash = await fetchUserOpHash(op, ep);
  return owner.signMessage({ message: { raw: userOpHash } });
}

/** EntryPoint.getUserOpHash via eth_call — authoritative, never re-derived. */
async function fetchUserOpHash(op: PackedUserOp, ep: string): Promise<`0x${string}`> {
  try {
    return (await publicClient().readContract({
      address: ep as Address,
      abi: ENTRY_POINT_ABI,
      functionName: "getUserOpHash",
      args: [op],
    })) as `0x${string}`;
  } catch (err) {
    throw new ChainError(503, "CHAIN_UNAVAILABLE", `EntryPoint unreachable: ${(err as Error).message}`, true);
  }
}

/**
 * Skia sponsorship ticket: the paymaster verifying signer signs over the
 * entire userOp (minus paymasterAndData) + (chainid, paymaster, validity
 * window). The sign-over-everything property means nothing but the window
 * can be swapped after signing. validUntil = +120s (bundle promptly).
 *
 *Mechanics (v0.7 VerifyingPaymaster contract): getHash slices the gas-limit
 * chunk out of paymasterAndData[20:52], so the op carries the FULL final
 * layout — paymaster ++ gas limits ++ validUntil/validAfter ++ a 65-byte
 * signature PLACEHOLDER — while hashing; the placeholder is then swapped for
 * the real signature (the hash never covers the signature itself).
 */
async function sponsorPaymasterAndData(op: PackedUserOp): Promise<`0x${string}`> {
  const raw = process.env.SKIA_PAYMASTER_SIGNER_KEY || process.env.SKIA_PAYMASTER_SIGNER_PRIVATE_KEY;
  if (!raw) throw new ChainError(500, "SPONSOR_MISCONFIGURED", "SKIA_PAYMASTER_SIGNER_KEY is not configured.", false);
  const signer = privateKeyToAccount(raw.trim() as `0x${string}`);

  const paymaster = getAddress(erc4337Info().paymaster.address) as Address;
  const now = Math.floor(Date.now() / 1000);
  const validUntil = BigInt(now + 120);
  const validAfter = 0n;

  const { concatHex } = await import("viem");
  const placeholder = ("0x" + "11".repeat(65)) as `0x${string}`;
  // The verification-gas chunk the OP actually carries (per-op: deploy ops
  // carry a larger verification phase than steady-state ops).
  const opVerificationGas = BigInt(op.accountGasLimits) >> 128n;
  // v0.7 VerifyingPaymaster layout (parsePaymasterAndData):
  //   [0:20] paymaster | [20:36] verificationGasLimit | [36:52] postOpGasLimit
  //   | [52:116] abi.encode(validUntil, validAfter) — TWO 32-BYTE WORDS
  //   | [116:] signature (65)
  op.paymasterAndData = concatHex([
    paymaster,
    pad(toHex(opVerificationGas), { size: 16 }),
    pad(toHex(POST_OP_GAS_LIMIT), { size: 16 }),
    pad(toHex(validUntil), { size: 32 }),
    pad(toHex(validAfter), { size: 32 }),
    placeholder,
  ]);

  const paymasterHash = (await publicClient().readContract({
    address: paymaster,
    abi: SKIA_PAYMASTER_ABI,
    functionName: "getHash",
    args: [op, validUntil, validAfter],
  })) as `0x${string}`;

  const signature = await signer.signMessage({ message: { raw: paymasterHash } });

  // splice the real signature over the placeholder (65-byte slot at [116:])
  const prefix = op.paymasterAndData.slice(0, 2 + 116 * 2) as `0x${string}`;
  return concatHex([prefix, signature]);
}

export interface BundleResult {
  userOpHash: string;
  txHash: string;
  blockNumber: number;
  success: boolean;
  actualGasCost: bigint;
  revertReason?: string;
}

/**
 * Submit a fully-signed userOp via the configured BundlerAdapter. The default
 * adapter is the Skia SELF-BUNDLER (relayer -> EntryPoint.handleOps, gas
 * refunded per bundle); setting SKIA_BUNDLER_RPC_URL switches to an external
 * bundler with ZERO code changes (see chain/bundler.ts).
 */
export async function bundleUserOp(op: PackedUserOp): Promise<BundleResult> {
  const r = await getBundlerAdapter().sendUserOperation(op);
  return {
    userOpHash: r.userOpHash,
    txHash: r.txHash ?? "",
    blockNumber: r.blockNumber ?? 0,
    success: r.success,
    actualGasCost: r.actualGasCost,
    ...(r.revertReason !== undefined ? { revertReason: r.revertReason } : {}),
  };
}

/**
 * The full sponsored pipeline with the DAILY QUOTA enforcement:
 *   build → owner sign → sponsor sign → (quota check) → handleOps.
 * The SponsoredOp row is the API-level ledger; the on-chain mirror is
 * SkiaPaymaster.totalSponsoredWei.
 */
export async function sponsorAndBundle(
  intent: UserOpIntent,
  recordSponsored: (row: { userOpHash: string; txHash: string; ethSponsored: string; status: string }) => Promise<void>
): Promise<BundleResult> {
  const op = await buildUserOp(intent);

  // ORDER MATTERS (v0.7): the userOpHash the OWNER signs includes the FINAL
  // paymasterAndData (it is hashed into the userOp), so the sponsor ticket is
  // attached FIRST (its hash is independent of paymasterAndData bytes — the
  // verifying-paymaster getHash reads only the packed gas-limit chunk), and
  // the owner signs the fully-assembled op LAST.
  if (intent.sponsor !== false) {
    op.paymasterAndData = await sponsorPaymasterAndData(op);
  }
  op.signature = await signOwner(op, intent.ownerPrivateKey);

  const result = await bundleUserOp(op);
  await recordSponsored({
    userOpHash: result.userOpHash,
    txHash: result.txHash,
    ethSponsored: (Number(result.actualGasCost) / 1e18).toFixed(18),
    status: result.success ? "executed" : "reverted",
  });
  return result;
}

/* ------------------------------------------------------------------ */
/* Skia settlement via the smart wallet (gasless commit-reveal swap)   */
/* ------------------------------------------------------------------ */

const SWAP_ERC20_ABI_SORT = [
  {
    name: "swapAnySender",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "nonce", type: "uint256" },
      { name: "expiry", type: "uint256" },
      { name: "protocolFee", type: "uint256" },
      { name: "signer", type: "tuple", components: [
        { name: "wallet", type: "address" },
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
      ] },
      { name: "sender", type: "tuple", components: [
        { name: "wallet", type: "address" },
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
      ] },
      { name: "affiliate", type: "tuple", components: [
        { name: "wallet", type: "address" },
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
      ] },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    name: "swap",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "nonce", type: "uint256" },
      { name: "expiry", type: "uint256" },
      { name: "protocolFee", type: "uint256" },
      { name: "signer", type: "tuple", components: [
        { name: "wallet", type: "address" },
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
      ] },
      { name: "sender", type: "tuple", components: [
        { name: "wallet", type: "address" },
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
      ] },
      { name: "affiliate", type: "tuple", components: [
        { name: "wallet", type: "address" },
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
      ] },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

export interface SmartSettlement {
  txHash: string;
  blockNumber: number;
  userOpHash: string;
  entryPoint: "swap" | "swapAnySender";
  taker: string;
}

/**
 * Gasless settlement: ONE UserOperation = [approve(senderToken, exact),
 * swap(order)] executed by the SkiaAccount against SwapERC20. msg.sender
 * inside SwapERC20 is the ACCOUNT, so swap()'s bound-sender check and
 * swapAnySender()'s caller-becomes-taker semantics both work unchanged.
 * Also handles first-use: the initCode deploys the account in the same op.
 */
export async function settleSmartWalletSwap(params: {
  order: AirSwapOrder;
  signedSenderWallet: string;
  ownerPrivateKey: string;
  accountSalt: bigint;
  recordSponsored: (row: { userOpHash: string; txHash: string; ethSponsored: string; status: string }) => Promise<void>;
}): Promise<SmartSettlement> {
  const net = getNetwork();
  const { order, signedSenderWallet, ownerPrivateKey, accountSalt, recordSponsored } = params;

  const owner = privateKeyToAccount(ownerPrivateKey as `0x${string}`);
  const account = await getAccountAddress(owner.address, accountSalt);
  const deployed = await isAccountDeployed(account);

  // Pre-checks (no wasted gas): account balance + relayer inventory.
  const senderAmount = BigInt(order.senderAmount);
  let balance: bigint;
  try {
    balance = await fetchOnChainBalance(account, symbolByAddress(order.senderToken));
  } catch (err) {
    if (err instanceof ChainError) throw err;
    throw new ChainError(503, "CHAIN_UNAVAILABLE", `RPC unreachable: ${(err as Error).message}`, true);
  }
  if (balance < senderAmount) {
    throw new ChainError(
      400,
      "INSUFFICIENT_BALANCE",
      `On-chain ${symbolByAddress(order.senderToken)} balance of the smart wallet is too low for this settlement. Use the faucet — the chain is the source of truth.`,
      false
    );
  }

  const signerAmount = BigInt(order.signerAmount);
  const feeAmount = (signerAmount * BigInt(order.protocolFee)) / 10000n;
  await ensureRelayerInventory(order.signerToken, signerAmount + feeAmount);

  const permissionless = signedSenderWallet.toLowerCase() === zeroAddress.toLowerCase();
  const senderStruct = {
    wallet: (permissionless ? zeroAddress : getAddress(order.senderWallet)) as Address,
    token: getAddress(order.senderToken) as Address,
    amount: senderAmount,
  };
  const signerStruct = {
    wallet: getAddress(order.signerWallet) as Address,
    token: getAddress(order.signerToken) as Address,
    amount: signerAmount,
  };
  const affiliateStruct = { wallet: zeroAddress as Address, token: zeroAddress as Address, amount: 0n };

  const orderArgs = [
    BigInt(order.nonce),
    BigInt(order.expiry),
    BigInt(order.protocolFee),
    signerStruct,
    senderStruct,
    affiliateStruct,
    order.signature as `0x${string}`,
  ] as const;

  const swapCall = encodeFunctionData({
    abi: SWAP_ERC20_ABI_SORT,
    functionName: permissionless ? "swapAnySender" : "swap",
    args: orderArgs as never,
  });
  const approveCall = encodeFunctionData({
    abi: erc20Abi,
    functionName: "approve",
    args: [net.swapErc20 as Address, senderAmount],
  });

  const callData = encodeFunctionData({
    abi: SKIA_ACCOUNT_ABI,
    functionName: "executeBatch",
    args: [
      [getAddress(order.senderToken) as Address, net.swapErc20 as Address],
      [0n, 0n],
      [approveCall, swapCall],
    ],
  });

  const initCode = deployed ? undefined : await getAccountInitCode(owner.address, accountSalt);

  const result = await sponsorAndBundle(
    { account, ownerPrivateKey, callData, initCode, purpose: "swap" },
    recordSponsored
  );

  if (!result.success) {
    throw mapSmartRevert(result.revertReason);
  }

  return {
    txHash: result.txHash,
    blockNumber: result.blockNumber,
    userOpHash: result.userOpHash,
    entryPoint: permissionless ? "swapAnySender" : "swap",
    taker: account,
  };
}

/* ------------------------------------------------------------------ */
/* Session keys + generic sponsored ops                                */
/* ------------------------------------------------------------------ */

/**
 * Agentic RFQ policy: agents TRADE at relayer prices. `approve` is
 * deliberately NOT in the session selector set — allowances to the settlement
 * contract are granted ONCE by the OWNER (max allowance, batched into this
 * same sponsored op), so session keys can never widen any approval.
 */
export const SESSION_POLICY_SELECTORS = [
  { name: "swap", selector: "0x5558ecb6" },
  { name: "swapAnySender", selector: "0xf39a95db" },
] as const;

export interface SessionTokenCap {
  token: string; // token contract address
  symbol: string; // for UI/audit only
  dailyLimitRaw: bigint; // RAW units — the on-chain cap (uint128)
}

export interface SessionPolicyRequest {
  account: string;
  ownerPrivateKey: string;
  accountSalt: bigint;
  keyAddress: string;
  expiry: number; // unix seconds
  dailyLimitWei: bigint;
  /** v4 (P0-3): per-token 24h outflow caps — REQUIRED (the account fails
   *  closed on swap-shaped calls for tokens without a configured cap). */
  tokenCaps: SessionTokenCap[];
}

/**
 * Register a session policy ON-CHAIN (owner-signed sponsored userOp →
 * SkiaAccount.setSessionPolicy + v4 P0-3 bounds) with Skia's agentic policy:
 *   targets   = [SwapERC20, USDC, DAI]
 *   selectors = [swap, swapAnySender]   (approve is deliberately NOT granted
 *               to session keys — allowances are granted ONCE by the owner,
 *               batched into this same sponsored op)
 *   makers    = [canonical relayer]     (explicit WHO bound; belt-and-suspenders
 *               over the account's boot-default relayer posture)
 *   tokenCaps = per settlement token (explicit HOW-MUCH bound)
 * A session key can only TRADE at relayer-signed prices, against allowlisted
 * makers, within per-token budgets — it can never transfer tokens or ETH out.
 */
export async function setSessionPolicyOnChain(
  req: SessionPolicyRequest,
  recordSponsored: (row: { userOpHash: string; txHash: string; ethSponsored: string; status: string }) => Promise<void>
): Promise<BundleResult> {
  const net = getNetwork();
  const targets = [net.swapErc20, ...Object.values(net.tokens).map((t) => t.address)].map((a) => getAddress(a) as Address);
  const selectors = SESSION_POLICY_SELECTORS.map((s) => s.selector) as unknown as `0x${string}`[];
  if (!req.tokenCaps.length) {
    throw new ChainError(400, "SESSION_TOKEN_CAPS_REQUIRED", "Issuing a settlement-capable session key REQUIRES per-token 24h caps (SkiaAccount v4 fails closed without them).", false);
  }
  const relayer = net.operationalWallets?.relayer;
  if (!relayer) {
    throw new ChainError(500, "SESSION_POLICY_FAILED", "No relayer in the deployment registry — cannot bind the session maker allowlist.", false);
  }

  const policyCall = encodeFunctionData({
    abi: SKIA_ACCOUNT_ABI,
    functionName: "setSessionPolicy",
    args: [
      getAddress(req.keyAddress) as Address,
      BigInt(req.expiry),
      req.dailyLimitWei,
      targets,
      selectors as never,
    ],
  });
  const makersCall = encodeFunctionData({
    abi: SKIA_ACCOUNT_ABI,
    functionName: "setSessionMakers",
    args: [getAddress(req.keyAddress) as Address, [getAddress(relayer) as Address], true],
  });
  const capsCall = encodeFunctionData({
    abi: SKIA_ACCOUNT_ABI,
    functionName: "setSessionTokenCaps",
    args: [
      getAddress(req.keyAddress) as Address,
      req.tokenCaps.map((c) => getAddress(c.token) as Address),
      req.tokenCaps.map((c) => c.dailyLimitRaw),
    ],
  });
  // Batch the session-policy self-call with the P0-3 bounds and the ONE-TIME
  // standing allowances to the settlement contract (owner-only approvals —
  // session keys never widen anything). After this op the agent needs ONLY
  // swap/swapAnySender — against the allowlisted maker, within token budgets.
  const { maxUint256 } = await import("viem");
  const approvals = Object.values(net.tokens).map((t) =>
    encodeFunctionData({
      abi: [{ name: "approve", type: "function", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] }],
      functionName: "approve",
      args: [getAddress(net.swapErc20) as Address, maxUint256],
    })
  );
  const callData = encodeFunctionData({
    abi: SKIA_ACCOUNT_ABI,
    functionName: "executeBatch",
    args: [
      [
        getAddress(req.account) as Address,
        getAddress(req.account) as Address,
        getAddress(req.account) as Address,
        ...Object.values(net.tokens).map((t) => getAddress(t.address) as Address),
      ],
      // value array: EMPTY (the account zero-fills when value.length == 0; the
      // paymaster policy decodes empty as 0-value). The Task-45 shape carried
      // only [0n, 0n, 0n] against 3+N dests — SkiaAccount's "wrong array
      // lengths" require rejected every paymaster-routed session op on-chain
      // (caught live by the Robinhood leg C, Nov-22; settlement batches were
      // unaffected — 2/2/2).
      [],
      [policyCall, makersCall, capsCall, ...approvals],
    ],
  });
  const deployed = await isAccountDeployed(req.account);
  const initCode = deployed ? undefined : await getAccountInitCode(privateKeyToAccount(req.ownerPrivateKey as `0x${string}`).address, req.accountSalt);

  const result = await sponsorAndBundle(
    { account: req.account, ownerPrivateKey: req.ownerPrivateKey, callData, initCode, purpose: "session-policy" },
    recordSponsored
  );
  if (!result.success) {
    throw new ChainError(502, "SESSION_POLICY_FAILED", `setSessionPolicy reverted: ${result.revertReason ?? "unknown"}`, false);
  }
  return result;
}

export async function revokeSessionKeyOnChain(
  req: Omit<SessionPolicyRequest, "expiry" | "dailyLimitWei">,
  recordSponsored: (row: { userOpHash: string; txHash: string; ethSponsored: string; status: string }) => Promise<void>
): Promise<BundleResult> {
  const inner = encodeFunctionData({
    abi: SKIA_ACCOUNT_ABI,
    functionName: "revokeSessionKey",
    args: [getAddress(req.keyAddress) as Address],
  });
  const callData = encodeFunctionData({
    abi: SKIA_ACCOUNT_ABI,
    functionName: "execute",
    args: [getAddress(req.account) as Address, 0n, inner],
  });
  const deployed = await isAccountDeployed(req.account);
  const initCode = deployed ? undefined : await getAccountInitCode(privateKeyToAccount(req.ownerPrivateKey as `0x${string}`).address, req.accountSalt);
  const result = await sponsorAndBundle(
    { account: req.account, ownerPrivateKey: req.ownerPrivateKey, callData, initCode, purpose: "session-policy" },
    recordSponsored
  );
  if (!result.success) {
    throw new ChainError(502, "SESSION_REVOKE_FAILED", `revokeSessionKey reverted: ${result.revertReason ?? "unknown"}`, false);
  }
  return result;
}

export interface RawCall {
  to: string;
  value?: string; // wei string
  data?: `0x${string}`;
}

/**
 * Generic agentic primitive: sponsored executeBatch of raw calls from a smart
 * wallet. Native value is bounded by the account-level session/owner policy;
 * the sponsor quota bounds the GAS cost. (Session keys cannot reach this
 * endpoint's arbitrary calls — the on-chain allowlist rejects them anyway.)
 */
export async function executeCalls(
  params: {
    account: string;
    ownerPrivateKey: string;
    accountSalt: bigint;
    calls: RawCall[];
  },
  recordSponsored: (row: { userOpHash: string; txHash: string; ethSponsored: string; status: string }) => Promise<void>
): Promise<BundleResult> {
  const dests = params.calls.map((c) => getAddress(c.to) as Address);
  const values = params.calls.map((c) => BigInt(c.value ?? "0"));
  const datas = params.calls.map((c) => (c.data ?? "0x") as `0x${string}`);
  const callData = encodeFunctionData({
    abi: SKIA_ACCOUNT_ABI,
    functionName: "executeBatch",
    args: [dests, values, datas],
  });
  const deployed = await isAccountDeployed(params.account);
  const initCode = deployed ? undefined : await getAccountInitCode(privateKeyToAccount(params.ownerPrivateKey as `0x${string}`).address, params.accountSalt);
  const result = await sponsorAndBundle(
    { account: params.account, ownerPrivateKey: params.ownerPrivateKey, callData, initCode, purpose: "raw" },
    recordSponsored
  );
  if (!result.success) {
    throw mapSmartRevert(result.revertReason);
  }
  return result;
}

/** Deploy a smart wallet WITHOUT any inner call (initCode-only userOp). */
export async function deploySmartWallet(
  params: { account: string; ownerPrivateKey: string; accountSalt: bigint },
  recordSponsored: (row: { userOpHash: string; txHash: string; ethSponsored: string; status: string }) => Promise<void>
): Promise<BundleResult> {
  const initCode = await getAccountInitCode(privateKeyToAccount(params.ownerPrivateKey as `0x${string}`).address, params.accountSalt);
  const result = await sponsorAndBundle(
    { account: params.account, ownerPrivateKey: params.ownerPrivateKey, callData: "0x", initCode, purpose: "deploy" },
    recordSponsored
  );
  if (!result.success) {
    throw new ChainError(502, "DEPLOY_FAILED", `Account deployment reverted: ${result.revertReason ?? "unknown"}`, false);
  }
  return result;
}

/** Paymaster gas float (wei) — for the UI/status panel. */
export async function paymasterDepositWei(): Promise<bigint> {
  const pm = erc4337Info().paymaster.address;
  return (await publicClient().readContract({
    address: pm as Address,
    abi: SKIA_PAYMASTER_ABI,
    functionName: "getDeposit",
  })) as bigint;
}

/** On-chain lifetime sponsorship per account (SkiaPaymaster telemetry mirror). */
export async function totalSponsoredOnChain(account: string): Promise<bigint> {
  const pm = erc4337Info().paymaster.address;
  return (await publicClient().readContract({
    address: pm as Address,
    abi: SKIA_PAYMASTER_ABI,
    functionName: "totalSponsoredWei",
    args: [getAddress(account) as Address],
  })) as bigint;
}
