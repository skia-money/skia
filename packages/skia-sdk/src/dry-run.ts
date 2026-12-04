/**
 * dry-run.ts — client-side settlement preflight: the filed SDK `dryRun` helper
 * (docs/ops/kimi-round3-triage.md §3, operator-approved 2026-11-19).
 *
 * WHY IT EXISTS
 * -------------
 * The deployed SwapERC20 has NO check() preflight view (AirSwap v4 parity is
 * filed as a CV-1-bundle forward contract). Until it ships, the ONLY way to
 * learn why a settlement will fail is to burn a transaction on the revert —
 * and the worst revert, UNAUTHORIZED, is overloaded THREE ways (bad signature
 * / wrong msg.sender / missing authorization link), which is exactly the
 * failure that cost the round-2/round-3 testers a full session ("protocol is
 * relayer-locked" — it was the hash-construction trap + an unset link).
 *
 * dryRunOrder() runs, in order, ALL of:
 *   1. STRUCTURAL checks (no RPC): expiry vs local clock, sender/entry-point
 *      shape, self-swap, zero addresses/amounts, fee cap, signature length.
 *   2. DIGEST SELF-CHECK (2 eth_calls): the nested encodeType digest computed
 *      locally vs the deployed hashOrderCore (0x322e6d1a) / hashOrder
 *      (0x8c51e6d0) getters — the signing-trap detector from
 *      docs/settlement-interface-reference.md §3 — plus a LOCAL ecrecover of
 *      the maker signature against the digest.
 *   3. NONCE check (1 eth_call): nonceUsed(taker, nonce) — the burn is
 *      CALLER-keyed today (taker-keyed bitmap, CV-1 re-key pending).
 *   4. SIMULATION (1 eth_call): swap()/swapAnySender() with `from` = caller.
 *      String reverts (Error(string), selector 0x08c379a0) are decoded and
 *      mapped through the published revert taxonomy
 *      (docs/settlement-interface-reference.md §6) into taxonomy-shaped
 *      results {code, when, retryable, guidance}. Custom-error selectors are
 *      surfaced raw rather than guessed.
 *
 * The simulation is a pure eth_call — it moves nothing, costs nothing, and
 * is safe to run before every reveal. `ok === true` means: structurally
 * valid, digest matches the deployed contract, signature recovers to the
 * signer, nonce fresh, and the simulated settlement completed without
 * revert. It does NOT prove approvals/balances at execution time (checked
 * inside the simulation) nor that the order survives until broadcast —
 * always re-run immediately before spending gas.
 *
 * UNAUTHORIZED guidance encodes the 3-way overload diagnosis IN ORDER
 * (digest → caller identity → authorization links) and names the CV-1
 * forward-contract split (SIGNATURE_INVALID / SENDER_MISMATCH /
 * SIGNER_NOT_AUTHORIZED) so agents can code against those names once.
 */

