/**
 * scripts/lib/deterministic.ts — single source of truth for the deterministic
 * deployment pipeline (Step 2, Task 18).
 *
 * Everything canonical about the universal keyless proxy lives here so the
 * deploy script and the cross-chain proof script can never drift:
 *   - the proxy address (identical on every chain by construction)
 *   - the canonical pre-signed deployment transaction (broadcast ONLY where
 *     the proxy is missing)
 *   - fixed salt derivation from human-readable preimages
 *   - CREATE2 address math (via viem's getContractAddress)
 *
 * The raw transaction is NEVER trusted on faith: verifyProxyRawTx()
 * re-derives the one-time signer from the (v, r, s) and re-computes the
 * CREATE address from (signer, nonce). If either mismatches the well-known
 * constants, the pipeline aborts — provenance-free verification, same
 * discipline as our /reveal receipt checks.
 */
import {
  concatHex,
  getContractAddress,
  keccak256,
  parseTransaction,
  recoverAddress,
  toHex,
  toRlp,
  type Address,
} from "viem";

/* ------------------------------------------------------------------ */
/* Canonical constants                                                 */
/* ------------------------------------------------------------------ */

/**
 * Arachnid's deterministic-deployment-proxy — the universal keyless CREATE2
 * entry point, at the SAME address on every EVM chain (deployed by a one-time
 * keyless account, so no nonce/gas-price variance can move it).
 */
export const UNIVERSAL_PROXY_ADDRESS =
  "0x4e59b44847b379578588920cA78FbF26c0B4956C" as const;

/** The one-time keyless signer recovered from the fixed (v,r,s) below. */
export const UNIVERSAL_PROXY_SIGNER =
  "0x3fab184622dc19b6109349b94811493bf2a45362" as const;

/**
 * The canonical pre-signed deployment transaction (source: README
 * "Latest Outputs" of Arachnid/deterministic-deployment-proxy@master).
 * Legacy, pre-EIP-155: nonce 0, gasPrice 100 gwei, gas 100000,
 * v=27, r=s=0x2222…22. The one-time signer is DERIVED from the signature —
 * its private key is unknown (and irrelevant); the tx can be replayed on any
 * chain after funding 0x3fab…5362 with gas.
 */
export const UNIVERSAL_PROXY_RAW_TX =
  "0xf8a58085174876e800830186a08080b853604580600e600039806000f350fe7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf31ba02222222222222222222222222222222222222222222222222222222222222222a02222222222222222222222222222222222222222222222222222222222222222" as const;

export const PROXY_GAS_PRICE = 100_000_000_000n; // 100 gwei (fixed in the signed tx)
export const PROXY_GAS_LIMIT = 100_000n;

/**
 * Canonical eth-infinitism EntryPoint v0.7 singleton — the SAME address on
 * every major chain (pre-audited; Skia never deploys an EntryPoint). Verified
 * behaviorally on Arbitrum Sepolia: getUserOpHash matches the v0.7 math
 * byte-for-byte; handleOps/getNonce/getSenderAddress/stake manager present.
 */
export const CANONICAL_ENTRY_POINT_V7 = "0x0000000071727De22E5E9d8BAf0edAc6f37da032" as const;

/* ------------------------------------------------------------------ */
/* Fixed salts — human-readable preimages, keccak-derived              */
/* ------------------------------------------------------------------ */

export const SALT_PREIMAGES = {
  SkiaFactory: "skia.factory.v1",
  SwapERC20: "skia.swaperc20.v4.v1",
  MockUSDC: "skia.mockusdc.v1",
  MockDAI: "skia.mockdai.v1",
  // v2: SkiaAccount bytecode fix (EIP-191 prefix literal, not its keccak) —
  // the factory EMBEDS the account creationCode, so the artifact pin moved.
  // v3: SkiaAccount approve-guard mask fix (extract the right-aligned spender
  // address). The v2-generation guard failed CLOSED on every approval — funds
  // were never at risk, but session keys could not grant allowances; the
  // artifact pin moves so future accounts ship the fix.
  // v4: P0-3 session-key hardening (2026-11-15) — per-key maker allowlist +
  // per-token 24h outflow caps enforced in SkiaAccount.validateUserOp, and
  // the factory now injects the canonical relayer as the BOOT-default maker
  // (default-relayer posture). Account ctor gains an arg + factory ctor gains
  // defaultMaker → both creationCodes move → new pin. v3-generation accounts
  // remain on-chain (immutable by design) and must be re-provisioned/migrated
  // to receive the fix — see the gameplan repin-wave entry.
  SkiaAccountFactory: "skia.accountfactory.v4",
  // v2: on-chain sponsorship policy hook (ISponsorPolicy) added — Qwen/Copilot
  // review hardening; the old v1 paymaster stays on-chain (deposit migrates).
  SkiaPaymaster: "skia.paymaster.v2",
  SkiaPaymasterPolicy: "skia.paymasterpolicy.v1",
} as const;

