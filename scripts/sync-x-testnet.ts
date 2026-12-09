/**
 * scripts/sync-x-testnet.ts — regenerate the `info.x-testnet` block in
 * docs/mvp-spec-v0.4.8.yaml from the active deployment registry (SPEC constant).
 *
 * The registry (deployments/<network>.json, written by scripts/deploy-contracts.ts)
 * is the address source of truth; this block is its contract-facing snapshot.
 * Run it after every (re)deployment so the spec never drifts:
 *
 *   bun run spec:sync-testnet                                # active network (env or local-anvil)
 *   bun run spec:sync-testnet -- --network arbitrum-sepolia  # after promoting to Sepolia
 *
 * Round-3 contract pass (CR-6): the block carries the POST-cutover universe —
 * NEW five-role wallet set, registry-name mock keys (MockUSDC / MockDAI), the
 * 7-chain canonical matrix (CONTRACT-5), and the dormant-key honesty line.
 * Pilot-chain note (operator decision 2026-11-14): flipping the block to the
 * Base Sepolia primary pilot is ONE env line (SKIA_EVM_NETWORK=base-sepolia)
 * plus one sync re-run — never hand edits.
 *
 * The block is spliced between the `x-auth-posture` block and `servers:` —
 * everything else in the spec is left byte-for-byte untouched, and the result
 * is re-parsed with the yaml package before writing.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";

const ROOT = path.resolve(import.meta.dir, "..");
const SPEC = path.join(ROOT, "docs", "mvp-spec-v0.4.8.yaml");

/** v0.4.0 "Tetrad" (Task 44, 2026-11-19) — four-lane settle verification.
 *  Each lane: fresh custodial taker → on-chain faucet → sovereign quote → commit →
 *  reveal (Idempotency-Key) → real SwapERC20 swap(), receipt re-verified against the
 *  chain RPC independently of the server. Source record:
 *  deployments/funding-status.json settleVerification20261119 + docs/release-notes-v0.4.0.md. */
const SETTLE_VERIFICATION_LANES = [
  { lane: "mantle-sepolia", txHash: "0x4166be475c7519c0bcbf85a6ae668960aa87560bc8e146f2e0780be52effa337", block: 46785727 },
  { lane: "base-sepolia", txHash: "0x79bbc82a46ca7b31fa4930016c3d94bbf828806bcdee265e714ad831f3656b46", block: 60971489 },
  { lane: "ethereum-sepolia", txHash: "0x3880a851efdadbe842a2baf99bc0bce9f03ed831994a15809e4d4abc6278f0a9", block: 12170422 },
  { lane: "arbitrum-sepolia", txHash: "0x580d553fd39867526a374c8cbea4c3e5289c7fc1b6fac8ee540157d906e547ca", block: 330826496 },
] as const;

/** CONTRACT-5 canonical matrix — 7 live testnet deployments behind app-chain keys.
 *  getNetworkCoverage() is the CI tripwire that the live server still agrees. */
const CANONICAL_CHAIN_MATRIX = [
  { key: "ethereum-sepolia", chainIdNumeric: 11155111, appChainKey: "ethereum", phaseRole: "pilot — validation leg (operator decision 2026-11-14); SETTLE-VERIFIED (Tetrad 2026-11-19)" },
  { key: "arbitrum-sepolia", chainIdNumeric: 421614, appChainKey: "arbitrum", phaseRole: "pilot — secondary validation; SETTLE-VERIFIED (Tetrad 2026-11-19) — recorded active network" },
  { key: "base-sepolia", chainIdNumeric: 84532, appChainKey: "base", phaseRole: "pilot — PRIMARY (Phase 2 capital-state first test); SETTLE-VERIFIED (Tetrad 2026-11-19)" },
  { key: "robinhood-testnet", chainIdNumeric: 46630, appChainKey: "robinhood", phaseRole: "live — settlement verification pending" },
  { key: "mantle-sepolia", chainIdNumeric: 5003, appChainKey: "mantle", phaseRole: "live — SETTLE-VERIFIED (Tetrad via API + independent direct-chain 2026-11-19) + 4337 userOp verified + fee re-measured (see canonicalChains.note); launch-order: second wave" },
  { key: "ink-sepolia", chainIdNumeric: 763373, appChainKey: "ink", phaseRole: "live — settlement verification pending" },
  { key: "xlayer-testnet", chainIdNumeric: 1952, appChainKey: "xlayer", phaseRole: "live — SETTLE-VERIFIED ×3 (independent direct-chain multi-asset matrix, 2026-11-19, see independentVerification); 4337 userOp pending; LAUNCH-ORDER: FIRST (operator decision 2026-11-19)" },
] as const;

