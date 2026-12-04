/**
 * chain/testnet-info.ts — builds the live `x-testnet` payload served by
 * GET /api/layer-info. Same shape as the generated `info.x-testnet` block in
 * docs/mvp-spec-v0.1.0.yaml (which scripts/sync-x-testnet.ts snapshots from the
 * same deployment registry). Contract, runtime and UI stay in lockstep because
 * both are derived from deployments/<network>.json.
 *
 * v0.2.0 "Pentad" addition: `canonicalSet` — the SEVEN-chain deployment matrix
 * read directly from the per-chain registries, so the UI can never drift from
 * what is actually deployed (frontend↔deployment parity by construction).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { getNetwork, erc4337Info, type Erc4337Registry, type OperationalWallets } from "@/lib/server/chain/network";

export interface CanonicalChainEntry {
  key: string;
  chainId: number;
  nativeSymbol: string;
  explorer: string | null;
  deployedAt: string;
  swapErc20: string;
  paymaster: string | null;
  registryTxHashesCaptured: boolean;
}

export interface CanonicalSetInfo {
  release: string;
  note: string;
  canonicalAddresses: { factory: string; swapErc20: string; paymaster: string | null };
  chains: CanonicalChainEntry[];
}

export interface XTestnetInfo {
  active: boolean;
  milestone: string;
  settlementNetwork: {
    key: string;
    chainIdNumeric: number;
    rpc: string;
    explorer: string | null;
    deployedAt: string;
    registrySource: string;
  };
  contracts: Record<string, { address: string; decimals?: number; note: string }>;
  operationalWallets?: OperationalWallets & { note?: string };
  deterministicDeployment?: {
    universalProxy: string;
    proxyKind: string;
    skiaFactory: string;
    factorySalt: string;
    factorySaltPreimage: string;
    note: string;
  };
  erc4337?: Erc4337Registry & { smartWalletEndpoints: string[] };
  canonicalSet?: CanonicalSetInfo;
  real: string[];
  simulated: string[];
  explorerVerification: {
    rule: string;
    whenExplorerNull: string;
    whenExplorerSet: string;
  };
  custodyWarning: string;
  promotion: string;
  references: string[];
}

/**
 * The seven canonical-set chains of the v0.2.0 cutover (byte-identical
 * addresses everywhere). Native symbol per chain (registry files do not
 * carry it): Mantle's gas token is MNT, X Layer's is OKB, the rest are ETH.
 */
const CANONICAL_SET_KEYS: { key: string; nativeSymbol: string }[] = [
  { key: "ethereum-sepolia", nativeSymbol: "ETH" },
  { key: "base-sepolia", nativeSymbol: "ETH" },
  { key: "arbitrum-sepolia", nativeSymbol: "ETH" },
  { key: "robinhood-testnet", nativeSymbol: "ETH" },
  { key: "mantle-sepolia", nativeSymbol: "MNT" },
  { key: "ink-sepolia", nativeSymbol: "ETH" },
  { key: "xlayer-testnet", nativeSymbol: "OKB" },
  // Poros MVP1 (2026-12-03): canonical set byte-verified on 1301 against the
  // arbitrum-sepolia reference (parity probe, all nine addresses IDENTICAL).
  { key: "unichain-sepolia", nativeSymbol: "ETH" },
];

const DEPLOYMENTS_DIR = path.join(process.cwd(), "deployments");

/** Read one canonical registry defensively; null when missing/malformed. */
function readCanonicalRegistry(key: string): {
  chainId: number;
  explorer: string | null;
  deployedAt: string;
  swapErc20: string | null;
  paymaster: string | null;
  txHashesCaptured: boolean;
} | null {
  try {
    const raw = JSON.parse(readFileSync(path.join(DEPLOYMENTS_DIR, `${key}.json`), "utf8")) as {
      chainId: number;
      explorer?: string | null;
      deployedAt: string;
      contracts?: Record<string, { address?: string; txHash?: string | null }>;
      deterministic?: { factory?: { txHash?: string | null } };
      erc4337?: { paymaster?: { address?: string } };
    };
    const swap = raw.contracts?.SwapERC20?.address ?? null;
    const pm = raw.erc4337?.paymaster?.address ?? null;
    // Honest completeness flag: a chain is only "fully hash-captured" when every
    // contract entry AND the SkiaFactory carry a creation txHash (ink factory +
    // SwapERC20 and the xlayer factory lost theirs to the L2 hasCode race — see
    // release notes v0.2.0).
    const entries = Object.values(raw.contracts ?? {});
    const contractsComplete =
      entries.length > 0 && entries.every((e) => typeof e.txHash === "string" && e.txHash.length > 0);
    const factoryComplete =
      !raw.deterministic?.factory ||
      (typeof raw.deterministic.factory.txHash === "string" && raw.deterministic.factory.txHash.length > 0);
    const txHashesCaptured = contractsComplete && factoryComplete;
    return {
      chainId: raw.chainId,
      explorer: raw.explorer ?? null,
      deployedAt: raw.deployedAt,
      swapErc20: swap,
      paymaster: pm,
      txHashesCaptured,
    };
  } catch {
    return null;
  }
}

