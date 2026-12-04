/**
 * schema.ts — the skia-mcp tools manifest, v0.3.0.
 *
 * SINGLE SOURCE OF TRUTH for `tools/list`, `resources/list`, `prompts/list`
 * and the machine-readable document served at GET /schema. Published document:
 * docs/mcp-schema-v0.1.3.json.
 *
 * v0.3.0 additions (operator-approved pass, 2026-11-19 — SDK dryRun + MCP regen
 * executed as ONE pass per docs/ops/kimi-round3-triage.md §3):
 *
 *  1. NEW TOOL skia_check_order — contract-level preflight backed by the SDK
 *     dryRun helper (@skia-money/sdk dry-run.ts): structural checks → the
 *     NESTED-digest self-check against deployed hashOrderCore (0x322e6d1a) /
 *     hashOrder (0x8c51e6d0) + local ecrecover → nonceUsed → eth_call simulate
 *     with the string revert mapped through the published taxonomy. This is
 *     agent preflight BEFORE the contract has check() (CV-1 forward contract)
 *     — the biggest agent-UX win available, filed by external round-3.
 *  2. AUTHORIZATION MODEL in tool descriptions (was under-marketed per
 *     round-3): open wallet-keyed delegation — authorizeSigner/authorizeSender
 *     are public, swapAnySender needs no link, non-relayer makers CAN settle.
 *  3. SELF-DIAGNOSIS guidance for the UNAUTHORIZED overload (three meanings:
 *     bad signature incl. the nested-typehash trap / wrong msg.sender / missing
 *     authorization link) wired into skia_reveal / skia_swap descriptions and
 *     carried in full by skia_check_order output guidance.
 *
 * v0.2.0 corrections (review chain: qwen draft -> kimi critique -> z.ai live-API
 * validation, 2026-11-11). Every correction is evidence-backed against the LIVE
 * Skia Agentic Quote API (src/app/api/*) and the deployment registries:
 *
 *  1. CHAIN IDS (Kimi: "the one real correctness hazard").
 *     Qwen's enum ["arbitrum","base","ethereum","robinhood","mantle","ink",
 *     "xlayer"] would 400 on robinhood/mantle/ink/xlayer: /api/quote validates
 *     chainId against isChainId() = the app-chain labels (ethereum, arbitrum,
 *     base, taiko, bsc, polygon). The SEVEN testnet deployment chains live in
 *     layer-info.xTestnet.canonicalSet (EIP-155: 11155111, 84532, 421614,
 *     46630, 5003, 763373, 1952 — verified against deployments/*.json).
 *     FIX: two explicit planes. Tool inputs take the EIP-155 INTEGER id from
 *     skia_layer_info.supportedChains (quote plane). Every quote/swap result
 *     echoes `settlementChainId` (the testnet that actually settles). No names,
 *     no ambiguity, mainnet-proof.
 *
 *  2. unsignedIntent -> signedOrder (Kimi: "the field name undersells and the
 *     description contradicts itself"). The API field carries the FULLY SIGNED
 *     maker order (makerSignature, 65-byte EIP-712, SwapERC20 v4 domain).
 *     FIX: MCP output renames it signedOrder; description states it is signed,
 *     verifiable via ecrecover, and self-settleable.
 *
 *  3. "MEV-immune" -> honest claim (Kimi). The reveal tx still hits a public
 *     mempool; the protection is that the order is BOUND TO THE TAKER at
 *     signature time (senderWallet) and terms stay hidden until reveal.
 *     FIX: "frontrun-resistant: orders bound to the taker at signature time".
 *
 *  4. skia_reveal has NO idempotencyKey (Kimi: mixed signal). The settlement
 *     API has none; each commitment settles at most once (ALREADY_REVEALED
 *     guard, proven live) and on-chain re-execution reverts via the taker-keyed
 *     settlement. FIX: input is {commitId} only; the description documents the
 *     contract-level retry safety and points crash-resume at skia_order_status.
 *
 *  5. The 4337 lane is now DELIVERED, not just promised (Kimi: "add a tool or
 *     trim the tagline"). skia_onboard provisions an ERC-4337 SkiaAccount
 *     (counterfactual CREATE2 address, zero gas) and includes the paymaster
 *     context (entryPoint / accountFactory / paymaster) in its output; reveals
 *     from a smart wallet settle as paymaster-sponsored UserOperations.
 *     balanceUsd -> usdValueReference + valuationBasis (mock tokens, zero
 *     real value — never presented as dollars).
 *
 *  6. Tier/rebate state is labeled operator-attested (Kimi). Output carries an
 *     `attestation` object with the concrete audit trail (GET /api/tier/
 *     {agentId}/history) and the operator wallet from signedBuilderMessage.
 *
 *  7. signedBuilderMessage.verificationHint is CONCRETE (Kimi): builderWallet
 *     is served live; `scheme` documents the exact attestation construction
 *     (sha256-based, NOT ECDSA) — trust capital over inflation.
 */

export const SERVER_INFO = {
  name: "skia-mcp",
  title: "Skia Swap Relay (hosted)",
  version: "0.4.2", // 0.4.2: issue_invoice gains the optional counterpartyJurisdictions pass-through (the R-4 gate, work-order step 5)
} as const;

export const SERVER_DESCRIPTION =
  "Frontrun-resistant stablecoin swaps (quote -> commit -> reveal) across the Skia canonical testnet set (now nine chains incl. Unichain Sepolia 1301). EIP-712 signed maker orders, self-settlement escape hatch, ERC-4337 gas-abstracted onboarding (SkiaPaymaster-sponsored), free Sovereign layer and x402-paid Edge layer.";

export const SERVER_INSTRUCTIONS =
  "Call skia_layer_info FIRST: it renders both chain planes — supportedChains (quote plane, EIP-155 integers; use these as chainId in quote/swap) and testnetDeployments (the nine canonical testnets, EIP-155 11155111/84532/421614/46630/5003/763373/1952/10143/1301) plus the active settlementNetwork. Then: skia_onboard to provision a testnet wallet (smart = ERC-4337, gas sponsored by SkiaPaymaster), skia_get_quote, skia_commit, skia_reveal — or skia_swap for the one-shot. skia_registry reads the Capital State Registry (facts, not advice): what each asset is backed by, how capital is deployed, who can freeze/pause/upgrade, and which routes are phase-gated — reads NEVER gate, quotes remain the only executable numbers. For ANY order that did not come straight out of skia_get_quote (hand-built, third-party, or self-settled), run skia_check_order BEFORE broadcasting — it dry-runs the signed order against the settlement contract and pinpoints failure (the contract-level UNAUTHORIZED revert is overloaded three ways; the tool reports which path fired). Amounts are ALWAYS decimal strings, never JSON numbers. skia_reveal is single-shot: poll skia_order_status after transport errors instead of re-revealing. All tokens are testnet mocks with zero real value.";

const CHAIN_ID_SCHEMA = {
  type: "integer",
  // Quote-plane EIP-155 ids (mainnet ids per the server CHAINS map; robinhood
  // carries its live testnet id per the v0.4.5 note). Dormant keys stay listed
  // for backward compatibility; layer-info remains the source of truth.
  enum: [1, 42161, 8453, 46630, 5000, 57073, 196, 143, 130, 167000, 56, 137],
  description:
    "EIP-155 chain id of a QUOTE-PLANE app chain — exactly the chainIdNumeric values served by skia_layer_info.supportedChains (1 Ethereum, 42161 Arbitrum, 8453 Base, 46630 Robinhood, 5000 Mantle, 57073 Ink, 196 X Layer, 143 Monad, 130 Unichain; 167000/56/137 are dormant legacy keys). The chain that actually SETTLES is the active testnet from skia_layer_info.settlementNetwork and is echoed back as settlementChainId in every quote/swap result.",
} as const;

const ADDRESS_SCHEMA = {
  type: "string",
  pattern: "^0x[a-fA-F0-9]{40}$",
  description: "EVM address, 0x-prefixed, 20 bytes.",
} as const;

const DECIMAL_AMOUNT_SCHEMA = {
  type: "string",
  pattern: "^[0-9]+(\\.[0-9]+)?$",
  description:
    "Decimal string, e.g. \"100.5\". NEVER a JSON number — float coercion is exactly where token amounts corrupt.",
} as const;