/** Independent external verification (round-4, 2026-11-19) — DIRECT-CHAIN
 *  settlements by an external reviewer WITHOUT the API/relayer, complementing
 *  the Tetrad API-driven lanes. X Layer multi-asset matrix (3 settlements) +
 *  Mantle settlement + Mantle 4337 userOp facts. Receipt txs as reported by
 *  the reviewer; deltas/fee/replay verified on both sides of every pair. */
const INDEPENDENT_VERIFICATION = {
  asOf: "2026-11-19",
  source: "External round-4 direct-chain review (independent of the API and relayer — the 'works without us' posture reproduced and extended)",
  note: "Same evidence class as the round-3 fresh-wallet reproduction (spec v0.4.2): third-party settlement of the SAME primitive with NO Skia infrastructure in the path. Confirms cross-chain behavioral parity beyond address parity: the authorization model (authorizeSigner/authorizeSender links) behaves identically on its second chain, and the fee-on-signer model holds across 6-decimal and 18-decimal tokens.",
  xlayerMatrix: {
    chainId: 1952,
    settlements: [
      { pair: "5 USDG <-> 5 MockDAI", txHash: "0x9a8dd65b7508be001251013874f015f6efc4909b06df48cc6b3c02392c184c0c", gas: "~152k", treasuryFee: "+0.0035 USDG", replay: "NONCE_ALREADY_USED" },
      { pair: "5 USD₮0 <-> 5 MockUSDC", txHash: "0xd246e7559367cb60be4e6f1534999fd8f1d8710c3c699b9bb7d826f49bac0b66", gas: "~142k", treasuryFee: "+0.0035 USD₮0", replay: "NONCE_ALREADY_USED" },
      { pair: "5 USDC <-> 1,000 TST", txHash: "0x6563bc51ae04c9f8944938d3f1ed645748e3f60f9b7e75a4baa38f1f563a0caa", gas: "~167k", treasuryFee: "+0.0035 USDC", replay: "NONCE_ALREADY_USED" },
    ],
    assetCoverage: "Paxos-flavored USDG, Tether-flavored USD₮0, Circle-native USDC + an 18-decimal swap token (TST) — four stablecoin/asset types through one primitive; fee math exact on 6-decimal AND 18-decimal tokens",
    setup: "3 fixture transfers, 4 authorization links, 6 approvals — all confirmed before the matrix ran",
  },
  mantle: {
    chainId: 5003,
    settlement: { pair: "100 MockDAI <-> 100 MockUSDC", txHash: "0x3e80bbe3c5f1a873ec8a0e6027ba9896112cfa3ae09213cdd9e906df38a3bade", result: "exact deltas, Treasury +0.07 DAI, replay -> NONCE_ALREADY_USED" },
    erc4337: {
      counterfactualAddressParity: "identical to arbitrum-sepolia (0xF612…1b6E) — cross-chain account parity holds",
      createAccountTxHash: "0xb8d30f3c2fc17fd74c5170655e1740f6c2d2bcd03502033bc7f3823ad929ae2e",
      selfPaidUserOpTxHash: "0xf424bfb8bb4c1bd0d41419c36ed75c88f9134e1ad1ef6fef935fcfc9749a6dca",
      userOpResult: "UserOperationEvent success=true (MockDAI.approve allowance set); random-key signer UNAUTHORIZED reproduced via eth_call",
    },
    feeTruth: "FEE-TRUTH CORRECTION (2026-11-19, 12-tx measurement): effective price 50.0001 gwei flat, l1Fee = 0 — the v0.4.0-era ≈555 gwei / 0.2 MNT-grant posture is STALE; approve+swap ≈ 0.0073 MNT and the 0.2 MNT grant is ~34x over-provision. Rule: Mantle fees are VOLATILE (the 555 gwei figure was presumably real when measured) — keep grant sizing pinned to the bad case and re-measure periodically. createAccount dominates session cost (~76%): at account-per-user scale, deployment is the gas line item, not settlement.",
  },
  pendingLanes: ["robinhood-testnet", "ink-sepolia"],
} as const;

