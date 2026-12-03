/**
 * chain/bundler.ts — BundlerAdapter: the ONLY place Skia talks to a bundler.
 *
 * PHASE 1.3 requirement (Qwen/Copilot review): business logic must NEVER
 * hardcode a bundler. Everything that ships a UserOperation goes through this
 * interface; the active adapter is selected by configuration, not code:
 *
 *   SKIA_BUNDLER_RPC_URL unset (default) → SelfBundlerAdapter
 *       Skia IS its own bundler on the testnet milestone: the backend relayer
 *       key submits handleOps to the canonical EntryPoint directly. No
 *       third-party dependency exists — this is the sovereignty default, and
 *       its gas is refunded per bundle (beneficiary = relayer).
 *
 *   SKIA_BUNDLER_RPC_URL set             → RpcBundlerAdapter
 *       Forwards eth_sendUserOperation (v0.7 wire: unpacked userOp + hex
 *       numbers + entryPoint param) to an EXTERNAL bundler RPC and polls the
 *       EntryPoint for the UserOperationEvent. Same interface, zero changes
 *       anywhere else — swapping to Pimlico/Stackup/Alto later is a config
 *       change, not a code change.
 *
 * DEPENDENCY JUSTIFICATION (the Copilot standard): there are NO bundler SDKs,
 * NO hosted bundler, NO paymaster service in the tree. The adapter abstraction
 * exists so that ADDING such a service later — if a hosted bundler ever
 * reduces work more than it costs sovereignty — is an env var away.
 */
import { getAddress, parseEventLogs, toHex, type Address, type PublicClient } from "viem";
import { ChainError } from "./errors";
import { relayerWalletClient } from "./clients";
import { erc4337Info } from "./network";
import { ENTRY_POINT_ABI, PackedUserOp } from "./aa-core";
import { publicClient } from "./clients";
import { decodeRevertReason } from "./aa-revert";

export interface BundleReceipt {
  userOpHash: string;
  /** handleOps transaction (null when an external bundler hides it). */
  txHash: string | null;
  blockNumber: number | null;
  success: boolean;
  actualGasCost: bigint;
  revertReason?: string;
}

export interface BundlerAdapter {
  /** Adapter identity, surfaced in API responses + logs. */
  readonly kind: "self" | "json-rpc";
  readonly name: string;
  /** Submit a FULLY-SIGNED userOp and wait for the terminal EntryPoint event. */
  sendUserOperation(op: PackedUserOp): Promise<BundleReceipt>;
}

/* ------------------------------------------------------------------ */
/* SelfBundlerAdapter — the sovereignty default (no third parties)     */
/* ------------------------------------------------------------------ */

class SelfBundlerAdapter implements BundlerAdapter {
  readonly kind = "self" as const;
  readonly name = "skia-self-bundler (relayer → EntryPoint.handleOps)";

  async sendUserOperation(op: PackedUserOp): Promise<BundleReceipt> {
    const ep = erc4337Info().entryPoint.address;
    const userOpHash = await fetchUserOpHash(op, ep);
    const relayer = relayerWalletClient();

    let txHash: `0x${string}`;
    try {
      txHash = await relayer.writeContract({
        address: ep as Address,
        abi: ENTRY_POINT_ABI,
        functionName: "handleOps",
        args: [[op], getAddress(relayer.account.address) as Address],
        // 10M: a deploy op carries account CREATION (~1.7M gas on Arbitrum)
        // inside the verification phase; unused gas is refunded via postOp.
        gas: 10_000_000n,
      });
    } catch (err) {
      throw new ChainError(
        502,
        "BUNDLE_REJECTED",
        `EntryPoint rejected the bundle: ${String((err as Error).message).slice(0, 240)}`,
        true
      );
    }

    const receipt = await publicClient().waitForTransactionReceipt({ hash: txHash, confirmations: 1 });
    if (receipt.status !== "success") {
      throw new ChainError(502, "BUNDLE_REVERTED", `handleOps reverted on-chain (tx ${txHash}).`, true);
    }

    const parsed = await waitForEntryPointEvent(ep, userOpHash, Number(receipt.blockNumber));
    if (!parsed) {
      throw new ChainError(
        502,
        "BUNDLE_INCOMPLETE",
        `handleOps confirmed (tx ${txHash}, ${receipt.logs.length} logs) but no UserOperation event was emitted for this op.`,
        true
      );
    }
    return { ...parsed, txHash, blockNumber: Number(receipt.blockNumber) };
  }
}

/* ------------------------------------------------------------------ */
/* RpcBundlerAdapter — optional external bundler (config-only swap)    */
/* ------------------------------------------------------------------ */

