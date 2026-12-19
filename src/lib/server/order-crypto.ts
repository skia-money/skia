/**
 * order-crypto.ts — REAL cryptographic core for the Skia commit/reveal protocol.
 *
 * Milestone: pre-testnet items 1+3+4. As of this file:
 *   - commitmentHash is REAL keccak256 over EVM abi.encodePacked semantics
 *     (addresses as 20 bytes, amounts as uint256 big-endian, nonce as bytes32,
 *     expiry as uint256 unix seconds) — no more sha256 simulation.
 *   - The quote carries a REAL EIP-712 (SwapERC20 v4 domain) maker signature
 *     produced by the relayer key. On the backed chain the domain is the
 *     DEPLOYED contract's, so the order verifies AND settles on-chain.
 *   - The only remaining simulation is settlement/balances on NON-backed
 *     chains (chain adapter covers the backed chain since item 4).
 *
 * KEY POLICY (four-role topology since Task 17): the relayer/maker key is
 * SKIA_RELAYER_KEY (aliases: SKIA_RELAYER_PRIVATE_KEY, RELAYER_PRIVATE_KEY).
 * The default is Anvil/Hardhat account #0 — a publicly known TEST key chosen
 * deliberately so no real funds can ever be at stake — and it is REFUSED on a
 * public settlement network (set SKIA_RELAYER_KEY before promoting).
 */