function argNetwork(): string {
  const i = process.argv.indexOf("--network");
  if (i !== -1 && process.argv[i + 1]) return process.argv[i + 1];
  return process.env.SKIA_EVM_NETWORK ?? "local-anvil";
}

interface Registry {
  network: string;
  chainId: number;
  rpc: string;
  explorer: string | null;
  deployedAt: string;
  contracts: Record<string, { address: string; constructorArgs: unknown[] }>;
  operationalWallets?: {
    deployer: string;
    relayer: string;
    treasury: string;
    sponsor: string;
    feeRecipient?: string;
    setFeeWalletTxHash?: string;
    feeWiring?: string;
  };
  deterministic?: {
    proxy: { address: string; kind: string };
    factory: { address: string; salt: string; saltPreimage: string };
  };
  erc4337?: {
    entryPoint: { address: string; kind: string; verifiedBehavior?: string };
    accountFactory: { name: string; address: string; saltPreimage: string; fork: string; accountAddressFormula: string };
    paymaster: { name: string; address: string; saltPreimage: string; fork: string; verifyingSigner: string; funder: string };
    note?: string;
  };
}

function buildXTestnet(networkKey: string) {
  const file = path.join(ROOT, "deployments", `${networkKey}.json`);
  if (!existsSync(file)) {
    console.error(`✗ No registry at deployments/${networkKey}.json — run contracts:deploy first.`);
    process.exit(1);
  }
  const reg = JSON.parse(readFileSync(file, "utf8")) as Registry;
  if (reg.network !== networkKey) {
    console.error(`✗ Registry declares "${reg.network}", expected "${networkKey}".`);
    process.exit(1);
  }

  const contracts: Record<string, { address: string; decimals?: number; note: string }> = {};
  for (const [name, entry] of Object.entries(reg.contracts)) {
    if (name === "SwapERC20") {
      contracts.SwapERC20 = {
        address: entry.address,
        note: "AirSwap SwapERC20 v4-domain-compatible settlement (swap / swapAnySender, fee-on-signer). NONCE BEHAVIOR (contract-verified; x-verification: pending two-wallet receipt, SV-5): nonceBitmap is TAKER-keyed and swapAnySender burns under the CALLER's bitmap — one signed permissionless quote is fillable once PER DISTINCT TAKER, and maker cancel() reaches neither bitmap (upstream-v4 divergence, signer-keyed). REKEY PLAN (CV-1, mainnet gate): re-key nonces to signerWallet (upstream v4) BEFORE any integrator hardcodes this address — the re-key moves the CREATE2 address, the EIP-712 verifyingContract, and re-binds SkiaDefaultPolicy.target + session-key allowlists. SIGNING TRAP (external round-2 benchmark, 2026-11-20; docs/testnet-deployment.md SIGNING TRAP block): the deployed ORDER_TYPEHASH VALUE (0x2584b14e…) is the NESTED OrderERC20 typehash — hashing that VALUE over the 12 FLAT scalar fields produces a digest the contract rejects with UNAUTHORIZED at the signer-match require (SwapERC20.sol:320-323): a HASH failure indistinguishable from an authorization failure. Build the digest with the nested encodeType (Party-style nested structs) and self-check against the deployed hashOrder (0x8c51e6d0) / hashOrderCore (0x322e6d1a) getters before spending gas. VERDICT CREDIT (round-2 A/B, tool-results/round2-verdict-probe-2026-11-19.json): deployed bytecode is byte-identical to the artifact on ALL SEVEN chains (keccak 0x6acdb974…21b7db, 7019B) and contains NO authorizer gate — the two \"hardcoded authorizer addresses\" in the external report are dead-matched PUSH32 constant fragments (SetAuthorizations event-topic tail + EIP712Domain typehash tail); live eth_call A/B on arbitrum+mantle: NESTED digest → SUCCESS, flat/hybrid → UNAUTHORIZED (their exact construction reproduced deterministically). UNAUTHORIZED OVERLOAD (external round-3 triage, 2026-11-19; supersedes candidate SV-11): UNAUTHORIZED currently means THREE different failures — (1) bad/malformed signature INCLUDING the hash-construction error above, (2) wrong msg.sender (swap() called by neither the bound senderWallet nor a signer-authorized party), (3) missing authorization link (signer never authorized the submitter). REVERT SPLIT FILED FOR THE CV-1 RE-KEY WAVE as a forward contract (agents may code against these names now): SIGNATURE_INVALID (stage 1), SENDER_MISMATCH (stage 2), SIGNER_NOT_AUTHORIZED (stage 3). Until the split ships, self-diagnose IN ORDER: verify the digest against deployed hashOrder (0x8c51e6d0) / hashOrderCore (0x322e6d1a), then msg.sender vs senderWallet, then the authorizedSender/authorizedSigner mappings. AUTHORIZATION MODEL (documented as a feature per external round-3): open wallet-keyed delegation — authorizeSigner(delegate,bool) grants signing-side delegation (session keys, custodians), authorizeSender(account,bool) grants submitter-side rights (relayers, agents); public double-mappings authorizedSigner/authorizedSender are readable on-chain (event SetAuthorizations); swap() settles from the bound sender OR a party the signer authorized; swapAnySender() needs NO authorization link (caller is the taker). Non-relayer makers can settle directly — the API is an accelerator, not a gatekeeper (external round-3 reproduction: two fresh wallets settled atomically WITHOUT the API/relayer — exact token deltas, fee to Treasury, SELF_SWAP + NONCE_ALREADY_USED guards confirmed, sender/taker-keyed nonce burn CONFIRMS the documented TAKER-keyed bitmap; CV-1/SV-5 posture unchanged). PREFLIGHT FORWARD CONTRACT (CV-1 bundle): add check(Order) — a view validating an order against every rule and returning the structured failure reason (AirSwap v4 parity); the single biggest agent-UX win available. Until it ships, simulate via eth_call and decode the revert string. Interface reference: docs/settlement-interface-reference.md + docs/abi/SwapERC20.json (explorer source verification remains operator-gated — docs/ops/forge-verify-runbook.md).",
      };
    } else if (name.startsWith("Mock")) {
      const [, , decimals] = entry.constructorArgs as [string, string, number];
      // CR-6: registry NAMES as keys (MockUSDC / MockDAI) — calling a mock "USDC"
      // invites the bridging-into-a-mock incident; honesty at the key level.
      contracts[name] = {
        address: entry.address,
        decimals,
        note: "Mock ERC20 with an open faucet(); zero value. Testnet stand-in — NOT the mainnet asset.",
      };
    }
  }

  return {
    active: true,
    milestone:
      "Pre-mainnet validation — SEVEN chain-backed app chains (ethereum/arbitrum/base/robinhood/mantle/ink/xlayer) + three dormant keys (taiko/bsc/polygon, wire-accepted only), mock tokens, real EIP-712 + real on-chain settlement on the active network. v0.4.0 Tetrad: settlement is receipt-verified END-TO-END on FOUR lanes (mantle, base, ethereum, arbitrum) through the LIVE API. v0.4.3: additionally INDEPENDENT direct-chain verification — X Layer ×3 as a multi-asset matrix (four asset types, exact fee math, replay guards) and Mantle + 4337 userOp; launch-order pivot: X LAYER FIRST (see settleVerification + independentVerification below).",
    settlementNetwork: {
      key: reg.network,
      chainIdNumeric: reg.chainId,
      rpc: reg.rpc,
      explorer: reg.explorer,
      deployedAt: reg.deployedAt,
      registrySource: `deployments/${reg.network}.json (address source of truth — this block is a generated snapshot)`,
    },
    canonicalChains: {
      note: "CONTRACT-5 canonical matrix: the SAME deterministic address set resolves on all seven live deployments; the active settlement network above is where /reveal executes. SETTLE-VERIFIED LANES (Tetrad, 2026-11-19): mantle, base, ethereum, arbitrum each executed a real receipt-verified settlement through the LIVE API — verified per lane by SKIA_EVM_NETWORK config flip; the active-network model stays SINGULAR (a multi-backed runtime is future wire scope, SV-7). INDEPENDENT DIRECT-CHAIN VERIFICATION (external round-4, same day): X Layer settle-verified ×3 as a MULTI-ASSET MATRIX (USDG / USD₮0 / USDC / TST — the multi-asset question is answered; USD₮0 is the Global South dominant-asset proxy) and Mantle settle-verified + 4337 userOp verified — see independentVerification below. LAUNCH-ORDER PIVOT (operator decision 2026-11-19): X LAYER FIRST. Mantle lane ops posture (CORRECTED 2026-11-19 — fee truth): official RPC rpc.sepolia.mantle.xyz caps estimate allowance (18003) — set SKIA_EVM_RPC_MANTLE_SEPOLIA=https://mantle-sepolia.drpc.org (network.ts honors the per-network override). The v0.4.0-era fee claim (effective EOA fee ≈555 gwei, baseFee 50 gwei + L1-data component baked into the node's estimate math, hence a 0.2 MNT taker grant) is STALE as measured: 12 transactions priced 50.0001 gwei flat with l1Fee = 0 on receipts — approve+swap ≈ 0.0073 MNT, and the 0.2 MNT grant is ~34x over-provision (safely conservative, but the numbers were wrong on the day). RULE ADOPTED: treat Mantle fees as VOLATILE — the 555 gwei figure was presumably real when measured — keep grant sizing pinned to the BAD case and re-measure periodically before trusting the cheap case. createAccount dominates session cost (~76% of 0.1128 MNT across 12 txs): at account-per-user scale, DEPLOYMENT is the gas line item, not settlement. PILOT REALITY (R4-13): base-sepolia is the Phase-2 PRIMARY pilot but the RECORDED active settlement network is arbitrum-sepolia — every other live key settles DB-simulated (isChainBacked) until the operator flips SKIA_EVM_NETWORK (one env line + one sync re-run).",
      chains: CANONICAL_CHAIN_MATRIX,
    },
    independentVerification: INDEPENDENT_VERIFICATION,
    settleVerification: {
      asOf: "2026-11-19",
      release: "v0.4.0 Tetrad",
      note: "FOUR lanes receipt-verified END-TO-END through the LIVE API (docs/release-notes-v0.4.0.md): fresh custodial taker → on-chain faucet (relayer transfers) → sovereign quote (relayer-signed maker order) → commit (equivocation-bound; MEV posture is API-side) → reveal with Idempotency-Key → real SwapERC20 swap() — receipt status=0x1 re-verified against the chain RPC INDEPENDENTLY of the server. On every lane: SV-2 keyless retry of a settled commitment → 400 ALREADY_REVEALED (never 409, never a second execution); SV-3 same-key same-body replay → the STORED response (same orderId).",
      lanes: SETTLE_VERIFICATION_LANES,
      honestScope: "EOA custodial-taker lane proven ×4; the ERC-4337 sponsored lane is CAPITALIZED (paymaster deposit 0.04–0.05 native + 0.002 staked — externally confirmed by the round-2 benchmark) but its userOp E2E is queued, not smoked. Active-network model stays singular — lanes verified by config flip; multi-backed runtime is future wire scope (SV-7).",
      source: "deployments/funding-status.json settleVerification20261119",
    },
    contracts,
    ...(reg.operationalWallets
      ? {
          operationalWallets: {
            ...reg.operationalWallets,
            note:
              "Five-role topology: DEPLOYER owns/funds; RELAYER signs EIP-712 orders and holds maker inventory; TREASURY receives the protocol fee (SwapERC20.feeWallet); SPONSOR funds gas grants and the ERC-4337 paymaster; PAYMASTER SIGNER signs sponsorship tickets. ADDRESSES ONLY — keys are never published.",
          },
        }
      : {}),
    ...(reg.deterministic
      ? {
          deterministicDeployment: {
            universalProxy: reg.deterministic.proxy.address,
            proxyKind: reg.deterministic.proxy.kind,
            skiaFactory: reg.deterministic.factory.address,
            factorySalt: reg.deterministic.factory.salt,
            factorySaltPreimage: reg.deterministic.factory.saltPreimage,
            note:
              "Deterministic deployment (Task 18): universal keyless proxy → SkiaFactory (CREATE2, fixed salt) → contracts (fixed salts). The SAME addresses resolve on every EVM chain — integrators configure one address set for all chains. Proof: bun run contracts:verify-crosschain.",
          },
        }
      : {}),
    ...(reg.erc4337
      ? {
          erc4337: {
            ...reg.erc4337,
            sponsorshipTicket:
              "Sponsorship tickets are signed by the PAYMASTER SIGNER and issued ONLY through the Skia API lane (POST /api/wallets/smart/{address}/userops — the server composes and signs paymasterAndData). Externally verified (round-2 benchmark): a correctly-encoded v0.7 paymasterAndData with an empty/zero-signature ticket is rejected by the EntryPoint with FailedOp(0, AA33 reverted) and the rejected op charges NOTHING (account and paymaster balances unchanged). No public ticket endpoint exists — raw EntryPoint submission without a ticket fails AA33 by design.",
            stakeReadApi:
              "EntryPoint v0.7 stake state reads via getDepositInfo(address) → DepositInfo {deposit, staked, stake, unstakeDelaySec, withdrawTime}. getStakeInfo is a v0.6 API and does NOT exist on the canonical v0.7 singleton — guides that call it revert (external round-2 finding #4, adopted).",
            smartWalletEndpoints: [
              "POST /api/wallets/smart — create a counterfactual SkiaAccount (owner key custodial testnet; address = CREATE2(factory, salt, owner, canonical EP))",
              "GET /api/wallets/smart/{address} — deployment state, session keys, sponsorship ledger",
              "POST /api/wallets/smart/{address}/deploy — deploy the account now (normally lazy with the first op)",
              "POST /api/wallets/smart/{address}/session-keys — issue an AI-agent session key (expiry + 24h native cap + trade-only allowlist)",
              "DELETE /api/wallets/smart/{address}/session-keys/{id} — revoke a session key on-chain",
              "POST /api/wallets/smart/{address}/userops — submit arbitrary calls as ONE gasless (sponsored) UserOperation",
            ],
          },
        }
      : {}),
    real: [
      "commitmentHash = keccak256(abi.encodePacked(signerWallet, signerToken, signerAmount, senderWallet, senderToken, senderAmount, commitNonce, commitmentExpiry)) — recomputed and verified at /reveal before any state change.",
      "unsignedIntent carries a REAL EIP-712 maker signature (domain SwapERC20 v4, verifyingContract + chainIdNumeric above) — verifiable via on-chain ecrecover and self-settleable by the taker.",
      "settlement executes a real SwapERC20.swap()/swapAnySender() transaction from the taker key; the txHash in RevealResponse is receipt-verified (status 0x1) before the 200 is returned.",
      "balances are read from the chain (batched balanceOf via Multicall3); SQLite keeps an audit trail only.",
      "contracts are deployed deterministically (universal keyless proxy → SkiaFactory → CREATE2, fixed salts) — identical addresses on every EVM chain, provable before deployment.",
      "smart wallets settle as ERC-4337 UserOperations: [approve + swap] executes INSIDE the SkiaAccount through the canonical EntryPoint v0.7, sponsored by SkiaPaymaster — the taker holds zero gas; the EOA path remains as the escape hatch.",
    ],
    simulated: [
      "tokens are mocks with an open faucet(); zero value, no peg enforcement.",
      "relayer inventory self-faucets mocks on shortage (testnet stand-in for maker inventory).",
      "operational keys are held server-side in plaintext env (encryption at rest comes with item 2; five-role topology limits blast radius).",
      "user keys are server-custodial testnet keys (encrypted at rest comes with item 2; TESTNET CUSTODIAL warning shown in the UI).",
      "x402 payment on the Edge layer is simulated.",
      "dormant app chains (taiko, bsc, polygon) are wire-accepted but have NO deployment and settle nowhere — the SDK refuses them client-side; every live key other than the active settlement network settles in DB simulation with honest labels.",
      "bearer auth is address-as-identity (see x-auth-posture; SIWE lands v1.7.0).",
    ],
    explorerVerification: {
      rule: "RevealResponse.txHash is verifiable on the settlement network above.",
      whenExplorerNull: "verify via eth_getTransactionReceipt against the network RPC.",
      whenExplorerSet: "view at <explorer>/tx/<txHash> (the explorer listed above).",
    },
    custodyWarning:
      "TESTNET — tokens have no value. NEVER send mainnet assets (ETH, USDC, USDT, DAI…) to any address in this deployment. User keys are server-custodial testnet keys.",
    promotion: `export SKIA_DEPLOYER_KEY=<funded key> && bun run contracts:deploy -- --network ${networkKey} && bun run spec:sync-testnet -- --network ${networkKey}`,
    references: ["docs/testnet-deployment.md", "docs/auth-posture-testnet.md", "docs/economics-audit.md", "docs/deterministic-deployment.md", "docs/release-notes-v0.4.0.md", "docs/release-notes-v0.4.3.md", "docs/release-notes-v0.4.4.md", "docs/release-notes-v0.4.5.md", "docs/release-notes-v0.4.6.md", "docs/ops/ink-settlement-verification-runbook.md", "docs/settlement-interface-reference.md"],
  };
}