import {
  concat,
  encodeAbiParameters,
  encodeFunctionData,
  hexToBytes,
  hexToSignature,
  isAddress,
  keccak256,
  recoverAddress,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import type { AirSwapOrder } from "./types";

/** ---------------- The canonical deployment (CONTRACT-5) ---------------- */

/** SwapERC20 — identical on all seven canonical testnets (CREATE2 deterministic). */
export const SWAP_ERC20_ADDRESS = "0xe5Ee89fA4b3Ea79937a69609EC93Cd3b83E24bAc" as const;

export const ORDER_TYPEHASH = "0x2584b14efb84ff98f311d24edc9a461a1279e0833f15224f978b28bc0b18ba75" as const;
export const SIGNER_TYPEHASH = "0x1989a997174f4815024130298b473f9fca68be843e86fa16000c859c692db789" as const;
export const SENDER_TYPEHASH = "0xd4c475f490aa8c6695c23129b62e43f4ff7bd0e8a6ec9c4604456e4bdfa1e7b1" as const;
export const AFFILIATE_TYPEHASH = "0x396093ac69cb7543bca5866ca056f5516f50657e03c4e51fb851d443bf7a72be" as const;

/** FEE_DIVISOR / MAX_PROTOCOL_FEE (SwapERC20.sol constants). */
export const FEE_DIVISOR = 10_000n;
export const MAX_PROTOCOL_FEE = 1000n;

/** Deployed digest getters (docs/settlement-interface-reference.md §3). */
export const HASH_ORDER_SELECTOR = "0x8c51e6d0" as const;
export const HASH_ORDER_CORE_SELECTOR = "0x322e6d1a" as const;

/** ---------------- Canonical RPC defaults (deployment registries) ----------------
 *
 * Mirrors deployments/<network>.json. Overrides: SKIA_EVM_RPC_<UPPER_SNAKE>
 * (same convention as the server's network.ts) or an explicit rpcUrl arg.
 * Mantle defaults to the documented drpc override — the official RPC caps
 * estimate allowance (error 18003), which some provider paths trip.
 */
export const DRY_RUN_RPC_DEFAULTS: Readonly<Record<number, string>> = {
  11155111: "https://ethereum-sepolia-rpc.publicnode.com", // ethereum-sepolia
  421614: "https://sepolia-rollup.arbitrum.io/rpc", // arbitrum-sepolia
  84532: "https://sepolia.base.org", // base-sepolia
  46630: "https://rpc.testnet.chain.robinhood.com", // robinhood-testnet
  5003: "https://mantle-sepolia.drpc.org", // mantle-sepolia
  763373: "https://rpc-gel-sepolia.inkonchain.com", // ink-sepolia
  1952: "https://testrpc.xlayer.tech/terigon", // xlayer-testnet
  1301: "https://sepolia.unichain.org", // unichain-sepolia
};

export const DRY_RUN_CHAIN_LABELS: Readonly<Record<number, string>> = {
  11155111: "ethereum-sepolia",
  421614: "arbitrum-sepolia",
  84532: "base-sepolia",
  46630: "robinhood-testnet",
  5003: "mantle-sepolia",
  763373: "ink-sepolia",
  1952: "xlayer-testnet",
  1301: "unichain-sepolia",
};

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function envRpcOverride(chainId: number): string | null {
  const label = DRY_RUN_CHAIN_LABELS[chainId];
  if (!label) return null;
  const key = `SKIA_EVM_RPC_${label.replace(/-/g, "_").toUpperCase()}`;
  return process.env[key] ?? null;
}

/** ---------------- EIP-712 digest (the NESTED encodeType — §3) ---------------- */

const DOMAIN_TYPEHASH = keccak256(stringToHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"));

/** Full canonical encodeType (primary first, referenced structs alphabetical). */
export const ORDER_ENCODE_TYPE =
  "Order(uint256 nonce,uint256 expiry,uint256 protocolFee,Signer signer,Sender sender,Affiliate affiliate)Affiliate(address wallet,address token,uint256 amount)Sender(address wallet,address token,uint256 amount)Signer(address wallet,address token,uint256 amount)";

/** The TRAP value: keccak of the primary-only string. Never sign with it. */
export const PRIMARY_ONLY_TYPEHASH = keccak256(stringToHex("Order(uint256 nonce,uint256 expiry,uint256 protocolFee,Signer signer,Sender sender,Affiliate affiliate)"));

export interface OrderStruct {
  nonce: bigint;
  expiry: bigint;
  protocolFee: bigint;
  signer: { wallet: Address; token: Address; amount: bigint };
  sender: { wallet: Address; token: Address; amount: bigint };
  affiliate: { wallet: Address; token: Address; amount: bigint };
}

/** Map the 11-field wire order onto the SwapERC20.Order struct (zero affiliate). */
export function orderStructFromWire(order: AirSwapOrder): OrderStruct {
  return {
    nonce: BigInt(order.nonce),
    expiry: BigInt(order.expiry),
    protocolFee: BigInt(order.protocolFee),
    signer: { wallet: order.signerWallet as Address, token: order.signerToken as Address, amount: BigInt(order.signerAmount) },
    sender: { wallet: order.senderWallet as Address, token: order.senderToken as Address, amount: BigInt(order.senderAmount) },
    affiliate: { wallet: ZERO_ADDRESS as Address, token: ZERO_ADDRESS as Address, amount: 0n },
  };
}

/**
 * Compute the full EIP-712 digest EXACTLY as the deployed contract does
 * (nested encodeType; domain against the LIVE chain id — see §2 divergence).
 * Cross-check the result against the on-chain hashOrder/hashOrderCore getters
 * before trusting any local signing stack.
 */
export function buildOrderDigest(order: OrderStruct, chainId: number): { digest: Hex; coreHash: Hex; domainSeparator: Hex } {
  const domainSeparator = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
      ],
      [
        DOMAIN_TYPEHASH,
        keccak256(stringToHex("SwapERC20")),
        keccak256(stringToHex("4")),
        BigInt(chainId),
        SWAP_ERC20_ADDRESS,
      ]
    )
  );
  const hashParty = (typehash: string, p: { wallet: Address; token: Address; amount: bigint }) =>
    keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "address" }, { type: "address" }, { type: "uint256" }], [typehash as Hex, p.wallet, p.token, p.amount]));
  const coreHash = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
      ],
      [
        ORDER_TYPEHASH,
        order.nonce,
        order.expiry,
        order.protocolFee,
        hashParty(SIGNER_TYPEHASH, order.signer),
        hashParty(SENDER_TYPEHASH, order.sender),
        hashParty(AFFILIATE_TYPEHASH, order.affiliate),
      ]
    )
  );
  const digest = keccak256(concat([hexToBytes("0x1901"), hexToBytes(domainSeparator), hexToBytes(coreHash)]));
  return { digest, coreHash, domainSeparator };
}