import { randomBytes } from "node:crypto";
import { hashTypedData, keccak256, encodePacked, verifyTypedData, zeroAddress, toHex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { AirSwapOrder, CHAINS, ChainId } from "@/lib/wallet-types";
import { settlementDomainFor } from "@/lib/server/chain/network";

/** Well-known Anvil/Hardhat account #0 — DEV/TESTNET ONLY, never holds real value. */
const DEV_RELAYER_PRIVATE_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

let cachedAccount: PrivateKeyAccount | null = null;

export function relayerAccount(): PrivateKeyAccount {
  if (!cachedAccount) {
    const key =
      process.env.SKIA_RELAYER_KEY ||
      process.env.SKIA_RELAYER_PRIVATE_KEY ||
      process.env.RELAYER_PRIVATE_KEY ||
      DEV_RELAYER_PRIVATE_KEY;
    if (
      key === DEV_RELAYER_PRIVATE_KEY &&
      (process.env.SKIA_EVM_NETWORK ?? "local-anvil") !== "local-anvil"
    ) {
      throw new Error(
        "REFUSING_DEV_RELAYER_ON_PUBLIC_NET: set SKIA_RELAYER_KEY (maker key) before running on a public settlement network."
      );
    }
    cachedAccount = privateKeyToAccount(key as `0x${string}`);
  }
  return cachedAccount;
}

export function relayerAddress(): string {
  return relayerAccount().address;
}

/** F-304 execution lane: true when the effective relayer key is the well-known
 *  Anvil/Hardhat dev key. The executor refuses fail-closed on a PUBLIC venue
 *  net under the dev key (mirrors the dev-key-on-public-net refusal above —
 *  that guard keys off the SETTLEMENT network setting, which does not cover
 *  the venue chain, so the executor checks the venue case itself). */
export function isDevRelayerKey(): boolean {
  const key =
    process.env.SKIA_RELAYER_KEY ||
    process.env.SKIA_RELAYER_PRIVATE_KEY ||
    process.env.RELAYER_PRIVATE_KEY ||
    DEV_RELAYER_PRIVATE_KEY;
  return key === DEV_RELAYER_PRIVATE_KEY;
}

/** The relayer's raw key (for callers that sign through other helpers). */
export function relayerPrivateKey(): string {
  relayerAccount(); // triggers the dev-key-on-public-net refusal
  const key =
    process.env.SKIA_RELAYER_KEY ||
    process.env.SKIA_RELAYER_PRIVATE_KEY ||
    process.env.RELAYER_PRIVATE_KEY ||
    DEV_RELAYER_PRIVATE_KEY;
  return key;
}

/** Typed error so routes can map straight into the contract Error taxonomy. */
export class OrderCryptoError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

/* ------------------------------------------------------------------ */
/* Commitment hash — keccak256(abi.encodePacked(...)), EVM-real        */
/* ------------------------------------------------------------------ */

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

function requireAddress(value: string, label: string): `0x${string}` {
  if (!ADDRESS_RE.test(value)) {
    throw new OrderCryptoError("INVALID_PARAM", `${label} must be a 0x-prefixed 20-byte address (symbol references must be resolved first).`);
  }
  return value as `0x${string}`;
}

/** uint256 ceiling (2^256 − 1) — EXPLICIT at the commitment layer (SP-05):
 *  the quote lane already guarantees post-conversion fit (strict toBaseUnits)
 *  and viem's encoder fails closed at signing; this check makes the bound
 *  explicit and diagnosable at the exact layer that hashes amounts. */
const MAX_UINT256 = (1n << 256n) - 1n;

function requireUint256(value: string, label: string): bigint {
  if (!/^\d+$/.test(value)) {
    throw new OrderCryptoError("INVALID_PARAM", `${label} must be a base-unit uint256 integer string (no decimals, no sign).`);
  }
  const v = BigInt(value);
  if (v > MAX_UINT256) {
    throw new OrderCryptoError(
      "INVALID_PARAM",
      `${label} exceeds uint256 (${value.length} digits > 78) — refusing fail-closed before any value moves (SP-05 post-conversion bounds).`
    );
  }
  return v;
}

/**
 * Canonical commit nonce: bytes32. Accepts 0x-prefixed or bare 64-hex input;
 * generates a fresh bytes32 when omitted.
 */
export function normalizeCommitNonce(input?: string): `0x${string}` {
  if (input === undefined || input === "") {
    return `0x${randomBytes(32).toString("hex")}` as `0x${string}`;
  }
  const bare = input.startsWith("0x") ? input.slice(2) : input;
  if (!/^[a-fA-F0-9]{64}$/.test(bare)) {
    throw new OrderCryptoError("INVALID_PARAM", "commitNonce must be a bytes32 value (64 hex characters).");
  }
  return `0x${bare.toLowerCase()}` as `0x${string}`;
}

/** Accepts an ISO date-time or a unix-seconds string; returns uint256 seconds. */
export function expiryToUint256(input: string): bigint {
  if (/^\d+$/.test(input)) return BigInt(input);
  const ms = Date.parse(input);
  if (Number.isNaN(ms)) {
    throw new OrderCryptoError("INVALID_PARAM", `commitmentExpiry is neither ISO date-time nor unix seconds: "${input}".`);
  }
  return BigInt(Math.floor(ms / 1000));
}

export interface CommitmentParts {
  signerWallet: string;
  signerToken: string;
  signerAmount: string;
  senderWallet: string;
  senderToken: string;
  senderAmount: string;
  commitNonce: string;
  commitmentExpiry: string;
}

/**
 * keccak256(abi.encodePacked(
 *   address signerWallet, address signerToken, uint256 signerAmount,
 *   address senderWallet, address senderToken, uint256 senderAmount,
 *   bytes32 commitNonce, uint256 commitmentExpiry ))
 *
 * Token/wallet inputs must be canonical addresses (resolve symbols upstream);
 * amounts are base-unit integer strings; expiry is ISO or unix seconds.
 * The SAME function backs POST /commitment-hash, commit-time verification,
 * and reveal-time recomputation.
 */
export function computeCommitmentHash(parts: CommitmentParts): `0x${string}` {
  const encoded = encodePacked(
    ["address", "address", "uint256", "address", "address", "uint256", "bytes32", "uint256"],
    [
      requireAddress(parts.signerWallet, "signerWallet"),
      requireAddress(parts.signerToken, "signerToken"),
      requireUint256(parts.signerAmount, "signerAmount"),
      requireAddress(parts.senderWallet, "senderWallet"),
      requireAddress(parts.senderToken, "senderToken"),
      requireUint256(parts.senderAmount, "senderAmount"),
      normalizeCommitNonce(parts.commitNonce),
      expiryToUint256(parts.commitmentExpiry),
    ]
  );
  return keccak256(encoded);
}

/* ------------------------------------------------------------------ */
/* EIP-712 — AirSwap SwapERC20 v4 domain, real maker signatures        */
/* ------------------------------------------------------------------ */

/**
 * SwapERC20 verifyingContract per chain.
 *
 * BACKED chain (testnet milestone: arbitrum): the domain is built from the
 * DEPLOYED SwapERC20 on the active network — verifyingContract comes from the
 * deployment registry and chainIdNumeric is the network's REAL id (31337 on
 * local-anvil, 421614 on arbitrum-sepolia), because signatures must verify on
 * the chain that actually settles via ecrecover.
 *
 * Non-backed chains: deterministic synthetic addresses + the app label's
 * numeric id (orders are verifiable off-chain; settlement there is still
 * simulated).
 */
function syntheticAddress(seed: string): `0x${string}` {
  const hash = keccak256(toHex(seed));
  return `0x${hash.slice(2, 42)}` as `0x${string}`;
}

const SWAP_ERC20_PLACEHOLDER: Record<string, `0x${string}`> = Object.fromEntries(
  Object.keys(CHAINS).map((chain) => [chain, syntheticAddress(`swaperc20-v4-${chain}`)])
) as Record<string, `0x${string}`>;

function swapErc20Domain(chainId: ChainId) {
  const settled = settlementDomainFor(chainId);
  if (settled) {
    return {
      name: "SwapERC20",
      version: "4",
      chainId: settled.chainIdNumeric,
      verifyingContract: settled.verifyingContract,
    } as const;
  }
  return {
    name: "SwapERC20",
    version: "4",
    chainId: CHAINS[chainId].chainIdNumeric,
    verifyingContract: SWAP_ERC20_PLACEHOLDER[chainId],
  } as const;
}

const SWAP_ERC20_TYPES = {
  Order: [
    { name: "nonce", type: "uint256" },
    { name: "expiry", type: "uint256" },
    { name: "protocolFee", type: "uint256" },
    { name: "signer", type: "Signer" },
    { name: "sender", type: "Sender" },
    { name: "affiliate", type: "Affiliate" },
  ],
  Signer: [
    { name: "wallet", type: "address" },
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  Sender: [
    { name: "wallet", type: "address" },
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  Affiliate: [
    { name: "wallet", type: "address" },
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
} as const;

export interface OrderCore {
  nonce: string; // uint256
  expiry: string; // uint256 unix seconds
  signerWallet: string;
  signerToken: string;
  signerAmount: string; // uint256 base units
  protocolFee: string; // uint256
  senderWallet: string;
  senderToken: string;
  senderAmount: string; // uint256 base units
}

function typedDataMessage(order: OrderCore) {
  return {
    nonce: BigInt(order.nonce),
    expiry: BigInt(order.expiry),
    protocolFee: BigInt(order.protocolFee),
    signer: {
      wallet: requireAddress(order.signerWallet, "signerWallet"),
      token: requireAddress(order.signerToken, "signerToken"),
      amount: BigInt(order.signerAmount),
    },
    sender: {
      wallet: requireAddress(order.senderWallet, "senderWallet"),
      token: requireAddress(order.senderToken, "senderToken"),
      amount: BigInt(order.senderAmount),
    },
    affiliate: { wallet: zeroAddress, token: zeroAddress, amount: BigInt(0) },
  };
}

/** Sign a full SwapERC20 order with the relayer key (EIP-712, signatureType 0). */
export async function signOrder(
  order: OrderCore,
  chainId: ChainId
): Promise<string> {
  const signature = await relayerAccount().signTypedData({
    domain: swapErc20Domain(chainId),
    types: SWAP_ERC20_TYPES,
    primaryType: "Order",
    message: typedDataMessage(order),
  });
  return signature;
}

/** The SwapERC20 v4 EIP-712 domain for an app chain (deployed contract when backed). */
export function orderDomain(chainId: ChainId) {
  return swapErc20Domain(chainId);
}

/** Sign a SwapERC20 order with ANY key (EIP-712, signatureType 0) — the DEBTOR
 *  signs payment Orders on the invoice lane (spec: the debtor is the only party
 *  that signs payment Orders); the relayer signs quote orders. */
export async function signOrderWith(
  privateKey: string,
  order: OrderCore,
  chainId: ChainId
): Promise<string> {
  const account = privateKeyToAccount(privateKey as `0x${string}`);
  return account.signTypedData({
    domain: swapErc20Domain(chainId),
    types: SWAP_ERC20_TYPES,
    primaryType: "Order",
    message: typedDataMessage(order),
  });
}

/** The order's EIP-712 digest — the orderDigest that binds attempt <-> commit
 *  (PaymentAttempt.orderDigest) and what the debtor's signature covers. */
export function orderDigest(order: OrderCore, chainId: ChainId): `0x${string}` {
  return hashTypedData({
    domain: swapErc20Domain(chainId),
    types: SWAP_ERC20_TYPES,
    primaryType: "Order",
    message: typedDataMessage(order),
  });
}

/**
 * Mint a complete, relayer-signed SwapERC20 order for a quote.
 *
 * senderWallet semantics (faithful to SwapERC20 v4):
 *  - known taker  -> order binds THAT taker (reveal must come from them);
 *  - unknown taker-> sender = zero address = permissionless maker order:
 *    the signature approves the TERMS, any authenticated taker may reveal.
 */
export async function buildSignedOrder(params: {
  chainId: ChainId;
  signerToken: string;
  signerAmount: string; // uint256 base units
  senderWallet: string;
  senderToken: string;
  senderAmount: string; // uint256 base units
  protocolFee: string;
  expirySeconds: number;
}): Promise<AirSwapOrder> {
  const core: OrderCore = {
    nonce: BigInt(`0x${randomBytes(32).toString("hex")}`).toString(),
    expiry: String(params.expirySeconds),
    signerWallet: relayerAddress(),
    signerToken: params.signerToken,
    signerAmount: params.signerAmount,
    protocolFee: params.protocolFee,
    senderWallet: params.senderWallet,
    senderToken: params.senderToken,
    senderAmount: params.senderAmount,
  };
  const signature = await signOrder(core, params.chainId);
  return { ...core, signature, signatureType: 0 };
}

/**
 * Verify a SwapERC20 EIP-712 maker signature.
 *
 * `signedSenderWallet` overrides the sender used in the signed message —
 * required when the maker signed a permissionless order (sender = zero
 * address) but the reveal order carries the real taker address.
 * Returns the signing address when valid, else null.
 */
export async function verifyOrderSignature(
  order: OrderCore & { signature: string },
  chainId: ChainId,
  opts?: { signedSenderWallet?: string }
): Promise<string | null> {
  if (!/^0x[a-fA-F0-9]{130}$/.test(order.signature)) return null;
  const message = typedDataMessage({
    ...order,
    senderWallet: opts?.signedSenderWallet ?? order.senderWallet,
  });
  try {
    const ok = await verifyTypedData({
      address: order.signerWallet as `0x${string}`,
      domain: swapErc20Domain(chainId),
      types: SWAP_ERC20_TYPES,
      primaryType: "Order",
      message,
      signature: order.signature as `0x${string}`,
    });
    return ok ? order.signerWallet : null;
  } catch {
    return null;
  }
}