export function buildCanonicalSet(): CanonicalSetInfo {
  const chains: CanonicalChainEntry[] = [];
  let factory = "";
  let swapErc20 = "";
  let paymaster: string | null = null;
  for (const { key, nativeSymbol } of CANONICAL_SET_KEYS) {
    const reg = readCanonicalRegistry(key);
    if (!reg) {
      chains.push({
        key,
        chainId: 0,
        nativeSymbol,
        explorer: null,
        deployedAt: "",
        swapErc20: "",
        paymaster: null,
        registryTxHashesCaptured: false,
      });
      continue;
    }
    if (reg.swapErc20) swapErc20 = reg.swapErc20;
    if (reg.paymaster) paymaster = reg.paymaster;
    chains.push({
      key,
      chainId: reg.chainId,
      nativeSymbol,
      explorer: reg.explorer,
      deployedAt: reg.deployedAt,
      swapErc20: reg.swapErc20 ?? "",
      paymaster: reg.paymaster,
      registryTxHashesCaptured: reg.txHashesCaptured,
    });
  }
  // Factory + full canonical address pin: read once from the (repo-tracked)
  // base-sepolia registry — deterministic CREATE2 makes them identical everywhere.
  try {
    const pin = JSON.parse(
      readFileSync(path.join(DEPLOYMENTS_DIR, "base-sepolia.json"), "utf8")
    ) as {
      deterministic?: { factory?: { address?: string } };
      contracts?: Record<string, { address?: string }>;
      erc4337?: { paymaster?: { address?: string } };
    };
    factory = pin.deterministic?.factory?.address ?? factory;
    if (pin.contracts?.SwapERC20?.address) swapErc20 = pin.contracts.SwapERC20.address;
    if (pin.erc4337?.paymaster?.address) paymaster = pin.erc4337.paymaster.address;
  } catch {}
  return {
    release: 'v0.2.0 "Pentad" — five-role topology cutover (2026-11-10)',
    note:
      "Seven chains, ONE address set: universal proxy → SkiaFactory (CREATE2, fixed salts) → contracts, byte-identical on every chain. The active settlement network above is whichever SKIA_EVM_NETWORK the runtime selected; the matrix below is the full canonical deployment.",
    canonicalAddresses: { factory, swapErc20, paymaster },
    chains,
  };
}