/** ---------------- ABI fragments (shapes from docs/abi/SwapERC20.json) ---------------- */

const PARTY_COMPONENTS = [
  { name: "wallet", type: "address" },
  { name: "token", type: "address" },
  { name: "amount", type: "uint256" },
] as const;

const SWAP_INPUTS = [
  { name: "nonce", type: "uint256" },
  { name: "expiry", type: "uint256" },
  { name: "protocolFee", type: "uint256" },
  { name: "signer", type: "tuple", components: PARTY_COMPONENTS },
  { name: "sender", type: "tuple", components: PARTY_COMPONENTS },
  { name: "affiliate", type: "tuple", components: PARTY_COMPONENTS },
  { name: "signature", type: "bytes" },
] as const;

const ORDER_TUPLE_INPUT = [
  {
    name: "order",
    type: "tuple",
    components: [
      { name: "nonce", type: "uint256" },
      { name: "expiry", type: "uint256" },
      { name: "protocolFee", type: "uint256" },
      { name: "signer", type: "tuple", components: PARTY_COMPONENTS },
      { name: "sender", type: "tuple", components: PARTY_COMPONENTS },
      { name: "affiliate", type: "tuple", components: PARTY_COMPONENTS },
    ],
  },
] as const;

function swapCalldata(entryPoint: "swap" | "swapAnySender", order: AirSwapOrder, struct: OrderStruct, signature: Hex): Hex {
  return encodeFunctionData({
    abi: [{ name: entryPoint, type: "function", inputs: SWAP_INPUTS, outputs: [], stateMutability: "payable" }],
    functionName: entryPoint,
    args: [struct.nonce, struct.expiry, struct.protocolFee, struct.signer, struct.sender, struct.affiliate, signature],
  });
}

const digestGetterAbi = [
  { name: "hashOrder", type: "function", inputs: ORDER_TUPLE_INPUT, outputs: [{ type: "bytes32" }], stateMutability: "view" },
  { name: "hashOrderCore", type: "function", inputs: ORDER_TUPLE_INPUT, outputs: [{ type: "bytes32" }], stateMutability: "pure" },
] as const;

const nonceUsedAbi = [
  { name: "nonceUsed", type: "function", inputs: [{ name: "taker", type: "address" }, { name: "nonce", type: "uint256" }], outputs: [{ type: "bool" }], stateMutability: "view" },
] as const;

/** ---------------- Raw JSON-RPC eth_call (full control over revert data) ---------------- */

interface EthCallOk {
  ok: true;
  data: string;
}
interface EthCallRevert {
  ok: false;
  revertData: string | null;
  error: string;
}

