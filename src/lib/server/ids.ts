import { createHash, randomBytes } from "node:crypto";

export function randomHex(byteLength: number): string {
  return randomBytes(byteLength).toString("hex");
}

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

export function randomAddress(): string {
  return `0x${randomBytes(20).toString("hex")}`;
}

export function fakeTxHash(): string {
  return `0x${randomBytes(32).toString("hex")}`;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/*
 * NOTE: the commit/reveal commitment hash is REAL keccak256 over EVM-encoded
 * preimage bytes — see src/lib/server/order-crypto.ts (computeCommitmentHash).
 * The helpers below are unrelated (ids, digests for non-protocol purposes).
 */