export function buildXTestnet(): XTestnetInfo {
  const net = getNetwork();

  const contracts: XTestnetInfo["contracts"] = {
    SwapERC20: {
      address: net.swapErc20,
      note: "AirSwap SwapERC20 v4-domain-compatible settlement (swap / swapAnySender, sender-keyed nonces, fee-on-signer).",
    },
  };
  for (const token of Object.values(net.tokens)) {
    contracts[token.symbol] = {
      address: token.address,
      decimals: token.decimals,
      note: "Mock ERC20 with an open faucet(); zero value.",
    };
  }

  return {
    active: true,
    milestone:
      "Pre-mainnet validation — seven-chain canonical set (v0.2.0 \"Pentad\" five-role topology), ONE chain-backed app chain (arbitrum), mock tokens, real EIP-712 + real on-chain settlement.",
    settlementNetwork: {
      key: net.key,
      chainIdNumeric: net.chainIdNumeric,
      rpc: net.rpcUrl,
      explorer: net.explorerUrl,
      deployedAt: net.deployedAt,
      registrySource: `deployments/${net.key}.json (address source of truth)`,
    },
    contracts,
    ...(net.operationalWallets
      ? {
          operationalWallets: {
            ...net.operationalWallets,
            note:
              "Five-role topology (v0.2.0 \"Pentad\"): DEPLOYER owns the factory (adminCall lane); RELAYER signs orders + holds inventory; TREASURY receives the protocol fee (constructor-wired feeWallet); SPONSOR funds the paymaster deposit; PAYMASTER-SIGNER signs off-chain sponsorship tickets (never needs gas). Addresses only — keys stay in env.",
          },
        }
      : {}),
    ...(net.deterministic
      ? {
          deterministicDeployment: {
            universalProxy: net.deterministic.proxy.address,
            proxyKind: net.deterministic.proxy.kind,
            skiaFactory: net.deterministic.factory.address,
            factorySalt: net.deterministic.factory.salt,
            factorySaltPreimage: net.deterministic.factory.saltPreimage,
            note:
              "CREATE2 via the universal keyless proxy + fixed salts — the SAME contract addresses resolve on every EVM chain. Integrators configure one address set for all chains (see docs/deterministic-deployment.md).",
          } satisfies XTestnetInfo["deterministicDeployment"],
        }
      : {}),
    ...(net.erc4337
      ? (() => {
          const info = erc4337Info();
          return {
            erc4337: {
              ...info,
              smartWalletEndpoints: [
                "POST /api/wallets/smart — create a counterfactual SkiaAccount (owner key custodial testnet; address = CREATE2(factory, salt, owner, canonical EP))",
                "GET /api/wallets/smart/{address} — deployment state, session keys, sponsorship ledger",
                "POST /api/wallets/smart/{address}/deploy — deploy the account now (normally lazy with the first op)",
                "POST /api/wallets/smart/{address}/session-keys — issue an AI-agent session key (expiry + 24h native cap + trade-only allowlist)",
                "DELETE /api/wallets/smart/{address}/session-keys/{id} — revoke a session key on-chain",
                "POST /api/wallets/smart/{address}/userops — submit arbitrary calls as ONE gasless (sponsored) UserOperation",
              ],
            } satisfies XTestnetInfo["erc4337"],
          };
        })()
      : {}),
    canonicalSet: buildCanonicalSet(),
    real: [
      "commitmentHash = keccak256(abi.encodePacked(…)) — recomputed and verified at /reveal before any state change.",
      "unsignedIntent carries a REAL EIP-712 maker signature (domain SwapERC20 v4, verifyingContract + chainIdNumeric above) — verifiable via on-chain ecrecover and self-settleable by the taker.",
      "settlement executes a real SwapERC20.swap()/swapAnySender() transaction from the taker key; the txHash in RevealResponse is receipt-verified (status 0x1) before the 200 is returned.",
      "balances are read from the chain (batched balanceOf via Multicall3); SQLite keeps an audit trail only.",
      "contracts are deployed deterministically (universal keyless proxy → SkiaFactory → CREATE2, fixed salts) — identical addresses on every EVM chain, provable before deployment.",
      "smart wallets settle as ERC-4337 UserOperations: [approve + swap] executes INSIDE the SkiaAccount through the canonical EntryPoint v0.7, sponsored by SkiaPaymaster — the taker holds zero gas; the EOA path remains as the escape hatch.",
    ],
    simulated: [
      "tokens are mocks with an open faucet(); zero value, no peg enforcement.",
      "relayer inventory self-faucets mocks on shortage (testnet stand-in for maker inventory).",
      "operational keys are held server-side in plaintext env (encryption at rest comes with item 2; four-role topology limits blast radius).",
      "user keys are server-custodial testnet keys (TESTNET CUSTODIAL warning shown in the UI).",
      "x402 payment on the Edge layer is simulated.",
      "only the app-chain label matching the ACTIVE settlement network settles on-chain; every other LIVE label (robinhood, mantle, ink, xlayer when not active) and the DORMANT labels (taiko, bsc, polygon — no deployment, not Phase 1) settle in DB simulation with honest labels.",
      "bearer auth is address-as-identity (SIWE lands v1.7.0).",
    ],
    explorerVerification: {
      rule: "RevealResponse.txHash is verifiable on the settlement network above.",
      whenExplorerNull: "verify via eth_getTransactionReceipt against the network RPC.",
      whenExplorerSet: "view at <explorer>/tx/<txHash> — e.g. https://sepolia.arbiscan.io/tx/<txHash> on arbitrum-sepolia.",
    },
    custodyWarning:
      "TESTNET — tokens have no value. NEVER send mainnet assets (ETH, USDC, USDT, DAI…) to any address in this deployment. User keys are server-custodial testnet keys.",
    promotion:
      "export SKIA_DEPLOYER_KEY=<funded key> && bun run contracts:deploy -- --network arbitrum-sepolia && bun run spec:sync-testnet -- --network arbitrum-sepolia",
    references: ["docs/testnet-deployment.md", "docs/auth-posture-testnet.md", "docs/economics-audit.md", "docs/deterministic-deployment.md"],
  };
}