async function ethCall(rpcUrl: string, to: string, data: string, from: string | null, timeoutMs = 20_000): Promise<EthCallOk | EthCallRevert> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const tx: Record<string, string> = { to, data };
    if (from) tx.from = from;
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [tx, "latest"] }),
      signal: controller.signal,
    });
    const json = (await res.json()) as { result?: string; error?: { message?: string; data?: string } };
    if (json.result !== undefined) return { ok: true, data: json.result };
    return { ok: false, revertData: json.error?.data ?? null, error: json.error?.message ?? `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, revertData: null, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** ---------------- Revert taxonomy (docs/settlement-interface-reference.md §6) ---------------- */

export interface MappedRevert {
  code: string;
  when: string;
  retryable: boolean;
  guidance: string;
  source: "contract-revert" | "erc20-revert" | "custom-error" | "undecoded";
}

const UNAUTHORIZED_GUIDANCE =
  "UNAUTHORIZED is overloaded on the deployed contract (three different failures). Self-diagnose IN ORDER: " +
  "(1) digest construction — the deployed ORDER_TYPEHASH is the NESTED OrderERC20 typehash; hashing it over 12 flat scalars " +
  "or using the primary-only encodeType produces a digest the contract rejects here (run dryRunOrder's digest self-check: " +
  "hashOrderCore 0x322e6d1a / hashOrder 0x8c51e6d0); (2) caller identity — swap() must be called by the bound senderWallet " +
  "or a party the signer authorized (check msg.sender vs sender.wallet); (3) authorization links — the signer must have " +
  "authorized the submitter via authorizeSender/authorizeSigner (public double-mappings, SetAuthorizations events). " +
  "swapAnySender() needs NO authorization link (caller is the taker). A distinct-revert split (SIGNATURE_INVALID / " +
  "SENDER_MISMATCH / SIGNER_NOT_AUTHORIZED) is a filed CV-1 forward contract — code against those names once. " +
  "NOTE (empirical, 2026-11-19 probe): the deployed contract pulls the SIGNER leg (transferFrom of signerAmount + fee) " +
  "BEFORE the caller-authorization gate — an unapproved signer surfaces the token-side revert (TOKEN_ALLOWANCE / TOKEN_BALANCE), " +
  "not UNAUTHORIZED. A token-side revert does NOT imply the authorization links are fine; it implies approval/balance state " +
  "blocked settlement earlier. Re-run dryRunOrder after fixing approvals.";

const CONTRACT_REVERT_MAP: Record<string, { when: string; retryable: boolean; guidance: string }> = {
  INVALID_FEE_WALLET: {
    when: "The contract's feeWallet is unset — misconfiguration, never a caller problem.",
    retryable: false,
    guidance: "Report it. Do not retry; the deployment is broken.",
  },
  UNAUTHORIZED: {
    when: "One of THREE failures: bad/malformed signature (incl. the hash-construction trap), wrong msg.sender, or a missing authorization link.",
    retryable: false,
    guidance: UNAUTHORIZED_GUIDANCE,
  },
  REENTRANCY: {
    when: "Reentrancy guard fired — the call re-entered settlement.",
    retryable: false,
    guidance: "Never call settlement from inside a token-transfer hook. Remove the reentrant path and re-run dryRunOrder.",
  },
  INVALID_SENDER: {
    when: "swap() was given a zero-address senderWallet — sender-bound settlement requires a bound taker.",
    retryable: false,
    guidance: "Set senderWallet to the taker, or use swapAnySender() for a permissionless (sender = 0x0) maker order.",
  },
  SENDER_NOT_NULL: {
    when: "swapAnySender() was given a NON-zero senderWallet — permissionless settlement requires sender = 0x0.",
    retryable: false,
    guidance: "Zero the senderWallet in the order (and re-sign), or use swap() with the bound taker.",
  },
  EXPIRY_PASSED: {
    when: "The order's expiry is behind the block timestamp.",
    retryable: true,
    guidance: "Re-quote / re-sign with a fresh expiry, then re-run dryRunOrder. Never broadcast an expired order.",
  },
  INVALID_SIGNATURE: {
    when: "Malformed signature (length, EIP-2 s-value bound, or recovery failure).",
    retryable: false,
    guidance: "Re-sign the NESTED digest (see UNAUTHORIZED step 1) with the signerWallet key; signatureType 0, 65 bytes r||s||v.",
  },
  INVALID_SIGNER: {
    when: "Zero-address signerWallet.",
    retryable: false,
    guidance: "The maker (signer) must be a real address.",
  },
  INVALID_TOKEN: {
    when: "Zero-address token in the signer or sender leg.",
    retryable: false,
    guidance: "Resolve token symbols to real contract addresses on the settlement chain before signing.",
  },
  INVALID_AMOUNT: {
    when: "Zero amount in the signer or sender leg.",
    retryable: false,
    guidance: "Both legs must move a non-zero amount.",
  },
  SELF_SWAP: {
    when: "signer.wallet == taker — both legs of the trade are the same wallet.",
    retryable: false,
    guidance: "A maker and taker must differ. For probes, use a second wallet.",
  },
  INVALID_FEE: {
    when: "protocolFee exceeds MAX_PROTOCOL_FEE (1000 = 10%).",
    retryable: false,
    guidance: "Re-sign with a fee <= 1000 bps.",
  },
  NONCE_ALREADY_USED: {
    when: "The nonce bit is burned under the CALLER's bitmap (taker-keyed bitmap; CV-1 re-key to signerWallet pending).",
    retryable: true,
    guidance: "Take a fresh maker order (new nonce). One signed permissionless quote is fillable once PER DISTINCT TAKER.",
  },
};

function decodeStringRevert(revertData: string): string | null {
  // Error(string) selector 0x08c379a0 + ABI-encoded string.
  if (!revertData || revertData === "0x" || !revertData.startsWith("0x08c379a0")) return null;
  try {
    return decodeAbiString(revertData);
  } catch {
    return null;
  }
}

function decodeAbiString(data: string): string | null {
  // Minimal ABI string decode: offset(32) + length(32) + bytes, all after the selector.
  const body = data.slice(10); // strip 0x + 4-byte selector
  if (body.length < 128) return null;
  const lengthHex = body.slice(64, 128);
  const length = Number(BigInt("0x" + lengthHex));
  if (length <= 0 || body.length < 128 + length * 2) return null;
  const raw = body.slice(128, 128 + length * 2);
  let out = "";
  for (let i = 0; i < raw.length; i += 2) out += String.fromCharCode(parseInt(raw.slice(i, i + 2), 16));
  return out;
}

function mapRevert(revertData: string | null, rpcError: string): MappedRevert {
  const reason = revertData ? decodeStringRevert(revertData) : null;
  if (reason && CONTRACT_REVERT_MAP[reason]) {
    const m = CONTRACT_REVERT_MAP[reason];
    return { code: reason, when: m.when, retryable: m.retryable, guidance: m.guidance, source: "contract-revert" };
  }
  if (reason) {
    // Token-side reverts BUBBLE through settlement before/alongside the
    // contract's own gates (empirically: the signer-leg pull runs before the
    // caller-authorization gate — see UNAUTHORIZED guidance note). They are
    // documented by the approval checklist (docs/settlement-interface-
    // reference.md §10.5), not invented here.
    const r = reason.toLowerCase();
    if (r.includes("allowance")) {
      return {
        code: "TOKEN_ALLOWANCE",
        when: `Token-side revert bubbled through settlement: "${reason}" — the signer's allowance to SwapERC20 does not cover signerAmount + feeAmount (signer leg is pulled before the caller-authorization gate).`,
        retryable: true,
        guidance:
          "Approval checklist (docs/settlement-interface-reference.md §10.5): the SIGNER must approve SwapERC20 for signerAmount + feeAmount (fee-on-signer, charged on top), and the TAKER must approve for senderAmount. Fix approvals, then re-run dryRunOrder. This revert does NOT tell you whether the caller-authorization gate would also pass — re-check after approvals.",
        source: "erc20-revert",
      };
    }
    if (r.includes("balance")) {
      return {
        code: "TOKEN_BALANCE",
        when: `Token-side revert bubbled through settlement: "${reason}" — insufficient token balance on the signer or taker leg.`,
        retryable: true,
        guidance:
          "Fund the short leg (signer needs signerAmount + fee of signerToken; taker needs senderAmount of senderToken), then re-run dryRunOrder. Balance state is checked at SIMULATION time only — re-run immediately before broadcast.",
        source: "erc20-revert",
      };
    }
    if (r.includes("transfer") || r.includes("approve")) {
      return {
        code: "TOKEN_TRANSFER_FAILED",
        when: `Token-side revert bubbled through settlement: "${reason}".`,
        retryable: true,
        guidance: "Inspect the token contract's transfer/approve requirements (fee-on-transfer tokens, hooked tokens, pausable tokens). Mechanics matter — see the registry mechanics filter. Then re-run dryRunOrder.",
        source: "erc20-revert",
      };
    }
    return {
      code: "UNKNOWN_REVERT",
      when: `Contract reverted with an unmapped string reason: "${reason}".`,
      retryable: false,
      guidance: `The revert taxonomy lives in docs/settlement-interface-reference.md §6. "${reason}" is not in it — treat as a contract-surface change and report it.`,
      source: "contract-revert",
    };
  }
  if (revertData && revertData.length >= 10) {
    return {
      code: "CUSTOM_ERROR",
      when: `Contract reverted with a custom-error selector ${revertData.slice(0, 10)} (no Error(string) payload).`,
      retryable: false,
      guidance: "Decode the selector against the pinned ABI (docs/abi/SwapERC20.json). A selector outside it means the call surface changed — report it.",
      source: "custom-error",
    };
  }
  return {
    code: "UNDECODED_REVERT",
    when: `eth_call failed without revert data: ${rpcError}`,
    retryable: true,
    guidance: "Usually transport/RPC-level (rate limit, chain reorg, unsupported method). Retry on another RPC, then re-run dryRunOrder.",
    source: "undecoded",
  };
}