export type SaltName = keyof typeof SALT_PREIMAGES;

/** salt(name) = keccak256(bytes(preimage)) — stable forever. */
export function saltFor(name: SaltName): `0x${string}` {
  return keccak256(toHex(SALT_PREIMAGES[name]));
}

/* ------------------------------------------------------------------ */
/* Address math                                                        */
/* ------------------------------------------------------------------ */

/** CREATE2: keccak256(0xff ++ factory ++ salt ++ initCodeHash)[12:]. */
export function create2Address(
  factory: string,
  salt: `0x${string}`,
  initCodeHash: `0x${string}`
): Address {
  return getContractAddress({
    opcode: "CREATE2",
    from: factory as Address,
    salt,
    bytecodeHash: initCodeHash,
  });
}

/** CREATE: keccak256(rlp([sender, nonce]))[12:]. */
export function createAddress(from: string, nonce: bigint): Address {
  return getContractAddress({ opcode: "CREATE", from: from as Address, nonce });
}

export interface ProxyTxProof {
  initCode: `0x${string}`;
  runtimeCode: `0x${string}`;
  nonce: bigint;
  gasPrice: bigint;
  gas: bigint;
  signer: Address;
  createdAddress: Address;
}

/**
 * Mathematically verify the embedded raw transaction:
 *   1. parse it (must be a creation tx: `to` == null)
 *   2. re-derive the signer from the fixed (v, r, s) over the unsigned RLP
 *   3. re-derive the created address from (signer, nonce)
 * Throws on ANY mismatch with the well-known constants.
 */
export async function verifyProxyRawTx(): Promise<ProxyTxProof> {
  const parsed = parseTransaction(UNIVERSAL_PROXY_RAW_TX);
  if (parsed.to != null) {
    throw new Error("proxy raw tx is not a creation transaction (`to` != null)");
  }
  if (parsed.gasPrice !== PROXY_GAS_PRICE || parsed.gas !== PROXY_GAS_LIMIT) {
    throw new Error(
      `proxy raw tx params drifted: gasPrice ${parsed.gasPrice} gas ${parsed.gas}`
    );
  }

  // Pre-EIP-155 unsigned payload: rlp([nonce, gasPrice, gas, to, value, data]).
  // Built manually (integers as minimal big-endian byte strings; empty byte
  // string for nonce=0 / creation `to` / value=0) — serializer-independent.
  const unsigned = toRlp([
    "0x", // nonce = 0 → RLP empty byte string
    toHex(parsed.gasPrice), // 0x174876e800 (100 gwei)
    toHex(parsed.gas), // 0x0186a0 (100000)
    "0x", // to: empty → contract creation
    "0x", // value = 0 → RLP empty byte string
    parsed.data as `0x${string}`, // the proxy init code
  ]);
  const hash = keccak256(unsigned);

  const r = parsed.r as `0x${string}`;
  const s = parsed.s as `0x${string}`;
  const vByte = parsed.v === 27n ? "0x1b" : parsed.v === 28n ? "0x1c" : null;
  if (!vByte) throw new Error(`unexpected v in proxy raw tx: ${parsed.v}`);
  const signature = concatHex([r, s, vByte as `0x${string}`]);

  const pubkeyRecovered = await recoverAddress({ hash, signature });
  const signerWithPrefix = pubkeyRecovered;
  const createdAddress = createAddress(signerWithPrefix, parsed.nonce);

  if (signerWithPrefix.toLowerCase() !== UNIVERSAL_PROXY_SIGNER.toLowerCase()) {
    throw new Error(
      `proxy tx signer mismatch: derived ${signerWithPrefix}, expected ${UNIVERSAL_PROXY_SIGNER}`
    );
  }
  if (createdAddress.toLowerCase() !== UNIVERSAL_PROXY_ADDRESS.toLowerCase()) {
    throw new Error(
      `proxy tx created-address mismatch: derived ${createdAddress}, expected ${UNIVERSAL_PROXY_ADDRESS}`
    );
  }

  // The runtime code is the initCode minus its fixed 14-byte deploy prefix
  // (PUSH1 len DUP1 PUSH1 offset PUSH1 0 CODECOPY PUSH1 0 RETURN).
  const initCode = parsed.data as `0x${string}`;
  const runtimeCode = `0x${initCode.slice(2 + 28)}` as `0x${string}`;

  return {
    initCode,
    runtimeCode,
    nonce: parsed.nonce,
    gasPrice: parsed.gasPrice,
    gas: parsed.gas,
    signer: signerWithPrefix,
    createdAddress,
  };
}
