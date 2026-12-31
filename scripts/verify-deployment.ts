/**
 * verify-deployment.ts — Skia on-chain smoke verification (the real-deal test).
 *
 * Proves, against a deployed registry (deployments/<network>.json):
 *   1.  chainId matches the registry
 *   2.  on-chain domainSeparator() == viem-computed EIP-712 domain for
 *       {name "SwapERC20", version "4", chainId, verifyingContract}  <-- THE
 *       cross-check that app signatures (order-crypto.ts) bind to this contract
 *   3.  on-chain hashOrder(order) == independently computed typed-data digest
 *       (typehashes match byte-for-byte)
 *   4.  token metadata (venue tokens on mainnet, faucet mocks on testnet)
 *   5.  REAL maker->taker swap: EIP-712 sign (app's exact types) -> approve ->
 *       swap() -> mined receipt with a real txHash
 *   6.  exact balance deltas incl. protocol fee charged to the signer on top
 *   7.  nonce burned (nonceUsed == true); replay reverts NONCE_ALREADY_USED
 *   8.  permissionless path: zero-address-sender order -> swapAnySender()
 *   9.  swapAnySender on a sender-BOUND order reverts SENDER_NOT_NULL
 *   10. tampered signature reverts
 *   11. expired order reverts EXPIRY_PASSED
 *
 * Networks:
 *   --network local-anvil       (default) signer = anvil #0, taker = anvil #1
 *   --network arbitrum-sepolia  signer = funded deployer key, taker =
 *                               SKIA_TESTNET_TAKER_PRIVATE_KEY (if absent,
 *                               runs view-only checks 1-4 and skips swaps)
 *   --network unichain-sepolia  1301 registry (faucet mocks); same key
 *                               posture as arbitrum-sepolia
 *   --network unichain-mainnet  130 registry — mock-free BY DESIGN (SP-07
 *                               gate b): READ-ONLY verifier bound to the REAL
 *                               venue tokens (Circle USDC / OP-stack WETH);
 *                               checks 1-4 + the feeWallet lane run, checks
 *                               5-11 (swaps) belong to the Step-4 desk-run
 *                               lane, not this script
 *
 * Usage: bun scripts/verify-deployment.ts [--network arbitrum-sepolia]
 */
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  http,
  keccak256,
  toHex,
  zeroAddress,
  type Chain,
} from "viem";
import { arbitrumSepolia } from "viem/chains";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

/* ------------------------------------------------------------------ */
/* The app's EXACT EIP-712 types (mirrored from order-crypto.ts)       */
/* ------------------------------------------------------------------ */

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

const DOMAIN_TYPEHASH = keccak256(
  toHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")
);
const SIGNER_TYPEHASH = keccak256(toHex("Signer(address wallet,address token,uint256 amount)"));
const SENDER_TYPEHASH = keccak256(toHex("Sender(address wallet,address token,uint256 amount)"));
const AFFILIATE_TYPEHASH = keccak256(toHex("Affiliate(address wallet,address token,uint256 amount)"));
const ORDER_TYPEHASH = keccak256(
  toHex(
    "Order(uint256 nonce,uint256 expiry,uint256 protocolFee,Signer signer,Sender sender,Affiliate affiliate)" +
      "Affiliate(address wallet,address token,uint256 amount)" +
      "Sender(address wallet,address token,uint256 amount)" +
      "Signer(address wallet,address token,uint256 amount)"
  )
);

/** Independent EIP-712 domain separator (no contract involvement). */
function computeDomainSeparator(chainId: number, verifyingContract: `0x${string}`): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [
        DOMAIN_TYPEHASH,
        keccak256(toHex("SwapERC20")),
        keccak256(toHex("4")),
        BigInt(chainId),
        verifyingContract,
      ]
    )
  );
}