/** ---------------- Result types ---------------- */

export interface DryRunCheck {
  code: string;
  message: string;
  guidance?: string;
}

export interface DryRunDigestCheck {
  localDigest: Hex;
  localCoreHash: Hex;
  onChainCoreHash: string | null;
  onChainFullHash: string | null;
  coreMatches: boolean | null;
  fullMatches: boolean | null;
  signerRecovered: string | null;
  recoveredAddressMatchesSigner: boolean | null;
  encodeType: string;
}

export interface DryRunNonceCheck {
  taker: string;
  nonceUsed: boolean | null;
  note: string;
}

export interface DryRunSimulation {
  ok: boolean;
  skipped: boolean;
  skipReason?: string;
  revert?: MappedRevert;
}

export interface DryRunResult {
  ok: boolean;
  chainId: number;
  chainLabel: string | null;
  rpcUrl: string;
  entryPoint: "swap" | "swapAnySender";
  caller: string;
  takerForNonceBitmap: string;
  localChecks: DryRunCheck[];
  digest: DryRunDigestCheck;
  nonce: DryRunNonceCheck;
  simulation: DryRunSimulation;
  headerNote: string;
}

export interface DryRunOrderParams {
  /** REAL EIP-155 id of the settlement chain (deployment plane — e.g. 421614 arbitrum-sepolia). */
  chainId: number;
  /** Wire order — the exact 11-field signed AirSwapOrder. */
  order: AirSwapOrder;
  /** Default "swap". swapAnySender requires senderWallet == 0x0 and takes the CALLER as taker. */
  entryPoint?: "swap" | "swapAnySender";
  /**
   * msg.sender for the simulated call. Defaults to senderWallet for swap() —
   * REQUIRED effectively for swapAnySender() (the caller IS the taker);
   * falls back to senderWallet only when it is zeroed.
   */
  callerAddress?: string;
  /** RPC endpoint; defaults to the canonical table (SKIA_EVM_RPC_<KEY> honored). */
  rpcUrl?: string;
}

