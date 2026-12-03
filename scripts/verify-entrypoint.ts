/**
 * verify-entrypoint.ts — behavioral verification of the CANONICAL EntryPoint
 * v0.7 singleton on any target chain (Bucket 1 conformance, Phase A).
 *
 * SKIA NEVER DEPLOYS AN ENTRYPOINT. The stack binds to the universally-deployed
 * eth-infinitism v0.7 singleton at 0x0000000071727De22E5E9d8BAf0edAc6f37da032.
 * Presence is not trust: this probe proves BEHAVIOR — the EntryPoint's live
 * getUserOpHash must match our UserOperationLib math byte-for-byte, and the
 * nonce manager must answer. A malicious/incorrect EP at the canonical address
 * would break every signature in the stack; this probe is what makes binding
 * to it safe.
 *
 * Checks per network:
 *   1. eth_chainId == expected
 *   2. EP code exists and is nonzero
 *   3. EP code hash is reported (cross-chain equality is asserted by the
 *      conformance runner against other chains' pins)
 *   4. getUserOpHash(synthetic packed UserOperation) == locally computed v0.7
 *      math: keccak(abi.encode(sender, nonce, keccak(initCode), keccak(callData),
 *      accountGasLimits, preVerificationGas, gasFees, keccak(paymasterAndData)))
 *      then keccak(abi.encodePacked(hash, address(EP), chainId))
 *   5. getNonce(random sender, 0) == 0 (nonce manager live)
 *
 * Networks are self-contained here (registry-free) — this probe runs BEFORE
 * any Skia deployment exists on the target chain.
 *
 * Usage: bun scripts/verify-entrypoint.ts [--network base-sepolia]
 * Exit: 0 = all PASS, 1 = any FAIL.
 */
import {
  createPublicClient,
  encodeFunctionData,
  encodeAbiParameters,
  encodePacked,
  http,
  keccak256,
  pad,
  toHex,
  type Chain,
} from "viem";
import { defineChain } from "viem";
import { CANONICAL_ENTRY_POINT_V7 } from "./lib/deterministic";

/* ------------------------------------------------------------------ */
/* Self-contained network table (no registry required pre-deployment)  */
/* ------------------------------------------------------------------ */

const NETWORKS: Record<string, { chainId: number; rpc: string; explorer: string | null }> = {
  "local-anvil": { chainId: 31337, rpc: process.env.SKIA_LOCAL_RPC_URL ?? "http://127.0.0.1:8545", explorer: null },
  "arbitrum-sepolia": { chainId: 421614, rpc: process.env.SKIA_EVM_RPC_ARBITRUM_SEPOLIA ?? "https://sepolia-rollup.arbitrum.io/rpc", explorer: "https://sepolia.arbiscan.io" },
  "base-sepolia": { chainId: 84532, rpc: process.env.SKIA_EVM_RPC_BASE_SEPOLIA ?? "https://sepolia.base.org", explorer: "https://sepolia.basescan.org" },
  "ethereum-sepolia": { chainId: 11155111, rpc: process.env.SKIA_EVM_RPC_ETHEREUM_SEPOLIA ?? "https://ethereum-sepolia-rpc.publicnode.com", explorer: "https://sepolia.etherscan.io" },
  "bnb-testnet": { chainId: 97, rpc: process.env.SKIA_EVM_RPC_BNB_TESTNET ?? "https://bsc-testnet-rpc.publicnode.com", explorer: "https://testnet.bscscan.com" },
  "robinhood-testnet": { chainId: 46630, rpc: process.env.SKIA_EVM_RPC_ROBINHOOD_TESTNET ?? "", explorer: null },
};

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const network = argValue("--network") ?? "arbitrum-sepolia";
const net = NETWORKS[network];
if (!net) {
  console.error(`Unknown network "${network}". Options: ${Object.keys(NETWORKS).join(", ")}`);
  process.exit(1);
}
if (!net.rpc) {
  console.error(
    `No RPC for ${network} — set SKIA_EVM_RPC_ROBINHOOD_TESTNET (see docs: Robinhood Chain testnet, chainId 46630).`
  );
  process.exit(1);
}

const chain = defineChain({
  id: net.chainId,
  name: network,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [net.rpc] } },
  testnet: true,
}) satisfies Chain;

const client = createPublicClient({ chain, transport: http(net.rpc, { timeout: 20_000 }) });