/** Independent full EIP-712 order digest (no contract involvement). */
function computeOrderDigest(
  domainSep: `0x${string}`,
  order: {
    nonce: bigint;
    expiry: bigint;
    protocolFee: bigint;
    signer: { wallet: string; token: string; amount: bigint };
    sender: { wallet: string; token: string; amount: bigint };
    affiliate: { wallet: string; token: string; amount: bigint };
  }
): `0x${string}` {
  const hashPart = (typehash: `0x${string}`, wallet: string, token: string, amount: bigint) =>
    keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "address" }, { type: "address" }, { type: "uint256" }],
        [typehash, wallet as `0x${string}`, token as `0x${string}`, amount]
      )
    );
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
        hashPart(SIGNER_TYPEHASH, order.signer.wallet, order.signer.token, order.signer.amount),
        hashPart(SENDER_TYPEHASH, order.sender.wallet, order.sender.token, order.sender.amount),
        hashPart(AFFILIATE_TYPEHASH, order.affiliate.wallet, order.affiliate.token, order.affiliate.amount),
      ]
    )
  );
  return keccak256(encodePacked(["bytes", "bytes32", "bytes32"], [toHex("\x19\x01"), domainSep, coreHash]));
}

/* ------------------------------------------------------------------ */
/* Harness                                                             */
/* ------------------------------------------------------------------ */

const DEV_ANVIL_KEY_0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const DEV_ANVIL_KEY_1 = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

const NETWORKS = {
  "local-anvil": {
    chainId: 31337,
    rpc: process.env.SKIA_LOCAL_RPC_URL ?? "http://127.0.0.1:8545",
    chain: defineChain({
      id: 31337,
      name: "local-anvil",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_LOCAL_RPC_URL ?? "http://127.0.0.1:8545"] } },
    }) satisfies Chain,
  },
  "arbitrum-sepolia": {
    chainId: 421614,
    rpc: process.env.SKIA_TESTNET_RPC_URL ?? "https://sepolia-rollup.arbitrum.io/rpc",
    chain: arbitrumSepolia satisfies Chain,
  },
  "unichain-sepolia": {
    chainId: 1301,
    rpc: process.env.SKIA_UNICHAIN_SEPOLIA_RPC_URL ?? "https://sepolia.unichain.org",
    chain: defineChain({
      id: 1301,
      name: "unichain-sepolia",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_UNICHAIN_SEPOLIA_RPC_URL ?? "https://sepolia.unichain.org"] } },
    }) satisfies Chain,
  },
  "unichain-mainnet": {
    chainId: 130,
    rpc: process.env.SKIA_MAINNET_RPC_URL ?? "https://mainnet.unichain.org",
    chain: defineChain({
      id: 130,
      name: "unichain-mainnet",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_MAINNET_RPC_URL ?? "https://mainnet.unichain.org"] } },
    }) satisfies Chain,
  },
  "xlayer-testnet": {
    chainId: 1952,
    rpc: process.env.SKIA_EVM_RPC_XLAYER_TESTNET ?? "https://testrpc.xlayer.tech/terigon",
    chain: defineChain({
      id: 1952,
      name: "X Layer Testnet",
      nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
      rpcUrls: { default: { http: [process.env.SKIA_EVM_RPC_XLAYER_TESTNET ?? "https://testrpc.xlayer.tech/terigon"] } },
      testnet: true,
    }) satisfies Chain,
  },
} as const;

type NetworkName = keyof typeof NETWORKS;
function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const networkName = (argValue("--network") ?? "local-anvil") as NetworkName;
const net = NETWORKS[networkName];

const ROOT = resolve(import.meta.dir, "..");
const registryPath = `${ROOT}/deployments/${networkName}.json`;
if (!existsSync(registryPath)) {
  console.error(`Missing registry ${registryPath}. Run: bun scripts/deploy-contracts.ts --network ${networkName}`);
  process.exit(1);
}
type Registry = {
  network: string;
  chainId: number;
  // Mainnet-classified registries are mock-free BY DESIGN (SP-07 gate b):
  // SwapERC20 is the only guaranteed entry; the mock lanes are optional.
  contracts: { SwapERC20: { address: string; txHash: string } } & Partial<
    Record<"MockUSDC" | "MockDAI", { address: string; txHash: string }>
  >;
};
const registry: Registry = JSON.parse(await readFile(registryPath, "utf8"));

