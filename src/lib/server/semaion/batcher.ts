import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  bytesToHex,
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  keccak256,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buildSortedMerkleTree, signRootDigest } from "./crypto";

export const xlayerTestnet = defineChain({
  id: 1952,
  name: "X Layer Testnet",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://testrpc.xlayer.tech/terigon"] },
  },
});

export const SEMAION_ANCHOR_ABI = parseAbi([
  "function commitRoot(bytes32 root, uint64 ts, bytes32 sigRef, uint64 batchSeq, bytes pk, bytes sig)",
  "function lastBatchSeq() view returns (uint64)",
]);

export interface MlDsaSigner {
  pk: Uint8Array;
  sk: Uint8Array;
  sign: (sk: Uint8Array, msg: Uint8Array) => Uint8Array;
}

export interface QueuedBatch {
  root: Hex;
  ts: string;
  sigRef: Hex;
  batchSeq: string;
  pkHex: Hex;
  sigHex: Hex;
  leaves: Hex[];
  queuedAt: number;
  lastError?: string;
}

export interface BatcherConfig {
  rpcUrl: string;
  anchorAddress: Address;
  batcherPrivateKey: Hex;
  queueFile?: string;
}

async function readLastBatchSeq(
  publicClient: ReturnType<typeof createPublicClient>,
  anchorAddress: Address,
): Promise<bigint> {
  const raw = await publicClient.readContract({
    address: anchorAddress,
    abi: SEMAION_ANCHOR_ABI,
    functionName: "lastBatchSeq",
    authorizationList: undefined,
  } as Parameters<typeof publicClient.readContract>[0]);
  return BigInt(raw as bigint | number | string);
}

function loadQueue(path: string): QueuedBatch[] {
  if (!existsSync(path)) return [];
  return JSON.parse(readFileSync(path, "utf8")) as QueuedBatch[];
}

function saveQueue(path: string, items: QueuedBatch[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(items, null, 2) + "\n", "utf8");
}

export async function commitAttestationBatch(
  config: BatcherConfig,
  signer: MlDsaSigner,
  leafPayloadHashes: Hex[],
): Promise<
  | { status: "committed"; txHash: Hex; batchSeq: bigint; root: Hex; proofMap: Record<string, Hex[]> }
  | { status: "queued"; batch: QueuedBatch; error: string }
> {
  const queuePath = config.queueFile ?? "artifacts/xlayer-pqc-drafts/semaion-retry-queue.json";
  const account = privateKeyToAccount(config.batcherPrivateKey);
  const chain = { ...xlayerTestnet, rpcUrls: { default: { http: [config.rpcUrl] } } };
  const publicClient = createPublicClient({ chain, transport: http(config.rpcUrl) });
  const walletClient = createWalletClient({ account, chain, transport: http(config.rpcUrl) });

  const tree = buildSortedMerkleTree(leafPayloadHashes);
  const { sig } = signRootDigest(signer, signer.sk, tree.root);
  const pkHex = bytesToHex(signer.pk);
  const sigHex = bytesToHex(sig);
  const sigRef = keccak256(sigHex);
  const ts = BigInt(Math.floor(Date.now() / 1000));

  let nextSeq: bigint;
  try {
    const lastSeq = await readLastBatchSeq(publicClient, config.anchorAddress);
    nextSeq = lastSeq + 1n;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const batch: QueuedBatch = {
      root: tree.root,
      ts: ts.toString(),
      sigRef,
      batchSeq: "pending",
      pkHex,
      sigHex,
      leaves: tree.sortedLeaves,
      queuedAt: Date.now(),
      lastError: `lastBatchSeq failed: ${message}`,
    };
    const queue = loadQueue(queuePath);
    queue.push(batch);
    saveQueue(queuePath, queue);
    return { status: "queued", batch, error: message };
  }

  try {
    const txHash = await walletClient.writeContract({
      account,
      chain,
      address: config.anchorAddress,
      abi: SEMAION_ANCHOR_ABI,
      functionName: "commitRoot",
      args: [tree.root, ts, sigRef, nextSeq, pkHex, sigHex],
    });
    await publicClient.waitForTransactionReceipt({ hash: txHash });
    return { status: "committed", txHash, batchSeq: nextSeq, root: tree.root, proofMap: tree.proofs };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const batch: QueuedBatch = {
      root: tree.root,
      ts: ts.toString(),
      sigRef,
      batchSeq: nextSeq.toString(),
      pkHex,
      sigHex,
      leaves: tree.sortedLeaves,
      queuedAt: Date.now(),
      lastError: message,
    };
    const queue = loadQueue(queuePath);
    queue.push(batch);
    saveQueue(queuePath, queue);
    return { status: "queued", batch, error: message };
  }
}

export async function flushRetryQueue(
  config: BatcherConfig,
): Promise<{ committed: Hex[]; remaining: number }> {
  const queuePath = config.queueFile ?? "artifacts/xlayer-pqc-drafts/semaion-retry-queue.json";
  const queue = loadQueue(queuePath);
  if (queue.length === 0) return { committed: [], remaining: 0 };

  const account = privateKeyToAccount(config.batcherPrivateKey);
  const chain = { ...xlayerTestnet, rpcUrls: { default: { http: [config.rpcUrl] } } };
  const publicClient = createPublicClient({ chain, transport: http(config.rpcUrl) });
  const walletClient = createWalletClient({ account, chain, transport: http(config.rpcUrl) });

  const committed: Hex[] = [];
  const remaining: QueuedBatch[] = [];

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    try {
      const batchSeq =
        item.batchSeq === "pending"
          ? (await readLastBatchSeq(publicClient, config.anchorAddress)) + 1n
          : BigInt(item.batchSeq);

      const txHash = await walletClient.writeContract({
        account,
        chain,
        address: config.anchorAddress,
        abi: SEMAION_ANCHOR_ABI,
        functionName: "commitRoot",
        args: [item.root, BigInt(item.ts), item.sigRef, batchSeq, item.pkHex, item.sigHex],
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      committed.push(txHash);
    } catch (err) {
      item.lastError = err instanceof Error ? err.message : String(err);
      remaining.push(...queue.slice(i));
      break;
    }
  }

  saveQueue(queuePath, remaining);
  return { committed, remaining: remaining.length };
}
