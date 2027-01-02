import { readFileSync } from "node:fs";
import { createPublicClient, http, parseAbi, type Address, type Hex } from "viem";
import { computeRootDigest, verifySortedMerkleProof } from "../src/lib/server/semaion/crypto";

const registry = JSON.parse(readFileSync("deployments/xlayer-testnet.json", "utf8"));
const rpc = process.env.XLAYER_TESTNET_RPC || "https://testrpc.xlayer.tech/terigon";
const anchorAddr = (process.env.SEMAION_ANCHOR || registry.semaion.anchor) as Address;

const seqArg = process.argv[2] ?? "1";
const leafArg = process.argv[3] as Hex | undefined;
const proofArg = process.argv[4];

const abi = parseAbi([
  "function roots(uint64) view returns (bytes32)",
  "function lastBatchSeq() view returns (uint64)",
  "function pkHash() view returns (bytes32)",
]);

async function main() {
  const client = createPublicClient({ transport: http(rpc) });
  const batchSeq = BigInt(seqArg);

  const [onchainRoot, lastSeq, pkHash] = await Promise.all([
    client.readContract({ address: anchorAddr, abi, functionName: "roots", args: [batchSeq] }),
    client.readContract({ address: anchorAddr, abi, functionName: "lastBatchSeq" }),
    client.readContract({ address: anchorAddr, abi, functionName: "pkHash" }),
  ]);

  const digest = computeRootDigest(onchainRoot);
  const result: Record<string, unknown> = {
    anchor: anchorAddr,
    batchSeq: seqArg,
    lastBatchSeq: lastSeq.toString(),
    pkHash,
    onchainRoot,
    digest,
  };

  if (leafArg) {
    const proof = (proofArg ? proofArg.split(",").filter(Boolean) : []) as Hex[];
    result.leaf = leafArg;
    result.proofValid = verifySortedMerkleProof(leafArg, proof, onchainRoot);
  }

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
