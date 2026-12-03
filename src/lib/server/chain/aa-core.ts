/**
 * chain/aa-core.ts — shared ERC-4337 v0.7 wire types + EntryPoint ABI.
 *
 * Extracted so the business logic (smart-account.ts) and the bundler layer
 * (bundler.ts) can share ONE definition without circular imports. The struct
 * component order MUST stay byte-identical to PackedUserOperation v0.7 — the
 * canonical EntryPoint unpacks positionally.
 */

/** v0.7 PackedUserOperation component order (positional ABI). */
export const USER_OP_COMPONENTS = [
  { name: "sender", type: "address" },
  { name: "nonce", type: "uint256" },
  { name: "initCode", type: "bytes" },
  { name: "callData", type: "bytes" },
  { name: "accountGasLimits", type: "bytes32" },
  { name: "preVerificationGas", type: "uint256" },
  { name: "gasFees", type: "bytes32" },
  { name: "paymasterAndData", type: "bytes" },
  { name: "signature", type: "bytes" },
] as const;

/** JS-side shape of a packed userOp (matches USER_OP_COMPONENTS by name). */
export interface PackedUserOp {
  sender: `0x${string}`;
  nonce: bigint;
  initCode: `0x${string}`;
  callData: `0x${string}`;
  accountGasLimits: `0x${string}`;
  preVerificationGas: bigint;
  gasFees: `0x${string}`;
  paymasterAndData: `0x${string}`;
  signature: `0x${string}`;
}

/** Subset of the canonical EntryPoint v0.7 ABI that Skia calls/parses. */
export const ENTRY_POINT_ABI = [
  {
    name: "handleOps",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "ops", type: "tuple[]", components: USER_OP_COMPONENTS },
      { name: "beneficiary", type: "address" },
    ],
    outputs: [],
  },
  {
    name: "getUserOpHash",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "userOp", type: "tuple", components: USER_OP_COMPONENTS }],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    name: "getNonce",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "sender", type: "address" },
      { name: "key", type: "uint192" },
    ],
    outputs: [{ name: "nonce", type: "uint256" }],
  },
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "UserOperationEvent",
    type: "event",
    anonymous: false,
    inputs: [
      { name: "userOpHash", type: "bytes32", indexed: true },
      { name: "sender", type: "address", indexed: true },
      { name: "paymaster", type: "address", indexed: true },
      { name: "nonce", type: "uint256", indexed: false },
      { name: "success", type: "bool", indexed: false },
      { name: "actualGasCost", type: "uint256", indexed: false },
      { name: "actualGasUsed", type: "uint256", indexed: false },
    ],
  },
  {
    name: "UserOperationRevertReason",
    type: "event",
    anonymous: false,
    inputs: [
      { name: "userOpHash", type: "bytes32", indexed: true },
      { name: "sender", type: "address", indexed: true },
      { name: "nonce", type: "uint256", indexed: false },
      { name: "revertReason", type: "bytes", indexed: false },
    ],
  },
] as const;