const ERROR_SHAPE: Record<string, unknown> = {
  type: "object",
  properties: {
    code: { type: "string", description: "Machine-readable error code from the Skia API taxonomy (e.g. QUOTE_EXPIRED, ALREADY_REVEALED, RATE_LIMITED)." },
    message: { type: "string" },
    retryable: { type: "boolean" },
    guidance: { type: "string", description: "What to do next, written for an agent." },
    httpStatus: { type: "integer", description: "HTTP status the upstream Skia API returned (0 = transport failure)." },
    details: { type: "object", description: "Optional structured extras (e.g. the x402 payment request on 402)." },
  },
  required: ["code", "message", "retryable", "guidance"],
};

const SIGNED_ORDER_SCHEMA: Record<string, unknown> = {
  type: "object",
  description:
    "The maker's SIGNED EIP-712 order (AirSwap SwapERC20 v4 domain) — verifiable on-chain via ecrecover against signerWallet and self-settleable by the taker if this API is unavailable. Feed it back EXACTLY (byte-for-byte) into skia_commit; uint256 fields are base-unit strings.",
  properties: {
    nonce: { type: "string", description: "uint256 base units — maker order nonce (sender-keyed at settlement)." },
    expiry: { type: "string", description: "uint256 unix seconds — on-chain order expiry." },
    signerWallet: { type: "string", description: "Maker = Skia relayer." },
    signerToken: { type: "string", description: "Token the maker sells = the taker's buy token (address)." },
    signerAmount: { type: "string", description: "uint256 base units of signerToken." },
    protocolFee: { type: "string", description: "uint256 bps — protocol fee (fee-on-signer)." },
    senderWallet: { type: "string", description: "The taker, bound AT SIGNATURE TIME (frontrun resistance). 0x0000…0000 = permissionless order." },
    senderToken: { type: "string", description: "Token the taker sells (address)." },
    senderAmount: { type: "string", description: "uint256 base units of senderToken." },
    signature: { type: "string", description: "65-byte r||s||v EIP-712 maker signature (SwapERC20 v4 domain, chainIdNumeric = settlementChainId)." },
    signatureType: { type: "integer", enum: [0], description: "0 = EIP-712." },
  },
  required: [
    "nonce", "expiry", "signerWallet", "signerToken", "signerAmount", "protocolFee",
    "senderWallet", "senderToken", "senderAmount", "signature", "signatureType",
  ],
};

export interface ToolManifest {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  annotations: {
    title?: string;
    readOnlyHint?: boolean;
    idempotentHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
  };
}

