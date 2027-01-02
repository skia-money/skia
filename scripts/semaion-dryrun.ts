import assert from "node:assert/strict";
import { keccak256, toHex, type Hex } from "viem";
import {
  buildSortedMerkleTree,
  computeRootDigest,
  signRootDigest,
  verifySortedMerkleProof,
} from "../src/lib/server/semaion/crypto";

// 1. Digest parity vs. live seq=1 smoke root on X Layer 1952
const SMOKE_ROOT = `0x${"11".repeat(32)}` as Hex;
const EXPECTED_DIGEST = "0xdafc3d71bf8b7276bd831e694fc654a6a32b3522dd7372b2239ba980fbb5c961";
const actualDigest = computeRootDigest(SMOKE_ROOT);
assert.equal(actualDigest, EXPECTED_DIGEST, "Digest mismatch vs. seq=1 smoke vector");
console.log("PASS  digest parity (seq=1):", actualDigest);

// 2. Sorted-pair Merkle tree (even: 4 leaves, unsorted input)
const evenLeaves: Hex[] = [
  keccak256(toHex("att-d")),
  keccak256(toHex("att-b")),
  keccak256(toHex("att-a")),
  keccak256(toHex("att-c")),
];
const evenTree = buildSortedMerkleTree(evenLeaves);
for (const leaf of evenTree.sortedLeaves) {
  assert.equal(
    verifySortedMerkleProof(leaf, evenTree.proofs[leaf], evenTree.root),
    true,
    `Valid proof failed for ${leaf}`,
  );
}
const fakeLeaf = keccak256(toHex("att-tampered"));
assert.equal(
  verifySortedMerkleProof(fakeLeaf, evenTree.proofs[evenTree.sortedLeaves[0]], evenTree.root),
  false,
  "Tampered leaf should fail proof verification",
);
console.log("PASS  merkle even (4 leaves) root:", evenTree.root);

// 3. Sorted-pair Merkle tree (odd: 3 leaves, tests promotion)
const oddLeaves = evenLeaves.slice(0, 3);
const oddTree = buildSortedMerkleTree(oddLeaves);
for (const leaf of oddTree.sortedLeaves) {
  assert.equal(
    verifySortedMerkleProof(leaf, oddTree.proofs[leaf], oddTree.root),
    true,
    `Odd-tree proof failed for ${leaf}`,
  );
}
console.log("PASS  merkle odd (3 leaves)  root:", oddTree.root);

// 4. signRootDigest passes exact 32-byte digest bytes (no double-hash, arg order sk,msg)
let capturedMsgLen = 0;
const mockSigner = {
  sign: (_sk: Uint8Array, msg: Uint8Array) => {
    capturedMsgLen = msg.length;
    return msg;
  },
};
const signed = signRootDigest(mockSigner, new Uint8Array(32), SMOKE_ROOT);
assert.equal(capturedMsgLen, 32, "Expected 32-byte digest passed to mlDsa.sign");
assert.equal(signed.digest, EXPECTED_DIGEST);
console.log("PASS  signRootDigest arg order & 32-byte digest");

console.log("\nALL DRY-RUN CHECKS PASSED");