// On mainnet the verifier binds to the REAL venue tokens instead of the
// testnet faucet mocks: Circle native USDC + the OP-stack WETH9 predeploy,
// both identity-verified on-chain by the SP-07 probe (P5: symbol/decimals/
// name read FROM the contracts). Reading registry.contracts.MockUSDC.address
// against the mock-free mainnet registry was a tooling bug, not a deployment
// problem — the deploy script's own gates verified the deployment.
const MAINNET_VENUE_TOKENS = {
  USDC: "0x078D782b760474a361dDA0AF3839290b0EF57AD6",
  WETH: "0x4200000000000000000000000000000000000006",
} as const;
const isMainnet = registry.network.includes("mainnet");
const SWAP = registry.contracts.SwapERC20.address as `0x${string}`;
const USDC = (isMainnet ? MAINNET_VENUE_TOKENS.USDC : registry.contracts.MockUSDC?.address) as `0x${string}`;
const DAI = (isMainnet ? MAINNET_VENUE_TOKENS.WETH : registry.contracts.MockDAI?.address) as `0x${string}`;
if (!USDC || !DAI) {
  console.error(
    `Registry ${registryPath} carries no token entries and is not mainnet-classified — no token lane to verify. Run the deploy script for this network first.`
  );
  process.exit(1);
}

const swapArt = JSON.parse(await readFile(`${ROOT}/contracts/out/SwapERC20.sol/SwapERC20.json`, "utf8"));
const mockArt = JSON.parse(await readFile(`${ROOT}/contracts/out/MockERC20.sol/MockERC20.json`, "utf8"));
const SWAP_ABI = swapArt.abi as any;
const TOKEN_ABI = mockArt.abi as any;

const publicClient = createPublicClient({ chain: net.chain, transport: http(net.rpc) });

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passed++;
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/** staticCall an on-chain function and expect a revert containing `needle`. */
async function expectRevert(params: {
  account: `0x${string}`;
  functionName: string;
  args: unknown[];
  needle: string;
  label: string;
}) {
  try {
    await publicClient.call({
      account: params.account,
      to: SWAP,
      data: encodeFunctionData({
        abi: SWAP_ABI,
        functionName: params.functionName,
        args: params.args as never,
      }),
    });
    check(params.label, false, "expected revert but call succeeded");
  } catch (err) {
    const text = String((err as Error)?.message ?? err) + String((err as { cause?: Error })?.cause?.message ?? "");
    check(params.label, text.includes(params.needle), `revert contained "${params.needle}"`);
  }
}