function renderBlock(x: ReturnType<typeof buildXTestnet>): string {
  // yaml.stringify at root, then indent the whole thing one level under `info:`.
  const dumped = stringify({ "x-testnet": x }, { lineWidth: 92 }).trimEnd();
  return dumped
    .split("\n")
    .map((line) => (line.length ? "  " + line : line))
    .join("\n");
}

function spliceSpec(spec: string, block: string): { next: string; replaced: boolean } {
  const start = spec.indexOf("  x-testnet:");
  if (start !== -1) {
    const servers = spec.indexOf("\nservers:", start);
    if (servers === -1) throw new Error("Corrupt spec: x-testnet present but no top-level `servers:` after it.");
    return { next: spec.slice(0, start) + block + "\n\n" + spec.slice(servers + 1), replaced: true };
  }
  const servers = spec.indexOf("\nservers:");
  if (servers === -1) throw new Error("Corrupt spec: no top-level `servers:` found.");
  return { next: spec.slice(0, servers + 1) + block + "\n\n" + spec.slice(servers + 1), replaced: false };
}

const networkKey = argNetwork();
const x = buildXTestnet(networkKey);
const spec = readFileSync(SPEC, "utf8");
const { next, replaced } = spliceSpec(spec, renderBlock(x));

// Guard: the result MUST parse and carry the block under info.
const doc = parse(next) as { info: Record<string, unknown> };
if (!doc?.info?.["x-testnet"]) throw new Error("Post-splice parse failed — spec not written.");
writeFileSync(SPEC, next);

console.log(
  `✓ ${replaced ? "Replaced" : "Inserted"} info.x-testnet in ${path.relative(ROOT, SPEC)} ` +
    `from deployments/${networkKey}.json (chainId ${x.settlementNetwork.chainIdNumeric}, ` +
    `explorer: ${x.settlementNetwork.explorer ?? "null"}, contracts: ${Object.keys(x.contracts).join(", ")})`
);