class RpcBundlerAdapter implements BundlerAdapter {
  readonly kind = "json-rpc" as const;
  readonly name: string;
  private readonly rpcUrl: string;
  /** v0.7 eth_sendUserOperation takes the UNPACKED userOp (separate gas fields). */
  private static toRpcUserOp(op: PackedUserOp) {
    return {
      sender: op.sender,
      nonce: toHex(op.nonce),
      initCode: op.initCode,
      callData: op.callData,
      verificationGasLimit: toHex(BigInt(op.accountGasLimits) >> 128n),
      callGasLimit: toHex(BigInt(op.accountGasLimits) & ((1n << 128n) - 1n)),
      preVerificationGas: toHex(op.preVerificationGas),
      maxFeePerGas: toHex(BigInt(op.gasFees) & ((1n << 128n) - 1n)),
      maxPriorityFeePerGas: toHex(BigInt(op.gasFees) >> 128n),
      paymasterAndData: op.paymasterAndData,
      signature: op.signature,
    };
  }

  constructor(rpcUrl: string) {
    this.rpcUrl = rpcUrl;
    this.name = `external-bundler (${hostOf(rpcUrl)})`;
  }

  async sendUserOperation(op: PackedUserOp): Promise<BundleReceipt> {
    const ep = erc4337Info().entryPoint.address;
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "eth_sendUserOperation",
      params: [RpcBundlerAdapter.toRpcUserOp(op), ep],
    });
    let userOpHash: `0x${string}`;
    try {
      const res = await fetch(this.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      const json = (await res.json()) as { result?: `0x${string}`; error?: { message?: string } };
      if (json.error) {
        throw new ChainError(502, "BUNDLE_REJECTED", `External bundler rejected the op: ${json.error.message ?? "unknown"}`, true);
      }
      if (!json.result || !/^0x[0-9a-fA-F]{64}$/.test(json.result)) {
        throw new ChainError(502, "BUNDLE_MALFORMED", `External bundler returned no userOpHash.`, true);
      }
      userOpHash = json.result;
    } catch (err) {
      if (err instanceof ChainError) throw err;
      throw new ChainError(502, "BUNDLE_UNREACHABLE", `External bundler unreachable: ${(err as Error).message}`, true);
    }

    // v0.7 EntryPoint has no getUserOperationReceipt — poll the events.
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const parsed = await waitForEntryPointEvent(ep, userOpHash, null, publicClient());
      if (parsed) return { ...parsed, txHash: null, blockNumber: null };
      await new Promise((r) => setTimeout(r, 2_000));
    }
    throw new ChainError(504, "BUNDLE_TIMEOUT", "External bundler accepted the op but no EntryPoint event arrived within 60s.", true);
  }
}

/* ------------------------------------------------------------------ */
/* Shared plumbing                                                     */
/* ------------------------------------------------------------------ */

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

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

/** Parse UserOperationEvent/RevertReason for one userOpHash (shared by both adapters). */
export async function waitForEntryPointEvent(
  ep: string,
  userOpHash: `0x${string}`,
  fromBlock: number | null,
  client?: PublicClient
): Promise<Omit<BundleReceipt, "txHash" | "blockNumber"> | null> {
  const c = client ?? publicClient();
  const latest = await c.getBlockNumber();
  const from = fromBlock != null ? BigInt(Math.max(0, fromBlock - 2)) : latest - 4n > 0n ? latest - 4n : 0n;
  const logs = await c.getLogs({ address: ep as Address, fromBlock: from, toBlock: "latest" }).catch(() => []);
  const events = parseEventLogs({ abi: ENTRY_POINT_ABI, logs, strict: false });
  for (const e of events) {
    if (!e) continue;
    if (e.eventName === "UserOperationEvent" && (e.args as { userOpHash?: string }).userOpHash?.toLowerCase() === userOpHash.toLowerCase()) {
      const args = e.args as { success: boolean; actualGasCost: bigint };
      return { userOpHash, success: args.success, actualGasCost: args.actualGasCost ?? 0n };
    }
    if (e.eventName === "UserOperationRevertReason" && (e.args as { userOpHash?: string }).userOpHash?.toLowerCase() === userOpHash.toLowerCase()) {
      const args = e.args as { revertReason?: `0x${string}` };
      return {
        userOpHash,
        success: false,
        actualGasCost: 0n,
        revertReason: decodeRevertReason(args.revertReason ?? "0x"),
      };
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Adapter selection (configuration, never code)                       */
/* ------------------------------------------------------------------ */

let cachedAdapter: BundlerAdapter | null = null;

export function getBundlerAdapter(): BundlerAdapter {
  if (!cachedAdapter) {
    const url = process.env.SKIA_BUNDLER_RPC_URL;
    cachedAdapter = url && url.trim() !== "" ? new RpcBundlerAdapter(url.trim()) : new SelfBundlerAdapter();
  }
  return cachedAdapter;
}

/** Test/ops hook: force re-selection after env changes. */
export function resetBundlerAdapter(): void {
  cachedAdapter = null;
}