const readBalance = (token: `0x${string}`, who: `0x${string}`) =>
  publicClient.readContract({ address: token, abi: TOKEN_ABI, functionName: "balanceOf", args: [who] }) as Promise<bigint>;

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  console.log(`\n=== Skia deployment verification — ${networkName} ===`);
  console.log(`SwapERC20 ${SWAP}\n`);

  // 1. chainId
  const chainId = await publicClient.getChainId();
  check("chainId matches registry", chainId === registry.chainId && chainId === net.chainId, `${chainId}`);

  // 2. domain separator cross-check
  const onChainDomainSep = (await publicClient.readContract({
    address: SWAP,
    abi: SWAP_ABI,
    functionName: "domainSeparator",
  })) as `0x${string}`;
  const expectedDomainSep = computeDomainSeparator(chainId, SWAP);
  check(
    "domainSeparator() == EIP-712 domain {SwapERC20, 4, chainId, verifyingContract}",
    onChainDomainSep === expectedDomainSep,
    `${onChainDomainSep}`
  );

  // 3. typehash cross-check (string constants)
  const onChainOrderTypehash = (await publicClient.readContract({
    address: SWAP,
    abi: SWAP_ABI,
    functionName: "ORDER_TYPEHASH",
  })) as `0x${string}`;
  check("ORDER_TYPEHASH matches app typehash", onChainOrderTypehash === ORDER_TYPEHASH, `${onChainOrderTypehash.slice(0, 18)}…`);

  // 4. token metadata + faucet
  const usdcSymbol = (await publicClient.readContract({ address: USDC, abi: TOKEN_ABI, functionName: "symbol" })) as string;
  const usdcDecimals = (await publicClient.readContract({ address: USDC, abi: TOKEN_ABI, functionName: "decimals" })) as number;
  const daiSymbol = (await publicClient.readContract({ address: DAI, abi: TOKEN_ABI, functionName: "symbol" })) as string;
  const daiDecimals = (await publicClient.readContract({ address: DAI, abi: TOKEN_ABI, functionName: "decimals" })) as number;
  if (isMainnet) {
    check("venue USDC metadata (Circle native, 6)", usdcSymbol === "USDC" && usdcDecimals === 6, `${usdcSymbol}/${usdcDecimals} @ ${USDC}`);
    check("venue WETH metadata (OP-stack predeploy, 18)", daiSymbol === "WETH" && daiDecimals === 18, `${daiSymbol}/${daiDecimals} @ ${DAI}`);

    // Mainnet stays READ-ONLY: feeWallet is the TREASURY from construction
    // (ctor arg — no setFeeWallet lane to exercise, owner is the SkiaFactory),
    // and the real swap proof is the Step-4 desk-run lane with MG1-8 evidence,
    // not this script.
    const feeWalletMainnet = (await publicClient.readContract({
      address: SWAP,
      abi: SWAP_ABI,
      functionName: "feeWallet",
    })) as `0x${string}`;
    check(
      "feeWallet wired at construction (treasury lane, non-zero)",
      feeWalletMainnet !== zeroAddress,
      `${feeWalletMainnet}`
    );
    console.log("\n(mainnet — verifier is view-only by design: checks 5-11 belong to the Step-4 desk-run lane)");
    report();
    return;
  }
  check("MockUSDC metadata", usdcSymbol === "USDC" && usdcDecimals === 6, `${usdcSymbol}/${usdcDecimals}`);
  check("MockDAI metadata", daiSymbol === "DAI" && daiDecimals === 18, `${daiSymbol}/${daiDecimals}`);

  // Accounts
  let signer: PrivateKeyAccount;
  let taker: PrivateKeyAccount | null = null;
  if (networkName === "local-anvil") {
    signer = privateKeyToAccount(DEV_ANVIL_KEY_0);
    taker = privateKeyToAccount(DEV_ANVIL_KEY_1);
  } else {
    const signerKey =
      process.env.SKIA_DEPLOYER_KEY ??
      process.env.SKIA_DEPLOYER_PRIVATE_KEY ??
      process.env.SKIA_RELAYER_KEY ??
      process.env.RELAYER_PRIVATE_KEY;
    if (!signerKey) {
      console.log("\n(no signer key — view-only verification done; skipping swap checks 5-11)");
      report();
      return;
    }
    signer = privateKeyToAccount(signerKey as `0x${string}`);
    const takerKey = process.env.SKIA_TESTNET_TAKER_PRIVATE_KEY;
    if (takerKey) taker = privateKeyToAccount(takerKey as `0x${string}`);
  }

  const signerClient = createWalletClient({ account: signer, chain: net.chain, transport: http(net.rpc) });

  // Fee observability: when feeWallet == signer the protocol fee nets out of
  // the signer's delta, so point it at a dedicated observer first (legacy
  // single-key posture; signer == owner so the call is authorized). With the
  // DETERMINISTIC deployment (Task 18) feeWallet is the TREASURY from
  // construction — already a distinct lane, and owner is the SkiaFactory, so
  // no setFeeWallet is needed (or possible from the EOA directly).
  const currentFeeWallet = (await publicClient.readContract({
    address: SWAP,
    abi: SWAP_ABI,
    functionName: "feeWallet",
  })) as `0x${string}`;
  if (currentFeeWallet.toLowerCase() === signer.address.toLowerCase()) {
    const FEE_RECIPIENT = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"; // anvil #2 / testnet observer
    const setFeeTx = await signerClient.writeContract({
      address: SWAP,
      abi: SWAP_ABI,
      functionName: "setFeeWallet",
      args: [FEE_RECIPIENT as `0x${string}`],
    });
    await publicClient.waitForTransactionReceipt({ hash: setFeeTx });
  } else {
    console.log(
      `(feeWallet ${currentFeeWallet} ≠ signer — TREASURY fee lane pre-wired by constructor; skipping setFeeWallet)`
    );
  }

  // Faucet both sides
  for (const who of [signer, taker].filter(Boolean) as PrivateKeyAccount[]) {
    const wc = createWalletClient({ account: who, chain: net.chain, transport: http(net.rpc) });
    for (const token of [USDC, DAI]) {
      const hash = await wc.writeContract({ address: token, abi: TOKEN_ABI, functionName: "faucet" });
      await publicClient.waitForTransactionReceipt({ hash });
    }
  }
  const signerUsdc0 = await readBalance(USDC, signer.address);
  const signerDai0 = await readBalance(DAI, signer.address);
  console.log(`\nsigner (maker/relayer): ${signer.address} — ${signerDai0} DAI wei, ${signerUsdc0} USDC wei`);
  if (taker) console.log(`taker:                  ${taker.address}`);

  if (!taker) {
    console.log("\n(no taker key — skipping swap checks 5-11)");
    report();
    return;
  }
  const takerClient = createWalletClient({ account: taker, chain: net.chain, transport: http(net.rpc) });

  /* --- 5/6/7. Real sender-bound swap: relayer sells 10 DAI for 5 USDC @ 7 bps --- */
  const nonce = BigInt(`0x${crypto.getRandomValues(new Uint8Array(32)).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "")}`);
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 600);
  const protocolFee = 7n; // bps
  const signerAmount = 10n * 10n ** 18n; // 10 DAI
  const senderAmount = 5n * 10n ** 6n; // 5 USDC
  const feeAmount = (signerAmount * protocolFee) / 10000n; // 0.007 DAI

  const order = {
    nonce,
    expiry,
    protocolFee,
    signer: { wallet: signer.address, token: DAI, amount: signerAmount },
    sender: { wallet: taker.address, token: USDC, amount: senderAmount },
    affiliate: { wallet: zeroAddress, token: zeroAddress, amount: 0n },
  };

  // 3b. on-chain hashOrder == independent digest
  const onChainOrderHash = (await publicClient.readContract({
    address: SWAP,
    abi: SWAP_ABI,
    functionName: "hashOrder",
    args: [order],
  })) as `0x${string}`;
  const independentDigest = computeOrderDigest(expectedDomainSep, order);
  check("hashOrder(order) == independent typed-data digest", onChainOrderHash === independentDigest, `${onChainOrderHash.slice(0, 18)}…`);

  const signature = await signer.signTypedData({
    domain: { name: "SwapERC20", version: "4", chainId, verifyingContract: SWAP },
    types: SWAP_ERC20_TYPES,
    primaryType: "Order",
    message: {
      nonce,
      expiry,
      protocolFee,
      signer: order.signer,
      sender: order.sender,
      affiliate: order.affiliate,
    },
  });

  // Approvals: signer approves SwapERC20 to pull DAI (+fee); taker approves for USDC.
  const maxUint = 2n ** 256n - 1n;
  const approveDaiTx = await signerClient.writeContract({ address: DAI, abi: TOKEN_ABI, functionName: "approve", args: [SWAP, maxUint] });
  await publicClient.waitForTransactionReceipt({ hash: approveDaiTx });
  const approveUsdcTx = await takerClient.writeContract({ address: USDC, abi: TOKEN_ABI, functionName: "approve", args: [SWAP, maxUint] });
  await publicClient.waitForTransactionReceipt({ hash: approveUsdcTx });

  // Pre-swap snapshots for exact deltas
  const takerDai0 = await readBalance(DAI, taker.address);
  const takerUsdc0 = await readBalance(USDC, taker.address);
  const feeWallet = (await publicClient.readContract({ address: SWAP, abi: SWAP_ABI, functionName: "feeWallet" })) as `0x${string}`;
  const feeWalletDai0 = await readBalance(DAI, feeWallet);

  const swapCall = {
    nonce,
    expiry,
    protocolFee,
    signer: order.signer,
    sender: order.sender,
    affiliate: order.affiliate,
    signature,
  };

  const swapTx = await takerClient.writeContract({
    address: SWAP,
    abi: SWAP_ABI,
    functionName: "swap",
    args: [swapCall.nonce, swapCall.expiry, swapCall.protocolFee, swapCall.signer, swapCall.sender, swapCall.affiliate, swapCall.signature],
  });
  const swapReceipt = await publicClient.waitForTransactionReceipt({ hash: swapTx });
  check("swap() mined successfully", swapReceipt.status === "success", `tx ${swapTx}`);

  const signerDai1 = await readBalance(DAI, signer.address);
  const signerUsdc1 = await readBalance(USDC, signer.address);
  const takerDai1 = await readBalance(DAI, taker.address);
  const takerUsdc1 = await readBalance(USDC, taker.address);
  const feeWalletDai1 = await readBalance(DAI, feeWallet);
  // Fee-aware: with feeWallet == signer the fee nets out of their delta;
  // here feeWallet is a dedicated observer address (set above), so strict.
  const feeBackToSigner = feeWallet.toLowerCase() === signer.address.toLowerCase();
  const deltasOk =
    (feeBackToSigner || feeWalletDai1 - feeWalletDai0 === feeAmount) &&
    signerDai0 - signerDai1 === signerAmount + (feeBackToSigner ? 0n : feeAmount) &&
    takerDai1 - takerDai0 === signerAmount &&
    takerUsdc0 - takerUsdc1 === senderAmount &&
    signerUsdc1 - signerUsdc0 === senderAmount;
  check(
    "balance deltas exact (feeWallet +0.007 DAI; signer -10 DAI net; taker +10 DAI & -5 USDC)",
    deltasOk,
    `fee ${feeAmount}; dSignerDai=${signerDai0 - signerDai1}; dTakerDai=${takerDai1 - takerDai0}; dTakerUsdc=${takerUsdc0 - takerUsdc1}; dSignerUsdc=${signerUsdc1 - signerUsdc0}; dFeeWalletDai=${feeWalletDai1 - feeWalletDai0}`
  );

  // 7. nonce burned + replay
  const used = (await publicClient.readContract({
    address: SWAP,
    abi: SWAP_ABI,
    functionName: "nonceUsed",
    args: [taker.address, nonce],
  })) as boolean;
  check("nonceUsed(taker, nonce) == true", used === true);
  await expectRevert({
    account: taker.address,
    functionName: "swap",
    args: [swapCall.nonce, swapCall.expiry, swapCall.protocolFee, swapCall.signer, swapCall.sender, swapCall.affiliate, swapCall.signature],
    needle: "NONCE_ALREADY_USED",
    label: "replay of the same order reverts NONCE_ALREADY_USED",
  });

  /* --- 8/9. Permissionless path (zero-address sender) --- */
  const nonce2 = nonce + 1n;
  const openOrder = {
    nonce: nonce2,
    expiry,
    protocolFee,
    signer: { wallet: signer.address, token: DAI, amount: 10n ** 18n }, // 1 DAI
    sender: { wallet: zeroAddress, token: USDC, amount: 10n ** 6n }, // 1 USDC
    affiliate: { wallet: zeroAddress, token: zeroAddress, amount: 0n },
  };
  const openSig = await signer.signTypedData({
    domain: { name: "SwapERC20", version: "4", chainId, verifyingContract: SWAP },
    types: SWAP_ERC20_TYPES,
    primaryType: "Order",
    message: openOrder,
  });
  const openTx = await takerClient.writeContract({
    address: SWAP,
    abi: SWAP_ABI,
    functionName: "swapAnySender",
    args: [openOrder.nonce, openOrder.expiry, openOrder.protocolFee, openOrder.signer, openOrder.sender, openOrder.affiliate, openSig],
  });
  const openReceipt = await publicClient.waitForTransactionReceipt({ hash: openTx });
  check("swapAnySender() (zero-address sender) mined successfully", openReceipt.status === "success", `tx ${openTx}`);

  // 9. swapAnySender on a sender-BOUND order must revert
  await expectRevert({
    account: taker.address,
    functionName: "swapAnySender",
    args: [nonce, expiry, protocolFee, order.signer, order.sender, order.affiliate, signature],
    needle: "SENDER_NOT_NULL",
    label: "swapAnySender on sender-bound order reverts SENDER_NOT_NULL",
  });

  /* --- 10/11. Negative paths --- */
  const tampered = (signature.slice(0, 100) + (signature[100] === "f" ? "0" : "f") + signature.slice(101)) as `0x${string}`;
  await expectRevert({
    account: taker.address,
    functionName: "swap",
    args: [nonce + 5n, expiry, protocolFee, order.signer, order.sender, order.affiliate, tampered],
    needle: "UNAUTHORIZED",
    label: "tampered signature reverts (UNAUTHORIZED/INVALID_SIGNATURE)",
  });
  await expectRevert({
    account: taker.address,
    functionName: "swap",
    args: [nonce + 6n, BigInt(Math.floor(Date.now() / 1000) - 100), protocolFee, order.signer, order.sender, order.affiliate, signature],
    needle: "EXPIRY_PASSED",
    label: "expired order reverts EXPIRY_PASSED",
  });

  report();
}

function report() {
  console.log(`\n=== ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
  console.log("ALL CHECKS PASSED — settlement layer is real.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\nVERIFICATION CRASHED:", err);
    process.exit(1);
  });