let failures = 0;
function check(name: string, ok: boolean, detail: string) {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}  — ${detail}`);
  if (!ok) failures++;
}

/* ------------------------------------------------------------------ */
/* Synthetic packed UserOperation (v0.7) + independent hash math       */
/* ------------------------------------------------------------------ */

const PROBE_UO = {
  sender: "0x00000000000000000000000000000000000d3a9d" as const,
  nonce: 7n,
  initCode: "0x6080123456" as const, // nonzero so keccak(initCode) is meaningful
  callData: "0xb61d20" as const, // EVEN-length hex — odd-length would hash differently locally vs on the wire
  accountGasLimits: pad("0x00c0ffee00beef00", { size: 32 }),
  preVerificationGas: 51_234n,
  gasFees: pad("0x00faaaccaabbbb00", { size: 32 }),
  paymasterAndData: "0x" as const, // keccak of empty — the no-paymaster case
  signature: "0x00cafe01" as const, // 9th canonical field (not part of the v0.7 hash itself)
} as const;

/** Independent v0.7 getUserOpHash math (mirrors UserOperationLib exactly). */
function expectedUserOpHash(chainId: bigint): `0x${string}` {
  const hash = keccak256(
    encodeAbiParameters(
      [
        { type: "address" }, { type: "uint256" }, { type: "bytes32" }, { type: "bytes32" },
        { type: "bytes32" }, { type: "uint256" }, { type: "bytes32" }, { type: "bytes32" },
      ],
      [
        PROBE_UO.sender,
        PROBE_UO.nonce,
        keccak256(PROBE_UO.initCode),
        keccak256(PROBE_UO.callData),
        PROBE_UO.accountGasLimits,
        PROBE_UO.preVerificationGas,
        PROBE_UO.gasFees,
        keccak256(PROBE_UO.paymasterAndData),
      ]
    )
  );
  // v0.7.0 packs the final hash with abi.encode (32-byte address word), NOT encodePacked:
  return keccak256(
    encodeAbiParameters([{ type: "bytes32" }, { type: "address" }, { type: "uint256" }], [hash, CANONICAL_ENTRY_POINT_V7, chainId])
  );
}

/* ------------------------------------------------------------------ */
/* Probe                                                               */
/* ------------------------------------------------------------------ */

async function main() {
  console.log(`\nEntryPoint v0.7 behavioral probe — ${network}`);
  console.log(`  rpc: ${net.rpc}`);

  let liveChainId: bigint | null = null;
  try {
    liveChainId = await client.getChainId();
    check(
      "chainId",
      BigInt(liveChainId) === BigInt(net.chainId),
      `expected ${net.chainId}, got ${liveChainId}`
    );
  } catch (e) {
    check("chainId", false, `rpc unreachable: ${(e as Error).message.slice(0, 100)}`);
    process.exit(1);
  }

  const epCode = await client.getCode({ address: CANONICAL_ENTRY_POINT_V7 });
  const epBytes = (epCode.length - 2) / 2;
  check("EP code present", epBytes > 10_000, `${epBytes} bytes at ${CANONICAL_ENTRY_POINT_V7}`);
  if (epBytes > 0) {
    console.log(`  INFO  EP runtime sha3 = ${keccak256(epCode)} (record for cross-chain equality)`);
  }

  if (epBytes > 0) {
    // 4. getUserOpHash — behavior, not presence.
    const callData = encodeFunctionData({
      abi: [
        {
          name: "getUserOpHash",
          type: "function",
          stateMutability: "view",
          inputs: [
            {
              name: "userOp",
              type: "tuple",
              components: [
                { name: "sender", type: "address" }, { name: "nonce", type: "uint256" },
                { name: "initCode", type: "bytes" }, { name: "callData", type: "bytes" },
                { name: "accountGasLimits", type: "bytes32" }, { name: "preVerificationGas", type: "uint256" },
                { name: "gasFees", type: "bytes32" }, { name: "paymasterAndData", type: "bytes" },
                { name: "signature", type: "bytes" }, // canonical v0.7 PackedUserOperation has NINE fields
              ],
            },
          ],
          outputs: [{ name: "", type: "bytes32" }],
        },
      ],
      functionName: "getUserOpHash",
      args: [PROBE_UO],
    });
    const raw = await client.call({ to: CANONICAL_ENTRY_POINT_V7, data: callData });
    const live = raw.data ?? "0x";
    const expect = expectedUserOpHash(liveChainId ?? BigInt(net.chainId));
    check(
      "getUserOpHash == v0.7 math",
      live.toLowerCase() === expect.toLowerCase(),
      `live ${live.slice(0, 18)}… vs expected ${expect.slice(0, 18)}…`
    );

    // 5. nonce manager live: getNonce(unfunded random sender, key 0) == 0.
    const nonceData = encodeFunctionData({
      abi: [{ name: "getNonce", type: "function", stateMutability: "view", inputs: [{ type: "address" }, { type: "uint192" }], outputs: [{ type: "uint256" }] }], // v0.7 nonce key is uint192
      functionName: "getNonce",
      args: ["0x00000000000000000000000000000000000c0ffe", 0n],
    });
    const nonceRaw = await client.call({ to: CANONICAL_ENTRY_POINT_V7, data: nonceData });
    check("getNonce live", (nonceRaw.data ?? "0x") === toHex(0n, { size: 32 }), `returned ${nonceRaw.data}`);
  } else {
    check("EP deployed on this chain", false, "canonical EP absent — Skia 4337 stack cannot bind here");
  }

  console.log(failures === 0 ? `\nRESULT: PASS (${network})\n` : `\nRESULT: ${failures} FAILURE(S) (${network})\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(`probe crashed: ${(e as Error).message}`);
  process.exit(1);
});