export const TOOLS: ToolManifest[] = [
  {
    name: "skia_layer_info",
    title: "Get Skia layer metadata",
    description:
      "Discover the Skia deployment. Use FIRST. Renders BOTH chain planes: supportedChains (the quote plane — EIP-155 integers to pass as chainId to quote/swap) and testnetDeployments (the nine canonical testnets the contracts are deployed on, byte-identical CREATE2 addresses). Also returns the active settlementNetwork, supported tokens, the signed builder attestation, and the protocol's own honesty labels (real vs simulated). AUTHORIZATION MODEL (open wallet-keyed delegation, documented as a feature): authorizeSigner/authorizeSender are PUBLIC (no allowlist, no gatekeeper) — session keys and custodians can co-sign, relayers and agents can submit on a maker's behalf, swapAnySender needs NO authorization link at all, and non-relayer makers can settle directly: the API is an accelerator, not a gatekeeper. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        layers: {
          type: "array",
          description: "Deployment layers. Edge = x402-paid; Sovereign = free.",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              deploymentLayer: { type: "string", enum: ["edge", "sovereign"] },
              monetizationModel: { type: "string" },
              rateLimitPolicy: { type: "string" },
            },
          },
        },
        supportedChains: {
          type: "array",
          description: "QUOTE PLANE — pass these EIP-155 integers as chainId to skia_get_quote / skia_swap.",
          items: {
            type: "object",
            properties: {
              chainId: { type: "integer", description: "EIP-155 id of the app chain." },
              name: { type: "string" },
            },
          },
        },
        settlementNetwork: {
          type: "object",
          nullable: true,
          description:
            "The ACTIVE settlement network the quote plane currently settles on (a canonical testnet in dev/testnet posture). Its chainIdNumeric is the EIP-712 domain id inside signedOrder.",
          properties: {
            key: { type: "string" },
            chainId: { type: "integer" },
            rpc: { type: "string" },
            explorer: { type: "string", nullable: true },
            note: { type: "string" },
          },
        },
        testnetDeployments: {
          type: "array",
          description:
            "DEPLOYMENT PLANE — the canonical deployment matrix (v0.2.0 cutover, extended as chains join). Byte-identical addresses on every chain via universal proxy -> SkiaFactory -> CREATE2. EIP-155 ids: 11155111 ethereum-sepolia, 84532 base-sepolia, 421614 arbitrum-sepolia, 46630 robinhood-testnet, 5003 mantle-sepolia, 763373 ink-sepolia, 1952 xlayer-testnet, 1301 unichain-sepolia.",
          items: {
            type: "object",
            properties: {
              key: { type: "string" },
              chainId: { type: "integer" },
              nativeSymbol: { type: "string" },
              explorer: { type: "string", nullable: true },
              swapErc20: { type: "string" },
              paymaster: { type: "string", nullable: true },
              registryTxHashesCaptured: { type: "boolean", description: "false = some creation tx hashes were lost to L2 hasCode races; addresses are still canonical." },
            },
          },
        },
        canonicalAddresses: {
          type: "object",
          nullable: true,
          description: "One address set for ALL chains (deterministic deployment): factory, swapErc20, paymaster.",
          properties: {
            factory: { type: "string" },
            swapErc20: { type: "string" },
            paymaster: { type: "string", nullable: true },
          },
        },
        supportedTokens: { type: "array", items: { type: "string" } },
        signedBuilderMessage: {
          type: "object",
          description: "Operator attestation. verificationHint.scheme documents the EXACT construction — verify, don't trust.",
          properties: {
            message: { type: "string" },
            signature: { type: "string" },
            verificationHint: {
              type: "object",
              properties: {
                builderWallet: ADDRESS_SCHEMA,
                scheme: { type: "string", description: "Concrete attestation scheme (which address, which construction)." },
                nostrPubkey: { type: "string" },
                ipfsCid: { type: "string" },
                torOnionHash: { type: "string" },
                validUntil: { type: "string" },
              },
            },
          },
        },
        honesty: {
          type: "object",
          description: "The protocol's own live labels: what is cryptographically real vs simulated in the current posture. Read it.",
          properties: {
            real: { type: "array", items: { type: "string" } },
            simulated: { type: "array", items: { type: "string" } },
            custodyWarning: { type: "string" },
          },
        },
      },
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "skia_get_quote",
    title: "Request an RFQ quote",
    description:
      "Request a binding quote. Returns quoteId, pricing, and signedOrder — the maker's SIGNED EIP-712 order (self-settleable on-chain if this API disappears; verifiable via ecrecover). Frontrun-resistant by construction: pass walletAddress so the order binds to the taker at signature time and terms stay hidden behind a commitment until reveal. Sovereign layer is free (rate-limited). Edge layer is x402-paid — with autoPay:true this server settles the payment and retries once (x402 settlement is SIMULATED on testnet); on testnet the Edge spend is therefore zero-value dust. The signature covers the NESTED OrderERC20 encodeType (docs/settlement-interface-reference.md §3) — verify externally sourced orders with skia_check_order before committing.",
    inputSchema: {
      type: "object",
      properties: {
        chainId: CHAIN_ID_SCHEMA,
        tokenIn: { type: "string", description: "Token to sell: symbol (e.g. \"USDC\") or a known token address." },
        tokenOut: { type: "string", description: "Token to buy: symbol or known token address. MUST differ from tokenIn." },
        amountIn: DECIMAL_AMOUNT_SCHEMA,
        walletAddress: {
          ...ADDRESS_SCHEMA,
          description:
            "The taker wallet (from skia_onboard). RECOMMENDED: binds the signed order to this taker at signature time (frontrun resistance) and is required for skia_commit through this server. Omit only for a deliberately permissionless order (senderWallet 0x0 — any taker may reveal).",
        },
        layer: { type: "string", enum: ["sovereign", "edge"], default: "sovereign", description: "Sovereign = free, rate-limited. Edge = x402-paid." },
        autoPay: { type: "boolean", default: false, description: "Edge only: settle the x402 payment and retry once. SIMULATED settlement on testnet (zero real value moves)." },
      },
      required: ["chainId", "tokenIn", "tokenOut", "amountIn"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        quoteId: { type: "string" },
        chainId: { type: "integer", description: "Echo of the quote-plane app chain." },
        settlementChainId: { type: "integer", description: "EIP-155 id of the chain that actually settles (the EIP-712 domain of signedOrder)." },
        tokenIn: { type: "string" },
        tokenOut: { type: "string" },
        amountIn: { type: "string" },
        amountOut: { type: "string", description: "Decimal string — what the taker receives." },
        rate: { type: "string" },
        dynamicFeeApplied: { type: "string", description: "Desk spread, e.g. \"14.38 bps\"." },
        tier: { type: "string", enum: ["Bronze", "Silver", "Gold", "None"] },
        expiry: { type: "string", format: "date-time", description: "ISO — quote AND commitment expiry; commit before this." },
        layer: { type: "string", enum: ["sovereign", "edge"] },
        signedOrder: SIGNED_ORDER_SCHEMA,
        permissionless: { type: "boolean", description: "true = senderWallet is 0x0; any taker may reveal. false = bound to walletAddress at signature time." },
        payment: { type: "object", nullable: true, description: "Edge + autoPay: the confirmed x402 payment verification." },
      },
      required: ["quoteId", "chainId", "settlementChainId", "amountOut", "expiry", "signedOrder"],
    },
    annotations: { readOnlyHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "skia_commit",
    title: "Commit to a quote (frontrun resistance starts here)",
    description:
      "Lock a quote by publishing its keccak256 commitment (EVM-encoded preimage: order fields + commitNonce + expiry — computed server-side via POST /commitment-hash). IDEMPOTENT AT THIS SERVER: the same quote + commitNonce always returns the SAME commitId (the settlement API itself is create-per-call; this server deduplicates so agent retries are safe). After commit, the terms are hidden and reveal must happen before revealDeadline.",
    inputSchema: {
      type: "object",
      properties: {
        quote: { type: "object", description: "The FULL output object of skia_get_quote (pass it through unchanged)." },
        commitNonce: {
          type: "string",
          description: "Optional 32-byte hex anti-replay value. Generated and persisted by this server when omitted — store whatever is returned; reveal depends on it.",
        },
        idempotencyKey: {
          type: "string",
          description: "Optional retry key. Default: sha256(quoteId|senderWallet|commitNonce). Same key -> same commitId, never a duplicate commitment.",
        },
      },
      required: ["quote"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        commitId: { type: "string" },
        status: { type: "string", enum: ["committed"] },
        revealDeadline: { type: "string", format: "date-time", description: "ISO — call skia_reveal BEFORE this." },
        commitmentHash: { type: "string", description: "keccak256(abi.encodePacked(address,address,uint256,address,address,uint256,bytes32,uint256)) — EVM-real." },
        commitNonce: { type: "string", description: "bytes32 — persisted by this server; the reveal depends on it." },
        expiresInSec: { type: "integer" },
        idempotentReplay: { type: "boolean", description: "true = this is the ORIGINAL commitId returned for a retried call." },
        retrySafety: { type: "string" },
      },
      required: ["commitId", "status", "revealDeadline", "commitmentHash"],
    },
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "skia_reveal",
    title: "Reveal and settle a committed quote",
    description:
      "Reveal the committed order and settle it. SINGLE-SHOT — input is the commitId only (this server holds the signed order and commitNonce from skia_commit). NO idempotency key, deliberately: retry safety lives in the PROTOCOL, not the API. Each commitment settles at most once — a repeated reveal fails with ALREADY_REVEALED before anything executes — and on-chain, a settled order cannot re-execute because the taker-bound settlement is nonce-keyed at SwapERC20. After a transport failure or crash, do NOT re-reveal blindly: poll skia_order_status, which is the resume point. Must be called before revealDeadline (410 COMMIT_EXPIRED after). IF THE CONTRACT REVERTS UNAUTHORIZED: that revert is overloaded THREE ways (bad signature incl. the nested-typehash trap / wrong msg.sender / missing authorization link) — run skia_check_order to pinpoint which path fired before re-attempting; a distinct revert split (SIGNATURE_INVALID / SENDER_MISMATCH / SIGNER_NOT_AUTHORIZED) is a filed CV-1 forward contract.",
    inputSchema: {
      type: "object",
      properties: {
        commitId: { type: "string", description: "The commitId from skia_commit." },
      },
      required: ["commitId"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        orderId: { type: "string", description: "Use with skia_order_status to resume after crashes." },
        txHash: { type: "string", description: "Settlement transaction (receipt-verified when onChain)." },
        status: { type: "string", enum: ["executed"] },
        onChain: { type: "boolean", description: "true = real SwapERC20 transaction (or paymaster-sponsored UserOperation) on settlementChainId; false = DB-simulated settlement in the current posture. The label is always honest." },
        blockNumber: { type: "integer", nullable: true },
        explorerUrl: { type: "string", nullable: true },
        entryPoint: { type: "string", enum: ["swap", "swapAnySender"], nullable: true },
        gasLane: { type: "string", enum: ["eoa", "erc-4337-paymaster", "simulated"], description: "erc-4337-paymaster = the taker held ZERO gas; SkiaPaymaster sponsored the UserOperation." },
        settlement: {
          type: "object",
          properties: {
            chainId: { type: "string" },
            soldToken: { type: "string" },
            soldAmount: { type: "string" },
            boughtToken: { type: "string" },
            boughtAmount: { type: "string" },
          },
        },
      },
      required: ["orderId", "txHash", "status", "onChain", "settlement", "gasLane"],
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: true, openWorldHint: true },
  },
  {
    name: "skia_swap",
    title: "One-shot frontrun-resistant swap",
    description:
      "Full quote -> commit -> reveal in one call, with deadline management and AT MOST ONE automatic re-quote if the quote expires mid-flight. USE THIS unless you need stepwise control (human confirmation gates between stages). Frontrun-resistant: the signed order binds walletAddress (the taker) at signature time and terms stay hidden until reveal. Moves real testnet value: validate chain/tokens/amount with the principal before calling. Gas: a smart wallet (skia_onboard walletType 'smart') settles as a paymaster-sponsored ERC-4337 UserOperation — the taker needs zero gas. If settlement fails UNAUTHORIZED, run skia_check_order: the contract-level revert is overloaded three ways and the tool reports which path fired.",
    inputSchema: {
      type: "object",
      properties: {
        chainId: CHAIN_ID_SCHEMA,
        tokenIn: { type: "string", description: "Symbol or known token address." },
        tokenOut: { type: "string", description: "Symbol or known token address. MUST differ from tokenIn." },
        amountIn: DECIMAL_AMOUNT_SCHEMA,
        walletAddress: {
          ...ADDRESS_SCHEMA,
          description: "REQUIRED — the taker. One-shot settlement needs a bound order and a registered custodial wallet (skia_onboard).",
        },
        layer: { type: "string", enum: ["sovereign", "edge"], default: "sovereign" },
        autoPay: { type: "boolean", default: false, description: "Edge only: settle the (simulated) x402 payment automatically." },
      },
      required: ["chainId", "tokenIn", "tokenOut", "amountIn", "walletAddress"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["settled"] },
        quoteId: { type: "string" },
        commitId: { type: "string" },
        orderId: { type: "string" },
        txHash: { type: "string" },
        onChain: { type: "boolean" },
        blockNumber: { type: "integer", nullable: true },
        explorerUrl: { type: "string", nullable: true },
        entryPoint: { type: "string", enum: ["swap", "swapAnySender"], nullable: true },
        gasLane: { type: "string", enum: ["eoa", "erc-4337-paymaster", "simulated"] },
        settlement: {
          type: "object",
          properties: {
            chainId: { type: "string" },
            soldToken: { type: "string" },
            soldAmount: { type: "string" },
            boughtToken: { type: "string" },
            boughtAmount: { type: "string" },
          },
        },
        timeline: {
          type: "array",
          items: {
            type: "object",
            properties: {
              step: { type: "string", enum: ["quote", "commit", "reveal"] },
              at: { type: "string", format: "date-time" },
              ok: { type: "boolean" },
              detail: { type: "string" },
            },
          },
        },
      },
      required: ["status", "orderId", "txHash", "onChain", "settlement", "timeline"],
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: true, openWorldHint: true },
  },
  {
    name: "skia_portfolio",
    title: "Wallet balances and tier",
    description:
      "Balances, tier and 4337 account facts for a wallet across all chains. VALUATION HONESTY (testnet): usdValueReference is computed from fixed reference rates on MOCK tokens — it is a bookkeeping figure, NOT dollars; tokens have zero real value. Use to pre-flight quotes (sufficient balance?) and to confirm settlement deltas. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        walletAddress: ADDRESS_SCHEMA,
        chainId: { ...CHAIN_ID_SCHEMA, description: "Optional: filter balances to one quote-plane app chain." },
      },
      required: ["walletAddress"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        walletAddress: { type: "string" },
        balances: {
          type: "array",
          items: {
            type: "object",
            properties: {
              chain: { type: "string", description: "App-chain label." },
              chainId: { type: "integer", nullable: true, description: "EIP-155 id when the chain is on the quote plane." },
              token: { type: "string" },
              amount: { type: "string" },
              usdValueReference: { type: "string", description: "Reference-rate valuation of a MOCK token — zero real value." },
              tokenAddress: { type: "string" },
              source: { type: "string", enum: ["on-chain", "simulated"], description: "on-chain = read from the settlement chain (source of truth)." },
            },
          },
        },
        totalUsdReference: { type: "string", description: "Sum of reference valuations — NOT dollars." },
        valuationBasis: { type: "string", description: "Exactly how usdValueReference is computed and why it is not dollars." },
        custody: { type: "string", enum: ["server-custodial", "simulated", "external"] },
        custodyWarning: { type: "string" },
        walletType: { type: "string", enum: ["eoa", "smart"] },
        smartAccount: {
          type: "object",
          nullable: true,
          description: "ERC-4337 facts when walletType = smart.",
          properties: {
            kind: { type: "string" },
            deployed: { type: "boolean", description: "false = counterfactual; deploys lazily with the first sponsored UserOperation." },
            entryPoint: { type: "string" },
            accountFactory: { type: "string" },
            paymaster: { type: "string" },
            accountSalt: { type: "string" },
            sessionKeys: { type: "array", items: { type: "object" } },
          },
        },
        tier: {
          type: "object",
          properties: {
            currentTier: { type: "string", enum: ["Bronze", "Silver", "Gold", "None"] },
            volume24h: { type: "string" },
          },
        },
        settlementNetwork: { type: "object", nullable: true },
      },
      required: ["walletAddress", "balances", "valuationBasis", "custody"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "skia_tier_status",
    title: "Agent tier and rebate progress",
    description:
      "Current tier (Bronze/Silver/Gold), 24h paid quotes, 24h volume and progress to the next tier. TRUST MODEL (v0.2.0): tier state is OPERATOR-ATTESTED off-chain bookkeeping — the output says so and points at the concrete verification path (the audit-trail endpoint and on-chain settlement volume), so agents can verify rather than trust. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        agentId: { ...ADDRESS_SCHEMA, description: "The agent's wallet address. This server authenticates as agentId (testnet bearer = address-as-identity), so agents can only read their own tier." },
      },
      required: ["agentId"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        agentId: { type: "string" },
        currentTier: { type: "string", enum: ["Bronze", "Silver", "Gold", "None"] },
        paidQuotes24h: { type: "integer" },
        volume24h: { type: "string" },
        fraudScore: { type: "integer", description: "Reserved, always 0 in v1.6.3." },
        latencyScoreMs: { type: "integer", description: "Reserved, always 0 in v1.6.3." },
        nextThreshold: {
          type: "object",
          nullable: true,
          properties: {
            tier: { type: "string" },
            threshold: { type: "string", description: "24h volume (USD-reference) required." },
            rebateRate: { type: "string", description: "e.g. \"1%\". Rebates are feature-flagged (planned v1.8.0) — rates are informational." },
          },
        },
        progressPct: { type: "number" },
        attestation: {
          type: "object",
          description: "Concrete trust surface for the operator-bookkeeping numbers.",
          properties: {
            basis: { type: "string" },
            auditTrail: { type: "string", description: "GET /api/tier/{agentId}/history — tier transitions with auditId, oldTier, newTier, metricsSnapshot, effectiveAt." },
            crossCheck: { type: "string", description: "Independent derivation from on-chain settlements." },
            operatorWallet: { type: "string", description: "The attesting operator (signedBuilderMessage.builderWallet)." },
          },
        },
      },
      required: ["agentId", "currentTier", "paidQuotes24h", "volume24h", "attestation"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "skia_order_status",
    title: "Check order/commit status (crash-resume point)",
    description:
      "Resume point after ANY crash or transport failure. commitId -> commitment state held by this server (committed/revealed + revealDeadline + settlement tx when known). orderId -> settled trade facts (requires the taker's walletAddress, or prior local knowledge). If a reveal timed out: poll here FIRST — never re-reveal a possibly-settled commitId.",
    inputSchema: {
      type: "object",
      properties: {
        commitId: { type: "string", description: "From skia_commit (this server can always resolve its own commits)." },
        orderId: { type: "string", description: "From skia_reveal / skia_swap." },
        walletAddress: { ...ADDRESS_SCHEMA, description: "Required with orderId when the flow did not run through this server." },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        kind: { type: "string", enum: ["commit", "order"] },
        status: { type: "string", enum: ["committed", "revealed", "settled", "expired", "not_found"] },
        revealDeadline: { type: "string", nullable: true },
        chainId: { type: "integer", nullable: true },
        txHash: { type: "string", nullable: true },
        onChain: { type: "boolean", nullable: true },
        explorerUrl: { type: "string", nullable: true },
        settlement: { type: "object", nullable: true },
        nextAction: { type: "string", description: "What an agent should do in this state." },
      },
      required: ["id", "kind", "status", "nextAction"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "skia_onboard",
    title: "Provision a testnet agent wallet (gas-abstracted)",
    description:
      "Create a server-custodial TESTNET wallet and tap the faucet. walletType 'smart' (default) provisions an ERC-4337 SkiaAccount: the address is computed COUNTERFACTUALLY (CREATE2 over owner+salt+canonical EntryPoint v0.7 — identical on every chain, zero gas), the account deploys lazily with the first sponsored UserOperation, and ALL gas is paid by SkiaPaymaster — the agent never needs native tokens. The output includes the full paymaster context (entryPoint, accountFactory, paymaster). walletType 'eoa' is the classic sovereignty escape hatch. TESTNET CUSTODIAL: the server holds the key (dev storage) — never for mainnet value. Creates a NEW wallet on every call.",
    inputSchema: {
      type: "object",
      properties: {
        walletType: { type: "string", enum: ["smart", "eoa"], default: "smart", description: "smart = ERC-4337 SkiaAccount (sponsored gas); eoa = classic key." },
        label: { type: "string", maxLength: 64, description: "Optional short label." },
        faucet: { type: "boolean", default: true, description: "Tap the test faucet (USDC + USDT) after creation." },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        address: ADDRESS_SCHEMA,
        walletType: { type: "string", enum: ["smart", "eoa"] },
        custody: { type: "string", description: "Always 'server-custodial' on testnet — with the warning." },
        testnetWarning: { type: "string" },
        counterfactualAddress: { type: "string", nullable: true },
        accountSalt: { type: "string", nullable: true },
        erc4337: {
          type: "object",
          nullable: true,
          description: "The 4337 lane facts (paymaster context, per the honest-labeling discipline).",
          properties: {
            entryPoint: { type: "string", description: "Canonical EntryPoint v0.7 (0x0000000071727De22E5E9d8BAf0edAc6f37da032)." },
            entryPointKind: { type: "string" },
            accountFactory: { type: "string" },
            paymaster: { type: "string", description: "SkiaPaymaster — sponsors the settlement UserOperation." },
            addressFormula: { type: "string" },
            gasNote: { type: "string" },
          },
        },
        faucet: { type: "object", nullable: true, properties: { mode: { type: "string", enum: ["on-chain", "simulated"] }, fauceted: { type: "array", items: { type: "string" } }, amounts: { type: "object" } } },
        faucetError: { type: "string", nullable: true },
        balances: { type: "array", items: { type: "object" } },
        settlementNetwork: { type: "object", nullable: true },
        nextSteps: { type: "array", items: { type: "string" } },
      },
      required: ["address", "walletType", "custody", "testnetWarning"],
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "skia_check_order",
    title: "Preflight a signed order against the settlement contract (dryRun)",
    description:
      "Contract-level preflight BEFORE any broadcast — backed by the @skia-money/sdk dryRun helper; the bridge until the on-chain check() view ships (CV-1 forward contract). Pure eth_call: moves nothing, costs nothing. Runs, in order: (1) STRUCTURAL checks — expiry vs clock, sender/entry-point shape (swap needs a bound sender; swapAnySender needs sender = 0x0), SELF_SWAP, zero tokens/amounts, fee cap (1000 bps), signature length; (2) DIGEST SELF-CHECK — the NESTED OrderERC20 encodeType digest computed locally vs the deployed hashOrderCore (0x322e6d1a) and hashOrder (0x8c51e6d0) getters, plus a local ecrecover of the maker signature — this is the signing-trap detector (hashing the deployed typehash VALUE over flat fields reverts UNAUTHORIZED and looks like an authorization failure); (3) NONCE check — nonceUsed(taker, nonce) against the CALLER-keyed bitmap; (4) SIMULATION — eth_call of swap()/swapAnySender() with the revert string decoded and mapped through the published taxonomy (NONCE_ALREADY_USED, EXPIRY_PASSED, SELF_SWAP, INVALID_SENDER, …; UNAUTHORIZED carries the full 3-way self-diagnosis: bad signature / wrong msg.sender / missing authorization link — diagnose in that order). Takes the DEPLOYMENT-plane chainId (one of the nine canonical testnets) because it validates against the settlement CONTRACT, not the quote plane. Use for hand-built, third-party, or self-settled orders; for orders produced by skia_get_quote this is still worth one call before a big amount. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        settlementChainId: {
          type: "integer",
          enum: [11155111, 84532, 421614, 46630, 5003, 763373, 1952, 1301],
          description:
            "EIP-155 id of the canonical TESTNET the order settles on (DEPLOYMENT plane — the EIP-712 domain id inside the signature): 11155111 ethereum-sepolia, 84532 base-sepolia, 421614 arbitrum-sepolia, 46630 robinhood-testnet, 5003 mantle-sepolia, 763373 ink-sepolia, 1952 xlayer-testnet, 1301 unichain-sepolia.",
        },
        signedOrder: {
          type: "object",
          description:
            "The FULLY SIGNED 11-field order (same shape as skia_get_quote's signedOrder). uint256 fields are BASE-UNIT strings (no decimals). The signature must be the 65-byte r||s||v EIP-712 (nested encodeType) over this exact field set.",
          properties: {
            nonce: { type: "string", description: "uint256 base units." },
            expiry: { type: "string", description: "uint256 unix seconds." },
            signerWallet: ADDRESS_SCHEMA,
            signerToken: ADDRESS_SCHEMA,
            signerAmount: { type: "string", description: "uint256 base units — what the maker sells." },
            protocolFee: { type: "string", description: "uint256 bps, carried inside the signature; charged to the SIGNER on top of signerAmount (fee-on-signer)." },
            senderWallet: ADDRESS_SCHEMA,
            senderToken: ADDRESS_SCHEMA,
            senderAmount: { type: "string", description: "uint256 base units — what the taker sells." },
            signature: { type: "string", description: "65-byte r||s||v EIP-712 maker signature (0x-prefixed hex)." },
            signatureType: { type: "integer", enum: [0], description: "0 = EIP-712." },
          },
          required: [
            "nonce", "expiry", "signerWallet", "signerToken", "signerAmount", "protocolFee",
            "senderWallet", "senderToken", "senderAmount", "signature", "signatureType",
          ],
          additionalProperties: false,
        },
        entryPoint: {
          type: "string",
          enum: ["swap", "swapAnySender"],
          default: "swap",
          description:
            "swap = sender-bound settlement (caller must be the bound senderWallet or a signer-authorized party; senderWallet must be non-zero). swapAnySender = permissionless (senderWallet MUST be 0x0; NO authorization link needed; the CALLER is the taker and burns the nonce under their own bitmap).",
        },
        callerAddress: {
          ...ADDRESS_SCHEMA,
          description:
            "msg.sender for the simulated call — the address that WILL submit. Defaults to senderWallet. Pass it when an authorized third party (agent, relayer, custodian) submits on the maker's behalf: the UNAUTHORIZED diagnosis then checks caller identity and authorization links against THIS address, and the nonce bitmap check uses it.",
        },
      },
      required: ["settlementChainId", "signedOrder"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        ok: { type: "boolean", description: "true = structurally valid, digest matches the deployed contract, signature recovers to signerWallet, nonce fresh, simulated settlement completed without revert. Re-run immediately before broadcasting." },
        chainId: { type: "integer" },
        chainLabel: { type: "string", nullable: true },
        rpcUrl: { type: "string", description: "The RPC the preflight ran against (SKIA_EVM_RPC_<KEY> overrides honored)." },
        entryPoint: { type: "string", enum: ["swap", "swapAnySender"] },
        caller: { type: "string", description: "msg.sender used for the simulation and the nonce-bitmap check." },
        takerForNonceBitmap: { type: "string", description: "The address whose bitmap burns (CALLER-keyed today; CV-1 re-key to signerWallet pending)." },
        localChecks: {
          type: "array",
          description: "Structural/digest/nonce failures found BEFORE simulation. Empty = clean so far.",
          items: {
            type: "object",
            properties: {
              code: { type: "string", description: "Taxonomy-aligned: EXPIRY_PASSED, INVALID_SENDER, SENDER_NOT_NULL, SELF_SWAP, INVALID_SIGNER, INVALID_TOKEN, INVALID_AMOUNT, INVALID_FEE, INVALID_SIGNATURE, SIGNATURE_INVALID_LOCAL, DIGEST_MISMATCH_CORE, DIGEST_MISMATCH_DOMAIN, NONCE_ALREADY_USED." },
              message: { type: "string" },
              guidance: { type: "string" },
            },
            required: ["code", "message"],
          },
        },
        digest: {
          type: "object",
          description: "The signing-trap detector: local nested-encodeType digest vs the deployed getters.",
          properties: {
            localDigest: { type: "string" },
            localCoreHash: { type: "string" },
            onChainCoreHash: { type: "string", nullable: true },
            onChainFullHash: { type: "string", nullable: true },
            coreMatches: { type: "boolean", nullable: true },
            fullMatches: { type: "boolean", nullable: true },
            signerRecovered: { type: "string", nullable: true, description: "Address recovered locally from the signature over the nested digest." },
            recoveredAddressMatchesSigner: { type: "boolean", nullable: true },
            encodeType: { type: "string", description: "The canonical nested encodeType (primary struct first, referenced structs alphabetical)." },
          },
          required: ["localDigest", "localCoreHash", "coreMatches", "fullMatches", "encodeType"],
        },
        nonce: {
          type: "object",
          properties: {
            taker: { type: "string" },
            nonceUsed: { type: "boolean", nullable: true },
            note: { type: "string" },
          },
          required: ["taker", "nonceUsed", "note"],
        },
        simulation: {
          type: "object",
          properties: {
            ok: { type: "boolean" },
            skipped: { type: "boolean", description: "true = local checks already failed; fix those first (the simulated revert would only restate them)." },
            skipReason: { type: "string", nullable: true },
            revert: {
              type: "object",
              nullable: true,
              description: "Mapped revert — taxonomy-shaped; UNAUTHORIZED carries the full ordered self-diagnosis and names the CV-1 split (SIGNATURE_INVALID / SENDER_MISMATCH / SIGNER_NOT_AUTHORIZED).",
              properties: {
                code: { type: "string" },
                when: { type: "string" },
                retryable: { type: "boolean" },
                guidance: { type: "string" },
                source: { type: "string", enum: ["contract-revert", "erc20-revert", "custom-error", "undecoded"] },
              },
              required: ["code", "when", "retryable", "guidance", "source"],
            },
          },
          required: ["ok", "skipped"],
        },
        headerNote: { type: "string" },
      },
      required: ["ok", "chainId", "entryPoint", "caller", "localChecks", "digest", "nonce", "simulation", "headerNote"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "skia_registry",
    title: "Capital State Registry (facts, not advice)",
    description: "Read-only asset/route registry (schema v0.2.0 — the capability-graph declaration extension, RFC docs/phase2/capital-state-registry-rfc-v0.1.md + R-CG1..R-CG5): six attested properties per asset — exposure, capitalState, backing, yield (integer bps, R5, never a float), control facts (who can freeze/pause/upgrade — never adjectives), reach, mechanics (a HARD settlement filter) — plus the v0.2.0 assurance axes — legalClass (verified = citation-backed; Robinhood Stock Tokens are tokenized-debt-security, Reg S restrictions encoded as data; the registry ENCODES restrictions, it does NOT enforce them), oracleProvenance (LIVE, degrades past its own verifyCadenceSeconds — the Tydro rule), opinion (DIRECTIONAL OPINION, NOT FACT: dated, namespaced, never executable, never an input to quotes), verificationRefs — plus routes carrying venue + venueRelationship (whitelabel != native trust), capabilityState, and the F0-F4 activationTier (flags gate ACTIVATION, not EXISTENCE; TIER_GATED refuses dormant rows). keyed by (chainId, symbol). FACTS, NOT ADVICE: no recommendation surface; quotes remain the only executable numbers. Gated routes appear with executableNow:false — reads NEVER gate (501 PHASE_GATED lives on execution paths only). Fixture provenance is in-row: the ERC-4626 vault rows (MOCKYUSD instant-exit 300 bps / MOCKSTKUSD 3-day-exit 900 bps) carry compiled-artifact pins until deterministic deploy (forge CI gate). Attestation envelope: RFC 8785 (JCS) payloadHash (RA-1), required validUntil <= 24h (RA-2), semver registryVersion (RA-3); signer/signature null in keyless dev posture (RA-4 decision open). Vectors: bun run registry:attestation-vectors; driver: bun run registry:first-test.",
    inputSchema: {
      type: "object",
      properties: {
        chainId: {
          description: "App-chain label or EIP-155 number (same namespace as every other tool). Dormant chains return an empty result with a friendly note — reads never gate, never throw.",
          anyOf: [
            {
              enum: ["ethereum", "arbitrum", "base", "robinhood", "mantle", "ink", "xlayer", "unichain", "taiko", "bsc", "polygon"],
            },
            {
              type: "integer",
              enum: [
                1,
                42161,
                8453,
                5000,
                57073,
                196,
                130,
                46630,
                167000,
                56,
                137,
                11155111,
                421614,
                84532,
                46630,
                5003,
                763373,
                1952,
                1301,
              ],
            },
          ],
        },
        symbol: {
          type: "string",
          description: "Uppercase symbol filter, e.g. USDC | MOCKYUSD | MOCKSTKUSD (case-insensitive on the wire).",
        },
        exposure: {
          type: "string",
          enum: ["USD", "EUR", "BTC", "ETH"],
          description: "What the asset tracks.",
        },
        capitalState: {
          type: "string",
          enum: ["IDLE", "YIELD_ACCRUING", "STAKED", "WRAPPED"],
          description: "How capital is deployed.",
        },
        includeGated: {
          type: "boolean",
          description: "Include phase-gated routes (default true — visibility without executability).",
        },
        includeDeprecated: {
          type: "boolean",
          description: "Include deprecated rows (default false; rows are marked, never removed).",
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        attestation: {
          type: "object",
          properties: {
            registryVersion: {
              type: "string",
              description: "Semver (RA-3): additive members bump patch/minor; breaking changes bump major.",
            },
            payloadHash: {
              type: "string",
              description: "keccak256 over the RFC 8785 (JCS) canonical JSON of assets[]+routes[] MINUS read-computed fields (executableNow, stale, staleDetail, note, envelope, sameExposure) — RA-1. ETag value once the REST route ships.",
            },
            signedAt: {
              type: "string",
              description: "Unix-seconds string.",
            },
            signer: {
              type: "string",
              nullable: true,
              description: "Builder wallet per the signed-builder-message mechanism — null in keyless dev posture (RA-4 decision open).",
            },
            signature: {
              type: "string",
              nullable: true,
              description: "null until RA-4 lands and seeds return; payloadHash stays verifiable regardless.",
            },
            validUntil: {
              type: "string",
              description: "Unix-seconds string; REQUIRED; TTL <= 24h (RA-2). Clients fail closed on expiry.",
            },
          },
          required: ["registryVersion", "payloadHash", "signedAt", "signer", "signature", "validUntil"],
        },
        stale: {
          type: "boolean",
          description: "true when any volatile field exceeds its TTL at read (RA-5: breached groups degrade to null — honest emptiness over stale data).",
        },
        staleDetail: {
          type: "array",
          items: {
            type: "object",
            properties: {
              group: {
                type: "string",
                enum: ["yield", "backing", "control", "reach"],
              },
              symbol: {
                type: "string",
              },
              ageSeconds: {
                type: "integer",
              },
              breach: {
                type: "boolean",
              },
            },
            required: ["group", "symbol", "ageSeconds", "breach"],
          },
        },
        note: {
          type: "string",
          nullable: true,
          description: "Dormant-query promise + attestation posture (RA-7).",
        },
        assets: {
          type: "array",
          items: {
            type: "object",
            description: "RegistryAsset per RFC §6.2 + RA-5 optional asOf/source on backing/reach: identity (chainId, symbol, displayName, contractAddress null⇔accepted-undeployed), exposure, capitalState, backing|null (model incl. erc4626, underlyingSymbol, counterparty — null IS the fact for thin rows), yield|null (source, accrual none|appreciating|rebasing, integer rateBps, asOf), control|null (freeze/pause authority, upgradeability, transferRestrictions — citable facts), reach|null, mechanics|null (decimals, rebasing, transferFeeBps, hooked, permitSupported — the HARD filter), deployment (canonical|accepted-undeployed|external-live|external-proposed), listingStatus, deprecatedAt (rows marked, never removed), lastUpdatedAt, freshnessClass.",
            properties: {
              chainId: {
                description: "App-chain label or EIP-155 id of the asset's chain.",
              },
              symbol: {
                type: "string",
                description: "Uppercase symbol (the row key together with chainId).",
              },
              displayName: {
                type: "string",
                description: "Human-readable name.",
              },
              contractAddress: {
                type: "string",
                nullable: true,
                description: "Token contract address; null = accepted-undeployed (identity-only row).",
              },
              exposure: {
                type: "string",
                enum: ["USD", "EUR", "BTC", "ETH"],
                description: "What the asset tracks.",
              },
              capitalState: {
                type: "string",
                enum: ["IDLE", "YIELD_ACCRUING", "STAKED", "WRAPPED"],
                description: "How capital is deployed.",
              },
              backing: {
                type: "object",
                nullable: true,
                description: "Backing facts or null (null IS the fact for thin rows): model (incl. erc4626), underlyingSymbol, counterparty, asOf, source.",
              },
              yield: {
                type: "object",
                nullable: true,
                description: "Yield facts or null: source, accrual (none|appreciating|rebasing), rateBps (INTEGER bps — never a float), asOf.",
              },
              control: {
                type: "object",
                nullable: true,
                description: "Control facts — who can freeze/pause/upgrade (citable facts, never adjectives): freezeAuthority, pauseAuthority, upgradeability, transferRestrictions.",
              },
              reach: {
                type: "object",
                nullable: true,
                description: "Reach facts (where the asset is tradable/settleable).",
              },
              mechanics: {
                type: "object",
                nullable: true,
                description: "Mechanics — the HARD settlement filter: decimals, rebasing, transferFeeBps, hooked, permitSupported.",
              },
              deployment: {
                type: "string",
                enum: ["canonical", "accepted-undeployed", "external-live", "external-proposed"],
                description: "Deployment status of the asset contract.",
              },
              listingStatus: {
                type: "string",
                description: "Listing state (active/deprecated — rows are marked, never removed).",
              },
              deprecatedAt: {
                type: "string",
                nullable: true,
                description: "When the row was deprecated (null while active).",
              },
              lastUpdatedAt: {
                type: "string",
                description: "Last row update (unix-seconds string).",
              },
              freshnessClass: {
                type: "string",
                description: "Freshness class of the row's volatile groups (RA-5).",
              },
            },
          },
        },
        routes: {
          type: "array",
          items: {
            type: "object",
            description: "RegistryRoute per RFC §6.4 + RA-6: routeId, chainId, fromSymbol, toSymbol, class (SWAP|ACCRUE|LIQUIDATE|STAKE|UNSTAKE|WRAP|UNWRAP — extensible), executor (contract-direct|skia-desk|external-venue), priceSource, costModel, latencySeconds{typical, worst (null = unbounded exit queue — honest shape)}, reversible, reverseRouteId (non-null whenever reversible), exitQueueDelaySeconds, minAmountBase/maxAmountBase (null = unbounded, contract-direct only) + COMPUTED at read (RA-7): sameExposure, executableNow.",
            properties: {
              routeId: {
                type: "string",
              },
              chainId: {
                description: "App-chain label or EIP-155 id.",
              },
              fromSymbol: {
                type: "string",
              },
              toSymbol: {
                type: "string",
              },
              class: {
                type: "string",
                description: "SWAP|ACCRUE|LIQUIDATE|STAKE|UNSTAKE|WRAP|UNWRAP (extensible).",
              },
              executor: {
                type: "string",
                description: "contract-direct|skia-desk|external-venue.",
              },
              priceSource: {
                type: "string",
              },
              costModel: {
                type: "string",
              },
              latencySeconds: {
                type: "object",
                description: "Time-anchored: {typical, worst} — worst null = unbounded exit queue (honest shape).",
              },
              reversible: {
                type: "boolean",
              },
              reverseRouteId: {
                type: "string",
                nullable: true,
                description: "Non-null whenever reversible=true.",
              },
              exitQueueDelaySeconds: {
                type: "integer",
                nullable: true,
              },
              minAmountBase: {
                type: "string",
                nullable: true,
                description: "null = unbounded (contract-direct only).",
              },
              maxAmountBase: {
                type: "string",
                nullable: true,
                description: "null = unbounded (contract-direct only). RA-6 capacity bounds.",
              },
              sameExposure: {
                type: "boolean",
                description: "COMPUTED at read (RA-7).",
              },
              executableNow: {
                type: "boolean",
                description: "COMPUTED at read (RA-7) — gated routes appear with executableNow:false; reads NEVER gate.",
              },
            },
          },
        },
      },
      required: ["attestation", "stale", "staleDetail", "note", "assets", "routes"],
    },
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      destructiveHint: false,
      openWorldHint: true,
    },
  },

  /* -----------------------------------------------------------------------
   * INVOICE FAMILY (work order step 4, 2026-11-30) — five tools over the
   * step-2 event ledger + step-3 payment-intent substrate. Names LOCKED
   * verbatim in docs/release-notes-v0.4.7.md §6.4: issue_invoice,
   * acknowledge_invoice, pay_invoice, dispute_invoice, get_receivable.
   * Thin honest proxies over the live /v1 REST surface (the seven spec
   * paths) — the MCP surface never forks settlement logic.
   * ----------------------------------------------------------------------- */
  {
    name: "issue_invoice",
    title: "Issue an invoice (issuer-signed InvoiceClaim; the R-4 gate runs here)",
    description:
      "Issue a forward-contract invoice: the ISSUER submits its own EIP-712 InvoiceClaim (D-INV-1 domain: name 'Skia InvoiceClaim', version '1', chainId = settleChainId, verifyingContract = the pinned SwapERC20 on that chain) + the 65-byte issuerSignature (MUST recover to claim.issuer). Returns the canonical claimHash — every countersignature references it — and the pure-fold Receivable (status never stored). Idempotent by claimHash for the SAME claim; a different claim on the same invoiceId is 409 INVOICE_ID_EXISTS. ACTIVE-CHAIN RULE: Phase 1 operates ONE active settlement chain — a foreign settleChainId is refused 400 INVOICE_CHAIN_NOT_ACTIVE. ISSUANCE GATE (R-4, LIVE): the registry-encoded jurisdictionRestrictions on the claim currency are consumed by the application-layer gate — overlap with the issuer-declared counterpartyJurisdictions (or an absent declaration on a restricted currency) refuses 422 INVOICE_JURISDICTION_RESTRICTED; absent metadata / registry failure allow + restrictionCheck 'no-attestation'; provenance past the governance cadence allow + 'stale'. The registry stays declarative (ENCODES, does NOT ENFORCE). Amounts are ATOMIC UNITS strings — never JSON numbers.",
    inputSchema: {
      type: "object",
      properties: {
        issuerAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "The issuer/creditor wallet — forwarded as the bearer; must equal claim.issuer." },
        claim: {
          type: "object",
          description:
            "The 13-member InvoiceClaim: invoiceId (issuer-supplied, globally unique), issuer, debtor, amount (atomic-units uint256 string), currency (registry-attested symbol on settleChainId), settleChainId (EIP-155 numeric — PART of the D-INV-1 domain), issuedAt, dueAt (unix SECONDS, never block numbers — two-clocks rule), gracePeriodSeconds, lateFeeBpsPerDay (0..10000), feeBearer (debtor|issuer — PRICING TERM only), memo, externalRef.",
          additionalProperties: true,
        },
        issuerSignature: { type: "string", pattern: "^0x[a-fA-F0-9]{130}$", description: "65-byte r||s||v EIP-712 signature over the claim digest (D-INV-1)." },
        counterpartyJurisdictions: { type: "array", items: { type: "string" }, description: "Optional — the counterparties' (issuer + debtor) ISO-3166 alpha-2 codes, ISSUER-DECLARED at ISSUE. REQUIRED by the R-4 gate when the currency's registry row carries jurisdictionRestrictions (an absent declaration on a restricted currency refuses 422); ignored (flagged no-attestation) when the currency is unrestricted." },
      },
      required: ["issuerAddress", "claim", "issuerSignature"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string" },
        claimHash: { type: "string", description: "keccak256 over the claim's EIP-712 digest input — the digest every countersignature references." },
        restrictionCheck: { type: "string", enum: ["attested", "no-attestation", "stale"] },
        status: { type: "string" },
        receivable: { type: "object", description: "The pure-fold Receivable view."
        },
      },
      required: ["invoiceId", "claimHash", "restrictionCheck", "status", "receivable"],
    },
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "acknowledge_invoice",
    title: "Acknowledge or reject an invoice (debtor countersignature)",
    description:
      "The DEBTOR countersigns the SAME InvoiceClaim digest the issuer signed (one-pattern rule: NO second EIP-712 type — the countersignature IS the ack). decision \"acknowledge\" = THE CREDIT MOMENT: the fold moves to ACKNOWLEDGED — an acknowledged invoice IS a receivable. decision \"reject\" records terminal REJECTED (authenticated — the issuer sees a reputation signal instead of silence). DISCLOSED ledger-trust boundary: the decision word is ledger-recorded and NOT covered by the countersignature (Phase 2 binds decisions into signed structs). Terminal states refuse 409 INVOICE_STATE_INVALID.",
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string", description: "The issued invoice's id." },
        debtorAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "The debtor wallet — forwarded as the bearer; must be claim.debtor." },
        decision: { type: "string", enum: ["acknowledge", "reject"] },
        debtorSignature: { type: "string", pattern: "^0x[a-fA-F0-9]{130}$", description: "65-byte countersignature over the SAME claim digest (D-INV-1); MUST recover to claim.debtor." },
      },
      required: ["invoiceId", "debtorAddress", "decision", "debtorSignature"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        eventId: { type: "string" },
        seq: { type: "integer" },
        eventType: { type: "string", enum: ["ACK", "REJECT"] },
        status: { type: "string", description: "The post-fold status (never stored — recomputed)." },
        receivable: { type: "object" },
      },
      required: ["eventId", "seq", "eventType", "status", "receivable"],
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "pay_invoice",
    title: "Pay an invoice (payment intent -> 10-minute Order template)",
    description:
      "Create a payment intent as the DEBTOR: ONE PaymentAttempt (1->N mapping, R-1) + an UNSIGNED 10-minute SwapERC20 Order template (expiry = mint + 600 — the settlement-liveness clock, DISTINCT from the claim's dueAt; signer = the debtor, sender = the creditor, nonce = the attempt's FRESH nonce — never reused, R-2). Sign the template with the debtor's key and settle through the EXISTING commit/reveal lanes; the reveal's Swap event receipts the attempt and binds the five-way mapping invoiceId <-> attempt <-> nonce <-> txHash <-> chainId. IDEMPOTENCY: idempotencyKey makes retries return the SAME attempt (a retry never burns a second nonce); same key + different payload = 409; a key on a FAILED/EXPIRED attempt replays the SAME terminal record and NEVER re-executes (a key never resurrects) — omit the key for a NEW attempt (next attemptSeq + fresh nonce). swap-sponsored = 501 PHASE_GATED in Phase 1.",
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string" },
        debtorAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "The debtor wallet — forwarded as the bearer; only the debtor creates payment intents." },
        templateId: { type: "string", enum: ["swap-direct", "swap-convert", "swap-sponsored"] },
        paymentCurrency: { type: "string", description: "swap-convert only — the currency the debtor actually pays (day-one multi-currency settlement metric)." },
        amount: { type: "string", pattern: "^(0|[1-9][0-9]*)$", description: "Optional PARTIAL payment target (round-13 amount law): invoice-currency atomic units, > 0 and <= outstanding at intent creation (else 400 INVOICE_AMOUNT_INVALID); omitted = the full outstanding. The attempt pins this target — replays return the same template (R-1)." },
        idempotencyKey: { type: "string", description: "Optional per-invoice Idempotency-Key; omit for a NEW attempt." },
      },
      required: ["invoiceId", "debtorAddress", "templateId"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        attempt: { type: "object", description: "The PaymentAttempt row (six-state machine; five-way mapping fields)." },
        orderTemplate: { type: "object", description: "The UNSIGNED 10-minute SwapERC20 Order template (sign = the debtor's agent's job)." },
        expiresAt: { type: "integer", description: "Unix seconds — the 10-minute settlement-liveness clock." },
        settleVia: { type: "string", enum: ["commit-reveal"] },
        mapping: { type: "object", description: "invoiceId <-> attempt <-> nonce <-> txHash <-> chainId." },
        replayed: { type: "boolean" },
        terminal: { type: "boolean" },
      },
      required: ["attempt", "orderTemplate", "expiresAt", "settleVia", "mapping"],
    },
    annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "dispute_invoice",
    title: "Dispute an invoice (partial disputes allowed)",
    description:
      "The DEBTOR countersigns the claim digest to open a dispute: disputedAmount (<= outstanding; a new dispute SUPERSEDES the open one — replace, never sum) and optional reason (<= 512 chars, free text — NOT a negotiation transcript; that protocol is Phase 2) are ledger-recorded — the disclosed Phase-1 ledger-trust boundary. A dispute is a FLAG on the remainder, NOT a payment blocker: payments still settle against the undisputed remainder and the late fee accrues on outstanding - disputed. Closure is DERIVED, never posted: a credit note covering the disputed amount (or full settlement) appends a RESOLVE event automatically.",
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string" },
        debtorAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$" },
        disputedAmount: { type: "string", description: "Atomic units (uint256 decimal string); <= outstanding; SUPERSEDES any open dispute." },
        reason: { type: "string", maxLength: 512 },
        debtorSignature: { type: "string", pattern: "^0x[a-fA-F0-9]{130}$", description: "65-byte countersignature over the claim digest (D-INV-1)." },
      },
      required: ["invoiceId", "debtorAddress", "disputedAmount", "debtorSignature"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        eventId: { type: "string" },
        seq: { type: "integer" },
        eventType: { type: "string", enum: ["DISPUTE"] },
        status: { type: "string" },
        receivable: { type: "object" },
      },
      required: ["eventId", "seq", "eventType", "status", "receivable"],
    },
    annotations: { readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: "get_receivable",
    title: "Read one receivable (pure fold — status never stored)",
    description:
      "The fold view of ONE invoice (issuer or debtor read): faceAmount, outstanding, paidToDate, creditedToDate, openDisputedAmount, overdue, lateFeeAccrued, surplus, status, and the full append-only event list — the audit trail is first-class. STATUS IS NEVER STORED: a pure fold over the events, recomputed at read time (property-tested: no unreachable states). lateFeeAccrued is the locked NON-COMPOUNDING read-time accrual on outstanding - disputed — a computed number for reporting, NEVER a balance. Pair with issue_invoice/acknowledge_invoice/pay_invoice for the full lifecycle.",
    inputSchema: {
      type: "object",
      properties: {
        invoiceId: { type: "string" },
        readerAddress: { type: "string", pattern: "^0x[a-fA-F0-9]{40}$", description: "Must be the invoice's issuer or debtor (two-party reads)." },
      },
      required: ["invoiceId", "readerAddress"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      description: "The Receivable fold view incl. events.",
      additionalProperties: true,
    },
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  },
];