const HEADER_NOTE =
  "Preflight only — a pure eth_call against the deployed SwapERC20; nothing moves. Re-run immediately before broadcasting. " +
  "Until the on-chain check() view ships (CV-1 forward contract), this helper is the structured preflight.";

/** ---------------- The helper ---------------- */

export async function dryRunOrder(params: DryRunOrderParams): Promise<DryRunResult> {
  const { chainId, order } = params;
  const entryPoint = params.entryPoint ?? "swap";
  const rpcUrl = params.rpcUrl ?? envRpcOverride(chainId) ?? DRY_RUN_RPC_DEFAULTS[chainId] ?? "";
  if (!rpcUrl) throw new Error(`No RPC default for chainId ${chainId} — pass rpcUrl explicitly.`);
  const label = DRY_RUN_CHAIN_LABELS[chainId] ?? null;

  const caller = (params.callerAddress ?? order.senderWallet ?? "").toLowerCase();
  // The nonce bitmap is keyed on the CALLER today (taker-keyed; CV-1 re-key pending).
  const takerForNonceBitmap = caller;

  const localChecks: DryRunCheck[] = [];

  // ---- 1) structural checks (no RPC) ----
  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const expiry = BigInt(order.expiry);
  if (expiry <= nowSec) {
    localChecks.push({
      code: "EXPIRY_PASSED",
      message: `Order expiry ${order.expiry} is at or behind the local clock (${nowSec}).`,
      guidance: CONTRACT_REVERT_MAP.EXPIRY_PASSED.guidance,
    });
  }
  if (entryPoint === "swap" && order.senderWallet.toLowerCase() === ZERO_ADDRESS) {
    localChecks.push({
      code: "INVALID_SENDER",
      message: "entryPoint swap() with a zero-address senderWallet.",
      guidance: CONTRACT_REVERT_MAP.INVALID_SENDER.guidance,
    });
  }
  if (entryPoint === "swapAnySender" && order.senderWallet.toLowerCase() !== ZERO_ADDRESS) {
    localChecks.push({
      code: "SENDER_NOT_NULL",
      message: "entryPoint swapAnySender() with a non-zero senderWallet.",
      guidance: CONTRACT_REVERT_MAP.SENDER_NOT_NULL.guidance,
    });
  }
  if (order.signerWallet.toLowerCase() === caller) {
    localChecks.push({
      code: "SELF_SWAP",
      message: "signerWallet equals the taker/caller — both legs are the same wallet.",
      guidance: CONTRACT_REVERT_MAP.SELF_SWAP.guidance,
    });
  }
  if (order.signerWallet.toLowerCase() === ZERO_ADDRESS) localChecks.push({ code: "INVALID_SIGNER", message: "Zero-address signerWallet.", guidance: CONTRACT_REVERT_MAP.INVALID_SIGNER.guidance });
  if (order.signerToken.toLowerCase() === ZERO_ADDRESS || order.senderToken.toLowerCase() === ZERO_ADDRESS)
    localChecks.push({ code: "INVALID_TOKEN", message: "Zero-address token in the signer or sender leg.", guidance: CONTRACT_REVERT_MAP.INVALID_TOKEN.guidance });
  if (BigInt(order.signerAmount) === 0n || BigInt(order.senderAmount) === 0n)
    localChecks.push({ code: "INVALID_AMOUNT", message: "Zero amount in the signer or sender leg.", guidance: CONTRACT_REVERT_MAP.INVALID_AMOUNT.guidance });
  if (BigInt(order.protocolFee) > MAX_PROTOCOL_FEE)
    localChecks.push({ code: "INVALID_FEE", message: `protocolFee ${order.protocolFee} exceeds MAX_PROTOCOL_FEE (1000 bps).`, guidance: CONTRACT_REVERT_MAP.INVALID_FEE.guidance });
  if (!isAddress(order.signerWallet) || !isAddress(order.signerToken) || !isAddress(order.senderToken) || !isAddress(order.senderWallet) || !isAddress(caller))
    throw new Error("dryRunOrder: order carries a malformed address — fix the order before preflight.");
  if (!/^0x[0-9a-fA-F]+$/.test(order.signature)) throw new Error("dryRunOrder: signature must be a 0x-prefixed hex string.");
  const sigBytes = hexToBytes(order.signature as Hex);
  if (sigBytes.length !== 65)
    localChecks.push({ code: "INVALID_SIGNATURE", message: `Signature is ${sigBytes.length} bytes; the contract expects 65 (r||s||v, signatureType 0).`, guidance: CONTRACT_REVERT_MAP.INVALID_SIGNATURE.guidance });

  // ---- 2) digest self-check (the signing-trap detector) ----
  const struct = orderStructFromWire(order);
  const { digest, coreHash } = buildOrderDigest(struct, chainId);

  const coreRes = await ethCall(rpcUrl, SWAP_ERC20_ADDRESS, encodeFunctionData({ abi: digestGetterAbi, functionName: "hashOrderCore", args: [struct] }), null);
  const fullRes = await ethCall(rpcUrl, SWAP_ERC20_ADDRESS, encodeFunctionData({ abi: digestGetterAbi, functionName: "hashOrder", args: [struct] }), null);
  const onChainCoreHash = coreRes.ok ? coreRes.data : null;
  const onChainFullHash = fullRes.ok ? fullRes.data : null;
  const coreMatches = onChainCoreHash ? onChainCoreHash.toLowerCase() === coreHash.toLowerCase() : null;
  const fullMatches = onChainFullHash ? onChainFullHash.toLowerCase() === digest.toLowerCase() : null;

  let signerRecovered: string | null = null;
  let recoveredAddressMatchesSigner: boolean | null = null;
  if (sigBytes.length === 65) {
    try {
      const { r, s, v } = hexToSignature(order.signature as Hex);
      const vNum = Number(v);
      const yParity = vNum === 27 || vNum === 28 ? vNum - 27 : vNum; // accept both 27/28 and 0/1 encodings
      signerRecovered = await recoverAddress({ hash: digest, signature: { r, s, yParity } });
      recoveredAddressMatchesSigner = signerRecovered.toLowerCase() === order.signerWallet.toLowerCase();
    } catch {
      signerRecovered = null;
      recoveredAddressMatchesSigner = false;
    }
    if (recoveredAddressMatchesSigner === false) {
      localChecks.push({
        code: "SIGNATURE_INVALID_LOCAL",
        message: `Local ecrecover over the nested digest recovers ${signerRecovered ?? "<recovery failed>"}, not signerWallet ${order.signerWallet}.`,
        guidance:
          "The signature does not bind this order under the SwapERC20 domain (name SwapERC20, version 4, chainId " +
          `${chainId}, verifyingContract ${SWAP_ERC20_ADDRESS}). Re-sign the digest produced by buildOrderDigest — ` +
          "NEVER hash the deployed typehash VALUE over the flat fields (the round-2 trap).",
      });
    }
  }
  if (coreMatches === false) {
    localChecks.push({
      code: "DIGEST_MISMATCH_CORE",
      message: "Local hashOrderCore does NOT match the deployed getter — the encodeType construction is wrong.",
      guidance:
        "Build the digest with the NESTED encodeType (ORDER_TYPEHASH = keccak over the FULL encodeType = 0x2584b14e…ba75, " +
        "referenced structs alphabetical). A match here with a full-digest mismatch would mean the domain is wrong. " +
        "Reference: docs/settlement-interface-reference.md §3.",
    });
  } else if (fullMatches === false) {
    localChecks.push({
      code: "DIGEST_MISMATCH_DOMAIN",
      message: "Core hash matches but the full digest does not — the DOMAIN is wrong (chainId / name / version / verifyingContract).",
      guidance: `Domain must be {name: "SwapERC20", version: "4", chainId: ${chainId} (LIVE id), verifyingContract: ${SWAP_ERC20_ADDRESS}}. Do not cache separators across forks.`,
    });
  }

  // ---- 3) nonce check (caller-keyed bitmap) ----
  const nonceRes = await ethCall(
    rpcUrl,
    SWAP_ERC20_ADDRESS,
    encodeFunctionData({ abi: nonceUsedAbi, functionName: "nonceUsed", args: [caller as Address, BigInt(order.nonce)] }),
    null
  );
  const nonceUsed = nonceRes.ok ? BigInt(nonceRes.data) === 1n : null;
  if (nonceUsed === true) {
    localChecks.push({
      code: "NONCE_ALREADY_USED",
      message: `Nonce ${order.nonce} is already burned under ${caller}'s bitmap.`,
      guidance: CONTRACT_REVERT_MAP.NONCE_ALREADY_USED.guidance,
    });
  }

  // ---- 4) simulation (skipped when local checks already failed) ----
  let simulation: DryRunSimulation;
  if (localChecks.length > 0) {
    simulation = {
      ok: false,
      skipped: true,
      skipReason: "Structural/digest/nonce checks failed — fix those first; the simulated revert would only restate them.",
    };
  } else {
    const res = await ethCall(rpcUrl, SWAP_ERC20_ADDRESS, swapCalldata(entryPoint, order, struct, order.signature as Hex), caller, 30_000);
    simulation = res.ok ? { ok: true, skipped: false } : { ok: false, skipped: false, revert: mapRevert(res.revertData, res.error) };
  }

  const ok = localChecks.length === 0 && simulation.ok;

  return {
    ok,
    chainId,
    chainLabel: label,
    rpcUrl,
    entryPoint,
    caller,
    takerForNonceBitmap,
    localChecks,
    digest: {
      localDigest: digest,
      localCoreHash: coreHash,
      onChainCoreHash,
      onChainFullHash,
      coreMatches,
      fullMatches,
      signerRecovered,
      recoveredAddressMatchesSigner,
      encodeType: ORDER_ENCODE_TYPE,
    },
    nonce: {
      taker: takerForNonceBitmap,
      nonceUsed,
      note: "nonceBitmap is CALLER-keyed (taker-keyed bitmap; CV-1 re-key to signerWallet is the frozen mainnet gate). For swap() from an authorized third party, the SUBMITTER burns, not the bound sender.",
    },
    simulation,
    headerNote: HEADER_NOTE,
  };
}
