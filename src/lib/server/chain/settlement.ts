/**
 * chain/settlement.ts — REAL SwapERC20 settlement.
 *
 * The reveal flow verifies the commit/reveal pair and the relayer's EIP-712
 * maker signature OFF-chain first (routes do this); when that passes and the
 * app chain is backed, THIS module executes the swap on the active network:
 *
 *   sender bound in the signed order  -> swap()  from the bound taker's key
 *   sender zero-address (open order)  -> swapAnySender() from the taker's key
 *
 * Transfers pull senderToken FROM the taker (needs an exact allowance to
 * SwapERC20 — granted here, minimal) and push signerToken + fee TO the taker /
 * feeWallet from the relayer (inventory ensured by provisioning.ts). The
 * returned txHash is a real, receipt-confirmed transaction hash.
 */
import {
  createPublicClient,
  createWalletClient,
  erc20Abi,
  getAddress,
  http,
  maxUint256,
  zeroAddress,
  type Address,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { AirSwapOrder } from "@/lib/wallet-types";
import { ChainError } from "./errors";
import { publicClient } from "./clients";
import { getNetwork } from "./network";
import { fetchOnChainBalance } from "./balances";
import { ensureRelayerInventory } from "./provisioning";
import { relayerAccount, relayerAddress } from "@/lib/server/order-crypto";

const SWAP_ERC20_ABI = [
  {
    name: "swap",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "nonce", type: "uint256" },
      { name: "expiry", type: "uint256" },
      { name: "protocolFee", type: "uint256" },
      {
        name: "signer",
        type: "tuple",
        components: [
          { name: "wallet", type: "address" },
          { name: "token", type: "address" },
          { name: "amount", type: "uint256" },
        ],
      },
      {
        name: "sender",
        type: "tuple",
        components: [
          { name: "wallet", type: "address" },
          { name: "token", type: "address" },
          { name: "amount", type: "uint256" },
        ],
      },
      {
        name: "affiliate",
        type: "tuple",
        components: [
          { name: "wallet", type: "address" },
          { name: "token", type: "address" },
          { name: "amount", type: "uint256" },
        ],
      },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    name: "swapAnySender",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "nonce", type: "uint256" },
      { name: "expiry", type: "uint256" },
      { name: "protocolFee", type: "uint256" },
      {
        name: "signer",
        type: "tuple",
        components: [
          { name: "wallet", type: "address" },
          { name: "token", type: "address" },
          { name: "amount", type: "uint256" },
        ],
      },
      {
        name: "sender",
        type: "tuple",
        components: [
          { name: "wallet", type: "address" },
          { name: "token", type: "address" },
          { name: "amount", type: "uint256" },
        ],
      },
      {
        name: "affiliate",
        type: "tuple",
        components: [
          { name: "wallet", type: "address" },
          { name: "token", type: "address" },
          { name: "amount", type: "uint256" },
        ],
      },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    name: "nonceUsed",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "taker", type: "address" },
      { name: "nonce", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

/** Map an on-chain revert to the API's Error taxonomy. */
function mapRevert(err: unknown): ChainError {
  const text = [err instanceof Error ? err.message : "", ...(err instanceof Error && "metaMessages" in err && Array.isArray((err as { metaMessages?: unknown[] }).metaMessages) ? ((err as { metaMessages?: string[] }).metaMessages ?? []) : [])].join(" | ");
  const reason = (m: string) => text.includes(m);
  if (reason("NONCE_ALREADY_USED")) {
    return new ChainError(409, "NONCE_ALREADY_USED", "This order nonce is already used on-chain.", false);
  }
  if (reason("EXPIRY_PASSED")) {
    return new ChainError(410, "COMMIT_EXPIRED", "The order expired on-chain before settlement (EXPIRY_PASSED).", false);
  }
  if (reason("SENDER_TRANSFER_FAILED")) {
    return new ChainError(400, "INSUFFICIENT_BALANCE", "Taker token transfer failed on-chain (balance or allowance changed under us).", false);
  }
  if (reason("SIGNER_TRANSFER_FAILED") || reason("FEE_TRANSFER_FAILED")) {
    return new ChainError(503, "RELAYER_INVENTORY", "Relayer token transfer failed on-chain — maker inventory problem (retryable).", true);
  }
  if (reason("SELF_SWAP") || reason("UNAUTHORIZED") || reason("INVALID_")) {
    return new ChainError(500, "SETTLEMENT_REVERT", `SwapERC20 rejected the settlement: ${text.slice(0, 240)}`, false);
  }
  return new ChainError(502, "SETTLEMENT_FAILED", `Settlement transaction failed: ${text.slice(0, 240)}`, true);
}

export interface OnChainSettlement {
  txHash: string;
  blockNumber: number;
  entryPoint: "swap" | "swapAnySender";
  taker: string;
}

/**
 * Execute a verified relayer-signed order on the active network with the
 * TESTNET CUSTODIAL taker key. `signedSenderWallet` is the sender AS SIGNED
 * (zero address => permissionless order => swapAnySender).
 */
export async function settleOnChain(params: {
  order: AirSwapOrder; // canonical (resolved token addresses), signature-verified
  signedSenderWallet: string;
  userPrivateKey: string;
}): Promise<OnChainSettlement> {
  const net = getNetwork();
  const { order, signedSenderWallet, userPrivateKey } = params;

  const takerAccount = privateKeyToAccount(userPrivateKey as `0x${string}`);
  const taker = takerAccount.address;

  // 1) Taker must hold senderAmount of senderToken (pre-check: no wasted gas).
  let takerBalance: bigint;
  try {
    takerBalance = await fetchOnChainBalance(taker, symbolByAddress(order.senderToken));
  } catch (err) {
    if (err instanceof ChainError) throw err;
    throw new ChainError(503, "CHAIN_UNAVAILABLE", `RPC unreachable: ${(err as Error).message}`, true);
  }
  const senderAmount = BigInt(order.senderAmount);
  if (takerBalance < senderAmount) {
    throw new ChainError(
      400,
      "INSUFFICIENT_BALANCE",
      `On-chain ${symbolByAddress(order.senderToken)} balance is too low for this settlement. Use the faucet — the chain is the source of truth.`,
      false
    );
  }

  // 2) Relayer maker inventory + standing allowance (self-faucet/approve).
  const signerAmount = BigInt(order.signerAmount);
  const feeAmount = (signerAmount * BigInt(order.protocolFee)) / 10000n;
  try {
    await ensureRelayerInventory(order.signerToken, signerAmount + feeAmount);
  } catch (err) {
    if (err instanceof ChainError) throw err;
    throw mapRevert(err);
  }

  // 3) Minimal taker allowance: approve SwapERC20 for EXACTLY senderAmount.
  try {
    const allowance = (await publicClient().readContract({
      address: order.senderToken as Address,
      abi: erc20Abi,
      functionName: "allowance",
      args: [taker, net.swapErc20 as Address],
    })) as bigint;
    if (allowance < senderAmount) {
      const walletClient = createWalletClient({
        account: takerAccount,
        chain: net.viemChain,
        transport: http(net.rpcUrl, { timeout: 10_000, retryCount: 1 }),
      });
      const approveHash = await walletClient.writeContract({
        address: order.senderToken as Address,
        abi: erc20Abi,
        functionName: "approve",
        args: [net.swapErc20 as Address, senderAmount],
      });
      const approveReceipt = await publicClient().waitForTransactionReceipt({
        hash: approveHash,
        confirmations: 1,
      });
      if (approveReceipt.status !== "success") {
        throw new ChainError(502, "APPROVAL_FAILED", "Token approval reverted.", true);
      }
    }
  } catch (err) {
    if (err instanceof ChainError) throw err;
    throw mapRevert(err);
  }

  // 4) Submit the swap from the TAKER's key.
  const permissionless = signedSenderWallet.toLowerCase() === zeroAddress.toLowerCase();
  const senderStruct = {
    wallet: (permissionless ? zeroAddress : getAddress(order.senderWallet)) as Address,
    token: getAddress(order.senderToken) as Address,
    amount: senderAmount,
  };
  const args = [
    BigInt(order.nonce),
    BigInt(order.expiry),
    BigInt(order.protocolFee),
    {
      wallet: getAddress(order.signerWallet) as Address,
      token: getAddress(order.signerToken) as Address,
      amount: signerAmount,
    },
    senderStruct,
    { wallet: zeroAddress, token: zeroAddress, amount: 0n },
    order.signature as `0x${string}`,
  ] as const;

  let txHash: `0x${string}`;
  try {
    const takerWallet = createWalletClient({
      account: takerAccount,
      chain: net.viemChain,
      transport: http(net.rpcUrl, { timeout: 10_000, retryCount: 1 }),
    });
    txHash = await takerWallet.writeContract({
      address: net.swapErc20 as Address,
      abi: SWAP_ERC20_ABI,
      functionName: permissionless ? "swapAnySender" : "swap",
      args,
      gas: 500_000n,
    });
    const receipt = await publicClient().waitForTransactionReceipt({
      hash: txHash,
      confirmations: 1,
    });
    if (receipt.status !== "success") {
      throw new ChainError(502, "SETTLEMENT_FAILED", "Swap transaction reverted on-chain.", false);
    }
    return {
      txHash,
      blockNumber: Number(receipt.blockNumber),
      entryPoint: permissionless ? "swapAnySender" : "swap",
      taker,
    };
  } catch (err) {
    if (err instanceof ChainError) throw err;
    throw mapRevert(err);
  }
}

/**
 * settleInvoiceSwap — the INVOICE lane's settlement (work order step 3).
 *
 * The debtor-signed payment Order: signer = the DEBTOR (pays signerAmount +
 * the protocol fee — the receipted fee path), sender = the CREDITOR (the desk;
 * receives the FULL signerAmount). swap() requires msg.sender == sender.wallet,
 * so the CREDITOR executes: the relayer key runs swap() and the contract pulls
 * the payment leg + fee from the debtor — the debtor's signature on the order
 * IS the payment's authorization (no new EIP-712 type). The debtor's exact
 * allowance is granted here with the debtor's TESTNET CUSTODIAL key (the
 * disclosed Phase-1 custodial posture; the approve covers signerAmount +
 * feeAmount, minimal). The Phase-1 zero-value sender leg moves nothing from
 * the creditor. Roles are asserted before any gas is spent.
 */
export async function settleInvoiceSwap(params: {
  order: AirSwapOrder; // canonical (resolved token addresses), debtor-signature-verified
  debtorPrivateKey: string; // TESTNET custodial debtor key — the approve leg only
}): Promise<OnChainSettlement> {
  const net = getNetwork();
  const { order, debtorPrivateKey } = params;

  const debtorAccount = privateKeyToAccount(debtorPrivateKey as `0x${string}`);
  if (debtorAccount.address.toLowerCase() !== order.signerWallet.toLowerCase()) {
    throw new ChainError(
      403,
      "INVOICE_PARTY_MISMATCH",
      "the custodial debtor key does not match the order's signer (the debtor signs the payment Order)",
      false,
    );
  }
  if (order.senderWallet.toLowerCase() !== relayerAddress().toLowerCase()) {
    throw new ChainError(
      403,
      "INVOICE_PARTY_MISMATCH",
      "the invoice lane settles desk-issued claims: the order's sender (the creditor) must be the desk relayer, whose key executes swap() (msg.sender == sender.wallet is a SwapERC20 requirement)",
      false,
    );
  }

  const signerAmount = BigInt(order.signerAmount);
  const feeAmount = (signerAmount * BigInt(order.protocolFee)) / 10000n;
  const totalPull = signerAmount + feeAmount;

  // 1) The debtor must hold signerAmount + feeAmount of signerToken (pre-check: no wasted gas).
  let debtorBalance: bigint;
  try {
    debtorBalance = await fetchOnChainBalance(debtorAccount.address, symbolByAddress(order.signerToken));
  } catch (err) {
    if (err instanceof ChainError) throw err;
    throw new ChainError(503, "CHAIN_UNAVAILABLE", `RPC unreachable: ${(err as Error).message}`, true);
  }
  if (debtorBalance < totalPull) {
    throw new ChainError(
      400,
      "INSUFFICIENT_BALANCE",
      `The debtor's on-chain ${symbolByAddress(order.signerToken)} balance is too low for this settlement (needs face + fee). Use the faucet — the chain is the source of truth.`,
      false,
    );
  }

  // 2) The debtor's minimal allowance: approve SwapERC20 for EXACTLY face + fee
  //    (the contract pulls both legs from the signer — fee path receipted).
  try {
    const allowance = (await publicClient().readContract({
      address: order.signerToken as Address,
      abi: erc20Abi,
      functionName: "allowance",
      args: [debtorAccount.address, net.swapErc20 as Address],
    })) as bigint;
    if (allowance < totalPull) {
      const debtorWallet = createWalletClient({
        account: debtorAccount,
        chain: net.viemChain,
        transport: http(net.rpcUrl, { timeout: 10_000, retryCount: 1 }),
      });
      const approveHash = await debtorWallet.writeContract({
        address: order.signerToken as Address,
        abi: erc20Abi,
        functionName: "approve",
        args: [net.swapErc20 as Address, totalPull],
      });
      const approveReceipt = await publicClient().waitForTransactionReceipt({
        hash: approveHash,
        confirmations: 1,
      });
      if (approveReceipt.status !== "success") {
        throw new ChainError(502, "APPROVAL_FAILED", "Debtor token approval reverted.", true);
      }
    }
  } catch (err) {
    if (err instanceof ChainError) throw err;
    throw mapRevert(err);
  }

  // 2b) THE CREDITOR'S SENDER-LEG ALLOWANCE (found live by the F1 battery):
  //     the contract pulls sender.amount FROM the sender (the creditor) — on a
  //     fresh rail the relayer's allowance for the claim-currency token is
  //     zero and the swap reverts INSUFFICIENT_ALLOWANCE. The same self-heal
  //     discipline as the debtor leg: approve EXACTLY the dust leg when short.
  try {
    const relayerAllowance = (await publicClient().readContract({
      address: order.senderToken as Address,
      abi: erc20Abi,
      functionName: "allowance",
      args: [relayerAddress() as Address, net.swapErc20 as Address],
    })) as bigint;
    const senderAmount = BigInt(order.senderAmount);
    if (relayerAllowance < senderAmount) {
      const creditorWallet = createWalletClient({
        account: relayerAccount(),
        chain: net.viemChain,
        transport: http(net.rpcUrl, { timeout: 10_000, retryCount: 1 }),
      });
      const approveHash = await creditorWallet.writeContract({
        address: order.senderToken as Address,
        abi: erc20Abi,
        functionName: "approve",
        args: [net.swapErc20 as Address, senderAmount],
      });
      const approveReceipt = await publicClient().waitForTransactionReceipt({
        hash: approveHash,
        confirmations: 1,
      });
      if (approveReceipt.status !== "success") {
        throw new ChainError(502, "APPROVAL_FAILED", "Creditor (sender-leg) token approval reverted.", true);
      }
    }
  } catch (err) {
    if (err instanceof ChainError) throw err;
    throw mapRevert(err);
  }

  // 3) swap() FROM THE CREDITOR'S KEY (msg.sender == sender.wallet). The
  //    zero-value sender leg transfers nothing from the creditor.
  const signerStruct = {
    wallet: getAddress(order.signerWallet) as Address,
    token: getAddress(order.signerToken) as Address,
    amount: signerAmount,
  };
  const senderStruct = {
    wallet: getAddress(order.senderWallet) as Address,
    token: getAddress(order.senderToken) as Address,
    amount: BigInt(order.senderAmount),
  };
  const args = [
    BigInt(order.nonce),
    BigInt(order.expiry),
    BigInt(order.protocolFee),
    signerStruct,
    senderStruct,
    { wallet: zeroAddress, token: zeroAddress, amount: 0n },
    order.signature as `0x${string}`,
  ] as const;

  let txHash: `0x${string}`;
  try {
    const creditorWallet = createWalletClient({
      account: relayerAccount(),
      chain: net.viemChain,
      transport: http(net.rpcUrl, { timeout: 10_000, retryCount: 1 }),
    });
    txHash = await creditorWallet.writeContract({
      address: net.swapErc20 as Address,
      abi: SWAP_ERC20_ABI,
      functionName: "swap",
      args,
      gas: 500_000n,
    });
    const receipt = await publicClient().waitForTransactionReceipt({
      hash: txHash,
      confirmations: 1,
    });
    if (receipt.status !== "success") {
      throw new ChainError(502, "SETTLEMENT_FAILED", "Invoice settlement transaction reverted on-chain.", false);
    }
    return {
      txHash,
      blockNumber: Number(receipt.blockNumber),
      entryPoint: "swap",
      taker: relayerAddress(), // the creditor is the swap's taker (receives the signer leg)
    };
  } catch (err) {
    if (err instanceof ChainError) {
      // Role-accurate remap: on the invoice lane the pulled legs belong to the
      // DEBTOR — SIGNER/FEE transfer failures are debtor balance/allowance
      // problems, not maker inventory.
      if (err.code === "RELAYER_INVENTORY") {
        throw new ChainError(
          400,
          "INSUFFICIENT_BALANCE",
          "Debtor token transfer failed on-chain (balance or allowance changed under us).",
          false,
        );
      }
      throw err;
    }
    throw mapRevert(err);
  }
}

/** Reverse lookup: deployed token address -> symbol (registry is the source). */
export function symbolByAddress(tokenAddress: string): string {
  const net = getNetwork();
  for (const t of Object.values(net.tokens)) {
    if (t.address.toLowerCase() === tokenAddress.toLowerCase()) return t.symbol;
  }
  throw new ChainError(400, "UNSUPPORTED_TOKEN", `Token ${tokenAddress} is not deployed on ${net.key}.`);
}

/** True when the order nonce is already burned under the taker's bitmap. */
export async function isNonceUsed(taker: string, nonce: string): Promise<boolean> {
  const net = getNetwork();
  return publicClient().readContract({
    address: net.swapErc20 as Address,
    abi: SWAP_ERC20_ABI,
    functionName: "nonceUsed",
    args: [getAddress(taker) as Address, BigInt(nonce)],
  }) as Promise<boolean>;
}

/** Exported for wallet-service: refresh taker allowance check without settling. */
export async function hasAllowance(taker: string, tokenAddress: string, amountRaw: bigint): Promise<boolean> {
  const allowance = (await publicClient().readContract({
    address: tokenAddress as Address,
    abi: erc20Abi,
    functionName: "allowance",
    args: [getAddress(taker) as Address, getNetwork().swapErc20 as Address],
  })) as bigint;
  return allowance >= amountRaw || allowance === maxUint256;
}