export const RESOURCES = [
  {
    uri: "skia://layer-info",
    name: "Layer metadata (live, 60s cache)",
    description: "The full GET /api/layer-info payload: layers, both chain planes, canonical addresses, builder attestation, honesty labels.",
    mimeType: "application/json",
  },
  {
    uri: "skia://supported-tokens",
    name: "Supported tokens x chains",
    description: "Supported token symbols and the quote-plane chain matrix.",
    mimeType: "application/json",
  },
  {
    uri: "skia://deployment-registry",
    name: "Canonical deployment registry",
    description: "The canonical testnet deployment matrix with EIP-155 ids, byte-identical CREATE2 addresses, paymaster facts and tx-hash completeness flags.",
    mimeType: "application/json",
  },
  {
    uri: "skia://honesty",
    name: "Real vs simulated (live posture)",
    description: "The protocol's own labels of what is cryptographically real and what is simulated in the current runtime — the fastest way to know what you can trust.",
    mimeType: "application/json",
  },
] as const;

export const PROMPTS = [
  {
    name: "skia-guided-swap",
    description: "Stepwise swap with confirmation gates (human-in-the-loop friendly).",
    arguments: [
      { name: "chainId", description: "Quote-plane EIP-155 chain id from skia_layer_info.supportedChains (e.g. 8453 for Base).", required: true },
      { name: "tokenIn", description: "Token to sell (symbol).", required: true },
      { name: "tokenOut", description: "Token to buy (symbol).", required: true },
      { name: "amountIn", description: "Amount to sell (decimal string).", required: true },
    ],
    template: `Execute a Skia swap of {amountIn} {tokenIn} -> {tokenOut} on chainId {chainId}, with confirmation gates:
1. skia_layer_info — confirm {chainId} is on the quote plane and read settlementNetwork + honesty labels.
2. skia_portfolio — confirm sufficient {tokenIn} balance for the taker wallet (skia_onboard first if there is none).
3. skia_get_quote (walletAddress = taker) — present rate, amountOut, expiry to the principal; STOP for confirmation.
4. On approval: skia_commit, then skia_reveal IMMEDIATELY (well before revealDeadline).
5. Report orderId, txHash, onChain, gasLane, and the skia_portfolio delta.
On QUOTE_EXPIRED / COMMIT_EXPIRED: re-quote ONCE, re-confirm, continue. NEVER retry skia_reveal on the same commitId — poll skia_order_status instead (a settled order cannot re-execute; the guard is the protocol's, not yours).`,
  },
] as const;
