import { concat, hexToBytes, keccak256, toHex, type Hex } from "viem";

export const SEMAION_ROOT_PREFIX = "SKIA-SEMAION-ROOT-V1";

/**
 * Matches SemaionAnchor.sol v1.3:
 *   keccak256(abi.encodePacked("SKIA-SEMAION-ROOT-V1", root))
 * Never precompute keccak256(prefix).
 */
export function computeRootDigest(rootBytes32: Hex): Hex {
  if (!/^0x[0-9a-fA-F]{64}$/.test(rootBytes32)) {
    throw new Error(`Invalid bytes32 root: ${rootBytes32}`);
  }
  return keccak256(concat([toHex(SEMAION_ROOT_PREFIX), rootBytes32]));
}

function compareBytes32(a: string, b: string): number {
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  return al < bl ? -1 : al > bl ? 1 : 0;
}

/** Sorted-pair hash: keccak256(packed(min(h1, h2), max(h1, h2))) */
export function hashPair(a: Hex, b: Hex): Hex {
  return compareBytes32(a, b) <= 0
    ? keccak256(concat([a, b]))
    : keccak256(concat([b, a]));
}

export interface MerkleTreeResult {
  root: Hex;
  sortedLeaves: Hex[];
  proofs: Record<string, Hex[]>;
}

export function buildSortedMerkleTree(leaves: Hex[]): MerkleTreeResult {
  if (leaves.length === 0) {
    throw new Error("Cannot build Merkle tree from empty leaf set");
  }
  const sortedLeaves = [...leaves].map((l) => l.toLowerCase() as Hex).sort(compareBytes32);
  const proofs: Record<string, Hex[]> = Object.fromEntries(sortedLeaves.map((l) => [l, []]));

  let levelNodes: Hex[] = [...sortedLeaves];
  let levelGroups: Hex[][] = sortedLeaves.map((l) => [l]);

  while (levelNodes.length > 1) {
    const nextNodes: Hex[] = [];
    const nextGroups: Hex[][] = [];

    for (let i = 0; i < levelNodes.length; i += 2) {
      if (i + 1 === levelNodes.length) {
        nextNodes.push(levelNodes[i]);
        nextGroups.push(levelGroups[i]);
      } else {
        const left = levelNodes[i];
        const right = levelNodes[i + 1];
        for (const leaf of levelGroups[i]) proofs[leaf].push(right);
        for (const leaf of levelGroups[i + 1]) proofs[leaf].push(left);
        nextNodes.push(hashPair(left, right));
        nextGroups.push([...levelGroups[i], ...levelGroups[i + 1]]);
      }
    }

    levelNodes = nextNodes;
    levelGroups = nextGroups;
  }

  return { root: levelNodes[0], sortedLeaves, proofs };
}

export function verifySortedMerkleProof(
  leaf: Hex,
  proof: Hex[],
  expectedRoot: Hex
): boolean {
  let computed = leaf.toLowerCase() as Hex;
  for (const sibling of proof) {
    computed = hashPair(computed, sibling);
  }
  return computed === expectedRoot.toLowerCase();
}

export function signRootDigest(
  mlDsa: { sign: (sk: Uint8Array, msg: Uint8Array) => Uint8Array },
  sk: Uint8Array,
  rootBytes32: Hex
): { digest: Hex; sig: Uint8Array } {
  const digest = computeRootDigest(rootBytes32);
  const sig = mlDsa.sign(sk, hexToBytes(digest));
  return { digest, sig };
}
