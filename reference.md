# Reference

## Discovery

<details><summary><code>client.discovery.<a href="/src/api/resources/discovery/client/Client.ts">getLayerInfo</a>() -> SkiaApi.LayerInfo</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Public discovery surface. supportedChains carries the CONTRACT-5/C10 honesty fields (status + the REAL testnet settlementChainIdNumeric); supportedTokens is the ACCEPTED symbol set (tier facts live in info.x-token-tiers and the registry). signedBuilderMessage is the builder attestation — the SAME mechanism the registry reuses (RFC §6.5).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.discovery.getLayerInfo();
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**requestOptions:** `DiscoveryClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

## CoreSettlement

<details><summary><code>client.coreSettlement.<a href="/src/api/resources/coreSettlement/client/Client.ts">getQuote</a>({ ...params }) -> SkiaApi.QuoteResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

No auth, no payment. Monetized only at settlement spread. Response echoes the request and includes the exact uint256 signer/sender settlement fields so the caller can construct /api/commit without holding request state. Phase-1 trigger set for PHASE_GATED is empty here (all Phase-1 quotes are SWAP-class between accepted symbols); the error contract ships now so agents code against it once (CR-10). PILOT NOTE (R4-13): the ACTIVE settlement network is arbitrum-sepolia; base-sepolia is the Phase-2 PRIMARY pilot but is SIMULATED until the operator flips SKIA_EVM_NETWORK=base-sepolia (one env line + one sync re-run) or per-chain reveal ships (SV-7). QuoteResponse.settlementMode tells the agent which at QUOTE time (R4-17; SHIPPED v0.4.5 — schema field + server emission).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.coreSettlement.getQuote({
  chainId: 'ethereum',
  tokenIn: 'tokenIn',
  tokenOut: 'tokenOut',
  amountIn: '7236612813.77848',
  expiry: '2023-07-20T21:03:51.582Z',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.GetQuoteRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `CoreSettlementClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.coreSettlement.<a href="/src/api/resources/coreSettlement/client/Client.ts">commitOrder</a>({ ...params }) -> SkiaApi.CommitResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

NO CONFIDENTIALITY (R4-10): the commit body carries all nine preimage fields in plaintext — the withheld pieces are the makerSignature, the AirSwap order nonce, and protocolFee. What the commit buys is equivocation-binding: the intent is bound to the taker under an expiry window, and the SERVER's stored commitNonce + commitmentExpiry are authoritative at reveal. The commitmentHash preimage is FULLY determined by this body (one description, one rule — do-not-regress). PHASE-GATING INFERENCE RULE (R4-16): the Phase-1 trigger set is EMPTY — every /api/commit body is SWAP-class until registry routes activate; when they do, class inference comes from the route table (asset pair + capitalState), and an optional additive `routeClass` field may be declared then (no required-field change).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.coreSettlement.commitOrder({
  Idempotency_Key: 'Idempotency-Key',
  commitmentHash: 'commitmentHash',
  commitNonce: '0xFd7Df10Db52cEa62b944d52950f2AbabA1c5eE8c0E7292b28CFA415777E7A8ca',
  signerWallet: 'signerWallet',
  signerToken: 'signerToken',
  signerAmount: 'signerAmount',
  senderWallet: 'senderWallet',
  senderToken: 'senderToken',
  senderAmount: 'senderAmount',
  commitmentExpiry: 'commitmentExpiry',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.CommitRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `CoreSettlementClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.coreSettlement.<a href="/src/api/resources/coreSettlement/client/Client.ts">revealOrder</a>({ ...params }) -> SkiaApi.RevealResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

THE state-creating step. Once-only is a SERVER invariant — transactional claim-before-execute (SV-2, LANDED 2026-11-18: a guarded updateMany claims committed→settling before ANY settlement executes; losers get ALREADY_REVEALED, failed settlements release the claim, crashed claims are reclaimable after a TTL). Idempotency-Key is a response-REPLAY aid, not the correctness mechanism; still send it on every attempt (same key for retries of the same logical reveal). Server recomputes commitmentHash from the order fields + the STORED commitNonce + stored commitmentExpiry — the stored values are authoritative, and the revealed order fields must reproduce the stored hash. Recovery path for ALREADY_REVEALED: re-read order history; the SDK reconstructs the response client-side. NEVER re-reveal after a lost response. NONCE_ALREADY_USED (409) is the advertised exit: if the taker self-settled the signed order first, the commitId is burned and the agent re-quotes.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.coreSettlement.revealOrder({
  Idempotency_Key: 'Idempotency-Key',
  commitId: 'commitId',
  order: {
    nonce: 'nonce',
    expiry: 'expiry',
    signerWallet: 'signerWallet',
    signerToken: 'signerToken',
    signerAmount: 'signerAmount',
    protocolFee: 'protocolFee',
    senderWallet: 'senderWallet',
    senderToken: 'senderToken',
    senderAmount: 'senderAmount',
    signature: 'signature',
    signatureType: 8,
  },
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.RevealRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `CoreSettlementClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.coreSettlement.<a href="/src/api/resources/coreSettlement/client/Client.ts">computeCommitmentHash</a>({ ...params }) -> SkiaApi.CommitmentHashResult</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Computes the commitmentHash exactly as /api/commit will verify it. Both expiry formats (ISO date-time and unix-seconds string) canonicalize to uint256 seconds — parity proven live 32/32 (C9); the SDK sends exactly one format (unix-seconds string, canonical).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.coreSettlement.computeCommitmentHash({
  signerWallet: 'signerWallet',
  signerToken: 'signerToken',
  signerAmount: 'signerAmount',
  senderWallet: 'senderWallet',
  senderToken: 'senderToken',
  senderAmount: 'senderAmount',
  commitNonce: 'commitNonce',
  commitmentExpiry: 'commitmentExpiry',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.CommitmentParts`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `CoreSettlementClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

## Monetization

<details><summary><code>client.monetization.<a href="/src/api/resources/monetization/client/Client.ts">postPaidQuote</a>({ ...params }) -> SkiaApi.PostPaidQuoteResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

The Edge-layer monetized quote. Without a consumable payment the server answers 402 with an X-Payment-Request header carrying a SkiaPaymentRequest (legacy wire name `x402Version`; NOT the x402 standard — a custom pay-and-resubmit flow, C3 DELIBERATE-NO for Phase 1). Payment settles out of band; verify via POST /api/payment/verify, then resubmit. C3a/C3b hardening fields (expiresAt, requestBinding) are validated whenever present.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.monetization.postPaidQuote({
  chainId: 'ethereum',
  tokenIn: 'tokenIn',
  tokenOut: 'tokenOut',
  amountIn: 'amountIn',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.PostPaidQuoteRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `MonetizationClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.monetization.<a href="/src/api/resources/monetization/client/Client.ts">getTier</a>({ ...params }) -> SkiaApi.TierStatus</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.monetization.getTier({
  agentId: '0xFc7cDc3D9df4CEa4eEFfCfFC78402f5F8De4536d',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.GetTierRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `MonetizationClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.monetization.<a href="/src/api/resources/monetization/client/Client.ts">getTierHistory</a>({ ...params }) -> SkiaApi.TierHistory</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.monetization.getTierHistory({
  agentId: '0x33dAeDE744204cF28D19Ca75aEc2b43eAE2abdEA',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.GetTierHistoryRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `MonetizationClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.monetization.<a href="/src/api/resources/monetization/client/Client.ts">getLeaderboard</a>() -> SkiaApi.Leaderboard</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.monetization.getLeaderboard();
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**requestOptions:** `MonetizationClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.monetization.<a href="/src/api/resources/monetization/client/Client.ts">claimRebate</a>() -> void</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Honest stub: the rebate feature is flagged off and planned for v1.8.0. Returns 501 NOT_IMPLEMENTED today — documented as shipped because the route IS live (docs follow the server).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.monetization.claimRebate();
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**requestOptions:** `MonetizationClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.monetization.<a href="/src/api/resources/monetization/client/Client.ts">verifyPayment</a>({ ...params }) -> SkiaApi.PaymentVerification</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Confirms a pending payment (pending → confirmed on read when settled). validatedAgainstSupportedTokens mirrors the accepted-set check (x-token-tiers).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.monetization.verifyPayment({
  paymentId: 'paymentId',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.VerifyPaymentRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `MonetizationClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

## Wallets

<details><summary><code>client.wallets.<a href="/src/api/resources/wallets/client/Client.ts">createWallet</a>({ ...params }) -> SkiaApi.CreateWalletResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Custody is SERVER-CUSTODIAL — the ONLY Phase-1 production path (external custody is typed for wire completeness but NOT verified E2E; self-custody claims wait for the external-path gate, R2-13). chainBootstrapError is surfaced for observability; the wallet remains fully usable via DB seeds + a later faucet tap.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.wallets.createWallet();
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.CreateWalletRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `WalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.wallets.<a href="/src/api/resources/wallets/client/Client.ts">getWallet</a>({ ...params }) -> SkiaApi.WalletSummary</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

The canonical chain-facts read: settlementNetwork carries the REAL EIP-155 id the EIP-712 domain is built from — prefer it over label ids (R2-2). Currently unguarded on testnet (see x-auth-posture).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.wallets.getWallet({
  address: '0x98EC52acfFe8Ff6a62c8d24ab20D0e7B8F029Fb3',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.GetWalletRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `WalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.wallets.<a href="/src/api/resources/wallets/client/Client.ts">listWalletOrders</a>({ ...params }) -> SkiaApi.ListWalletOrdersResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

The real route (C6): orders are indexed BY WALLET. The fictional GET /api/orders/{orderId} never existed and does not enter this spec. txHash is null for DB-simulated settlements (mirrors RevealResponse).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.wallets.listWalletOrders({
  address: '0xd4e9533419e82c37eaEdecfBdAc101B425889B8c',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.ListWalletOrdersRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `WalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.wallets.<a href="/src/api/resources/wallets/client/Client.ts">tapFaucet</a>({ ...params }) -> SkiaApi.FaucetResult</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Mocks have an open faucet(); zero value. mode reports whether the tap minted on-chain (active network) or simulated; gasTopUp reports the sponsor grant when one was wired. HONESTY (R4-2): this surface is anonymous BY DECISION on testnet and is an anonymous WRITE that can trigger real on-chain relayer transfers on the backed chain — a known griefing vector for relayer gas/inventory; the posture call is SV-1 (keep-open vs bearer-gate). Address errors are 404 (server truth), not 400 (R4-12).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.wallets.tapFaucet({
  address: '0xfEc120B962fF4DdcA3F00eFc97E6DdA25326CC3b',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.TapFaucetRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `WalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

## SmartWallets

<details><summary><code>client.smartWallets.<a href="/src/api/resources/smartWallets/client/Client.ts">createSmartWallet</a>({ ...params }) -> SkiaApi.CreateSmartWalletResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Address = CREATE2(SkiaAccountFactory, salt, owner, canonical EntryPoint v0.7) — chainId-free, identical on every chain. Deployment is lazy (with the first sponsored op) unless /deploy is called.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.smartWallets.createSmartWallet();
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.CreateSmartWalletRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `SmartWalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.smartWallets.<a href="/src/api/resources/smartWallets/client/Client.ts">getSmartWallet</a>({ ...params }) -> SkiaApi.WalletSummary</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.smartWallets.getSmartWallet({
  address: '0xF861cbd6e619940e964aBfEfeF1739a9d4fe6E8e',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.GetSmartWalletRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `SmartWalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.smartWallets.<a href="/src/api/resources/smartWallets/client/Client.ts">deploySmartWallet</a>({ ...params }) -> SkiaApi.DeploySmartWalletResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Bearer-enforced server-side (requireSmartWallet: 401 without bearer, 403 unless bearer == path address — src/lib/server/smart-wallets.ts:24-31). The spec's v0.3.0 `security: []` underclaimed enforcement (R4-2). The residual risk (bearer forgery — the token IS the address string) is disclosed once in x-auth-posture, not per-path. Deployment is a REAL EntryPoint op (always on-chain — labeled anyway, R4-23).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.smartWallets.deploySmartWallet({
  address: '0x4EC2d0C5B787C0EF45CF4CA3fbc01c6f3Ab9EcF2',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.DeploySmartWalletRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `SmartWalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.smartWallets.<a href="/src/api/resources/smartWallets/client/Client.ts">listSessionKeys</a>({ ...params }) -> SkiaApi.ListSessionKeysResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.smartWallets.listSessionKeys({
  address: '0xE7686Af5CF589dfdDd98C883efC28Ca843ccC6E0',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.ListSessionKeysRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `SmartWalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.smartWallets.<a href="/src/api/resources/smartWallets/client/Client.ts">issueSessionKey</a>({ ...params }) -> SkiaApi.SessionKeyIssued</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Delegated key with expiry + a daily NATIVE cap + per-token 24h outflow caps + a maker allowlist — ALL enforced on-chain in SkiaAccount.validateUserOp on the v4 canonical pin (BUILT 2026-11-15: setSessionMakers binds [canonical relayer]; setSessionTokenCaps binds a cap for EVERY settlement token; \_enforceOrderConstraints parses the AirSwap head inside validateUserOp, so the bounds hold even if a client filter broke — session-key-architecture.md §2.1). GENERATION CAVEAT (honest, v0.4.5): deployed fleet factories are v3-generation — v3 accounts enforce SHAPE-ONLY (target + selector + approve-spender guard, SkiaAccount.sol:401-434): no maker allowlist, no token caps on-chain. On v3, "via Skia's relayer only" holds via OPS COMPOSITION (ops built from server-obtained quotes), not on-chain — a raw-userops session key can fill ANY maker-signed order, including one the key holder made themselves. The v4 repin wave is REQUIRED (fleet blocker, receipted 2026-11-22) and flips this per chain: on v4 the relayer-only property IS contract-expressible via setSessionMakers([relayer]). CORRECTED (R4-3): the server issues swap + swapAnySender selectors ONLY — approve is deliberately excluded (the owner op grants the settlement allowance once), and v4-generation accounts fail closed on session approvals. KNOWN v1.5 LIMITATIONS (documented, not regressed): setSessionPolicy only ever sets rows true — revoke instead of re-granting tighter (a tighter re-grant silently retains the old scope); budget is charged at VALIDATION with no postOp refund (failed swaps burn cap); native dailyLimitEth is NOT an ERC-20 trade-volume cap — the per-token dailyTokenLimit is the token-notional bound. ERC-7562 NOTE: the smoked sponsored userOp went through direct-RPC handleOps — session-budget storage writes during VALIDATION under a real PUBLIC bundler's rules are still UNTESTED (queued; the one lane that could invalidate the sponsored session path). The privateKey is returned ONCE (TESTNET CUSTODIAL: key material is stored server-side in dev storage too).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.smartWallets.issueSessionKey({
  address: '0x46B6dB9CbE254daaFaC81D4acca915dfFFdb7B5E',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.IssueSessionKeyRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `SmartWalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.smartWallets.<a href="/src/api/resources/smartWallets/client/Client.ts">revokeSessionKey</a>({ ...params }) -> SkiaApi.RevokeSessionKeyResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.smartWallets.revokeSessionKey({
  address: '0x1F88DC667d54CACb3B8D0aBeeFaBcb9A0deaeAF0',
  id: 'id',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.RevokeSessionKeyRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `SmartWalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.smartWallets.<a href="/src/api/resources/smartWallets/client/Client.ts">submitUserOp</a>({ ...params }) -> SkiaApi.UserOpResult</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

The generic agentic primitive: 1..8 calls execute INSIDE the SkiaAccount through the canonical EntryPoint v0.7, sponsored by SkiaPaymaster — the taker holds zero gas. SkiaDefaultPolicy only sponsors settlement-shaped ops (target == SwapERC20, approvals TO SwapERC20, 0-value self-management, deploy-only); everything else is rejected on-chain (EP AA34). Bearer-enforced server-side (requireSmartWallet — the v0.3.0 `security: []` underclaimed enforcement, R4-2; the residual bearer-forgery risk is disclosed in x-auth-posture, not here). CAUTION (R4-3): with a session key holding the pen, the shape-only allowlist means a raw userops batch can fill ANY maker-signed SwapERC20 order — compose ops from server-obtained quotes. The EOA path remains the escape hatch. gasSponsoredEth reports the actual sponsored cost. Every op here is ALWAYS on-chain (R4-23).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.smartWallets.submitUserOp({
  address: '0xE8A757C6Ddf86a43df68d49D2e13FdEadaCc4eF2',
  calls: [
    {
      to: '0x5DCa52debA635aFaDbd7C1c2a1FB8D6CeEEb7505',
    },
  ],
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.UserOpRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `SmartWalletsClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

## Webhooks

<details><summary><code>client.webhooks.<a href="/src/api/resources/webhooks/client/Client.ts">listWebhookSubscriptions</a>() -> SkiaApi.ListWebhookSubscriptionsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Owned subscriptions, newest first. Reminder (R4-22): delivery is NOT implemented (SV-9) — these rows describe intent, not flowing events.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.webhooks.listWebhookSubscriptions();
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**requestOptions:** `WebhooksClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.webhooks.<a href="/src/api/resources/webhooks/client/Client.ts">createWebhookSubscription</a>({ ...params }) -> SkiaApi.WebhookSubscription</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

HONESTY FIRST (R4-22 + round-4 addition 4, per CLAIM-1): the CRUD is live but NO delivery engine exists today — no dispatcher, no HMAC, no outbound code. Creating a subscription does NOT imply events will fire; they never do until SV-9 ships. Same honesty pattern as the rebate stub. CONTRACT FROZEN NOW (clients code against it once): events enum ["order.executed", "wallet.created", "session_key.revoked"] (extensible), delivery envelope { id, type, createdAt, data }, HMAC-SHA256 signature header X-Skia-Signature, and the signing secret returned ONCE at creation (secretHint is deprecated — it never was a secret). SSRF rule (ships with SV-9): https-only callbacks + private/IP-range blocklist. Server truth today: `events` strings are stored UNVALIDATED; enum enforcement arrives with SV-9.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.webhooks.createWebhookSubscription({
  callbackUrl: 'https://austere-scratch.com',
  events: ['order.executed'],
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.CreateWebhookSubscriptionRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `WebhooksClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.webhooks.<a href="/src/api/resources/webhooks/client/Client.ts">deleteWebhookSubscription</a>({ ...params }) -> void</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.webhooks.deleteWebhookSubscription({
  subscriptionId: 'subscriptionId',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.DeleteWebhookSubscriptionRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `WebhooksClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

## Registry

<details><summary><code>client.registry.<a href="/src/api/resources/registry/client/Client.ts">getRegistry</a>({ ...params }) -> SkiaApi.RegistryResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Read-only, public (same posture as layer-info): every asset described by six attested property groups (exposure, backing, yield, control, reach, mechanics) PLUS the v0.2.0 capability-graph assurance axes (legalClass, jurisdictionRestrictions, oracleProvenance, opinion, verificationRefs), reached through routes that carry executor, price source, latency, reversibility and the v0.2.0 trust-chain axes (venue, venueRelationship, capabilityState, activationTier). FACTS, NOT ADVICE — quotes remain the only executable numbers; there is no recommendation endpoint; opinion._ is namespaced and never executable. REGISTRY READS NEVER GATE: a gated route appears with executableNow: false, never as an error; PHASE_GATED (501) applies only to execution paths. LIVE since v0.4.4: served by the config-as-code registry lib that passed the 29/29 first-test (tool-results/registry-first-test); schema v0.1.0 at launch, extended additively to v0.2.0 in v0.4.6 (first-test now 41/41 incl. the CG-_ capability-graph legs). Attestation reuses the layer-info signedBuilderMessage mechanism verbatim (no new trust root). Queries against dormant chains return an empty result with a note — reads are friendlier than throws.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.registry.getRegistry({
  chainId: 'ethereum',
  symbol: 'symbol',
  exposure: 'USD',
  capitalState: 'IDLE',
  includeGated: true,
  includeDeprecated: true,
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.GetRegistryRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `RegistryClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

## Invoice

<details><summary><code>client.invoice.<a href="/src/api/resources/invoice/client/Client.ts">issueInvoice</a>({ ...params }) -> SkiaApi.IssueInvoiceResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

SERVED (round-13 (A): work-order steps 2-5 landed the implementation 2026-11-30 — the prose below is the ENFORCED contract; the CLAIM-1 citations are the source files). The ISSUER submits a signed InvoiceClaim (EIP-712, domain per D-INV-1: name "Skia InvoiceClaim", version "1", chainId = settleChainId, verifyingContract = the pinned SwapERC20 on that chain — the claim's signature is anchored to the rail where it resolves; the program-constant-domain alternative was REJECTED in the intake, R-7). The server verifies the signature recovers to claim.issuer, validates the terms (dueAt \> issuedAt; gracePeriodSeconds \>= 0; 0 \<= lateFeeBpsPerDay \<= 10000 — a validation guard, not a moral one), runs the ISSUANCE GATE, appends the ISSUE event, and returns the canonical claimHash — PINNED (round-13 (F), G-1): keccak256(0x19 ‖ 0x01 ‖ domainSeparator ‖ structHash), the EIP-712 digest ITSELF (reference implementation src/lib/server/invoice-claim.ts) — the digest every countersignature references. ISSUANCE GATE (R-4 — application-layer policy CONSUMING registry-encoded data; LIVE since work-order step 5, one law across /v1, /api/invoices, the demo issuer and the MCP issue_invoice proxy): when the currency's registry asset row carries jurisdictionRestrictions, the counterparties' jurisdiction codes are checked and an overlap refuses with 422 INVOICE_JURISDICTION_RESTRICTED — the registry itself still ENCODES restrictions and does NOT ENFORCE them (the pinned v0.2.0 posture is unchanged; this gate lives in the invoice service). COUNTERPARTY DECLARATION (Amendment 2, D): the codes are ISSUER-DECLARED at ISSUE via the optional `counterpartyJurisdictions` field (ISO-3166 alpha-2, \<= 64 entries, case-insensitive; malformed entries are 400 INVALID_PARAM); on a RESTRICTED currency an ABSENT declaration is itself a refusal — 422 (the no-declaration shape: the gate cannot clear what it cannot check). Fallback contract (locked, Gemini watchout 4): metadata ABSENT -\> allow + restrictionCheck "no-attestation"; provenance past its cadence -\> treat as absent + restrictionCheck "stale" (Amendment 2, E: the governance cadence, GOVERNANCE_TTL_SECONDS = 30d — Registry- Jurisdiction carries asOf but no cadence of its own); registry transport failure -\> allow + restrictionCheck "no-attestation" — degradation is LOUD (the flag is in the response), never a silent misfire against unrestricted issuances. Phase-1 gate value is rehearsal-only (X Layer stables carry no restrictions) — the deliberately contained first enforcement. ACTIVE-CHAIN RULE (Gemini sharp check 1 — zero ambiguity about where a claim executes): the Phase-1 invoice service operates and indexes exactly ONE active settlement chain at a time — the release chain (X Layer at ship). An InvoiceClaim whose settleChainId differs from the active chainId is refused at ISSUE with 400 INVOICE_CHAIN_NOT_ACTIVE (the message names the active chain); there is NO per-request cross-chain routing in Phase 1 — Phase 2 introduces an explicit routing table. The ledger records the claim's settleChainId verbatim regardless (chainId from day one), so Phase 2's multi-chain routing is a service change, not schema surgery. IDEMPOTENCY: invoiceId is issuer-supplied and globally unique — a replay of the SAME claim (same claimHash) returns the SAME record (200, idempotent by claimHash); the same invoiceId with a DIFFERENT claim is 409 INVOICE_ID_EXISTS.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.invoice.issueInvoice({
  claim: {
    invoiceId: 'invoiceId',
    issuer: 'issuer',
    debtor: 'debtor',
    amount: 'amount',
    currency: 'currency',
    settleChainId: 1,
    issuedAt: 8,
    dueAt: 123,
    gracePeriodSeconds: 4,
    lateFeeBpsPerDay: 8,
    feeBearer: 'debtor',
    memo: 'memo',
  },
  issuerSignature: 'issuerSignature',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.IssueInvoiceRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `InvoiceClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.invoice.<a href="/src/api/resources/invoice/client/Client.ts">acknowledgeInvoice</a>({ ...params }) -> SkiaApi.Receivable</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

SERVED (round-13). The DEBTOR countersigns the SAME InvoiceClaim digest (confirmed vote #1: ack = countersign same claim digest — NO second EIP-712 type; issuer and debtor are struct fields of the claim, so the signatures are role-bound, and the ACK event records the signing role). decision "acknowledge" moves the fold to ACKNOWLEDGED — this is the credit moment: an acknowledged invoice IS a receivable. decision "reject" records the terminal REJECTED state (authenticated so the issuer sees a reputation signal instead of silence). The countersignature MUST recover to claim.debtor and the bearer must be the debtor (403 INVOICE_PARTY_MISMATCH); it MUST verify against the issued claim's claimHash (409 INVOICE_CLAIM_HASH_MISMATCH). DISCLOSED PHASE-1 LEDGER-TRUST BOUNDARY: the decision word itself is recorded by the ledger and is not covered by the countersignature (the signature proves the debtor saw and signed the claim; Phase 2 binds decisions into signed structs alongside the negotiation transcript protocol). State guards: ack/reject from a terminal state (REJECTED/VOIDED/DEFAULTED/ SETTLED) is 409 INVOICE_STATE_INVALID.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.invoice.acknowledgeInvoice({
  invoiceId: 'invoiceId',
  decision: 'acknowledge',
  debtorSignature: 'debtorSignature',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.AckInvoiceRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `InvoiceClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.invoice.<a href="/src/api/resources/invoice/client/Client.ts">disputeInvoice</a>({ ...params }) -> SkiaApi.Receivable</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

SERVED (round-13). The DEBTOR countersigns the claim digest (one-pattern rule: every state-changing act is a signature + an event). disputedAmount (\<= outstanding — 409 INVOICE_STATE_INVALID otherwise) and reason (\<= 512 chars, free text — the negotiation transcript protocol is DEFERRED to Phase 2; this field is NOT a transcript) are recorded by the ledger — the same DISCLOSED Phase-1 ledger-trust boundary as the ack decision word. The dispute is a flag on the remainder, NOT a payment blocker: payments still settle against the undisputed remainder and the late fee accrues on outstanding − disputed (R-3). ONE open dispute at a time: a new DISPUTE event SUPERSEDES the open disputed amount (replace, never sum — the fold reads the latest open dispute). Dispute closure is DERIVED, never posted: a CREDIT_NOTE covering the disputed amount (or full settlement) appends a RESOLVE event (see credit-notes).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.invoice.disputeInvoice({
  invoiceId: 'invoiceId',
  disputedAmount: 'disputedAmount',
  debtorSignature: 'debtorSignature',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.DisputeInvoiceRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `InvoiceClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.invoice.<a href="/src/api/resources/invoice/client/Client.ts">issueCreditNote</a>({ ...params }) -> SkiaApi.Receivable</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

SERVED (round-13). The ISSUER signs an EIP-712 CreditNotice — the ONLY second EIP-712 type on this surface (confirmed vote #2), in the SAME D-INV-1 domain as the referenced claim; the signature MUST recover to the referenced claim's issuer (403 INVOICE_PARTY_MISMATCH). FOLD PRECEDENCE — LOCKED BEFORE CODE (R-3, the Gemini condition): a credit note reduces PRINCIPAL ONLY — it is credited exactly once; the dispute closure it triggers is a FLAG transition (the fold appends a DERIVED RESOLVE event, sourceEventId = the closing CREDIT_NOTE), never a second deduction. RESOLVE is NEVER client-posted. Guards: creditId unique per invoice and amount \> 0 and \<= outstanding at fold time (409 INVOICE_STATE_INVALID). Bilateral only — there is NO arbitrator role in Phase 1 (defer list: build a court only after commerce).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.invoice.issueCreditNote({
  invoiceId: 'invoiceId',
  creditNotice: {
    claimHash: 'claimHash',
    creditId: 'creditId',
    amount: 'amount',
    issuedAt: 3,
    memo: 'memo',
  },
  issuerSignature: 'issuerSignature',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.CreditNoteRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `InvoiceClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.invoice.<a href="/src/api/resources/invoice/client/Client.ts">createPaymentIntent</a>({ ...params }) -> SkiaApi.PaymentIntentResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

SERVED (round-13). Creates a payment ATTEMPT (mapping 1-\>N — R-1) and returns an UNSIGNED 10-minute Order template. The debtor's agent signs it, BINDS it to the attempt (ORDER_SIGNED's wire path — the bind endpoint POST /v1/invoices/{invoiceId}/payments/{attemptId}/order, round-13 (B); the app lane /api/.../order is the same handler), and settles through the EXISTING /api/commit -\> /api/reveal lanes (bearer = debtor; the reveal's Swap event completes the attempt; the ledger maps invoiceId \<-\> attempt \<-\> nonce \<-\> txHash \<-\> chainId, and chainId is recorded FROM DAY ONE alongside nonce/txHash — Gemini watchout 1, so Phase 2 cross-chain settlement needs no schema surgery). The existing commit/reveal lanes stay BYTE-IDENTICAL (additive-only rule). IDEMPOTENCY (R-1 — the Gemini condition): Idempotency-Key header (declared HERE, round-13 (I), G-4 — the same convention as commit/reveal); a retried intent with the SAME key returns the SAME attempt (200 replay); the same key with a DIFFERENT payload is 409 INVOICE_IDEMPOTENCY_CONFLICT — a network retry never burns a second nonce or double-counts an in-flight payment. NONCE DISCIPLINE (R-2): a fresh nonce per attempt, never reused — even when the previous attempt expired unburned (the bitmap only burns on success); auditability over cleverness: the nonce column is a complete payment history with no exceptions to explain. Attempt state machine (PaymentAttempt.status): INTENT_CREATED -\> ORDER_SIGNED (via the bind endpoint) -\> SUBMITTED -\> RECEIPTED \| FAILED \| EXPIRED. ACTIVE-CHAIN INHERITANCE (Gemini sharp check 1): the attempt settles on the claim's settleChainId — Phase 1 has ONE active settlement chain and NO per-request cross-chain routing; an intent on a claim whose settleChainId is not the active chain cannot exist (it was refused at ISSUE, INVOICE_CHAIN_NOT_ACTIVE). AMOUNT LAW (round-13 (D), B-4): the template's signerAmount targets the attempt's amount — the outstanding at intent creation BY DEFAULT, or the client-pinned optional `amount` (invoice-currency atomic units, \> 0, \<= outstanding at intent creation — else 400 INVOICE_AMOUNT_INVALID): partial payment intents EXIST (PARTIALLY_PAID is reachable through this declared lane). The attempt PINS its target (intentAmount, immutable for the attempt's life — replays return the same template, R-1). THE RACE IS DISCLOSED: outstanding can shrink between intent and receipt — the bind's stale-template guard refuses an order whose signer leg exceeds the CURRENT outstanding; two concurrent full-outstanding attempts can both receipt -\> surplus (out-of-band, already disclosed). THE DUST LEG IS RECEIPTED AND PINNED: SwapERC20 requires sender.amount \> 0 (INVALID_AMOUNT refuted the zero-value sender leg — receipted by the step-3 E2E and the F1 battery), so the template carries target + 1 atomic unit with a 1-unit round-trip dust leg: debtor-cost = target + fee, creditor-net = target, dust returns to the debtor. MULTI-CURRENCY METRIC FROM DAY ONE (Kimi): every attempt records paymentCurrency (null for swap-direct), so multi-currency settlement usage — the USDG-face / USD₮0-settlement lane — is measurable from the FIRST receipted attempt and feeds the R-6 conversion-book inventory decision with data instead of assumptions. TERMINAL-RETRY RULE (Gemini sharp check 2): the Idempotency-Key namespace is scoped PER INVOICE — uniqueness is (invoiceId, idempotencyKey), and the same key on a different invoice names a different attempt; a key on a FAILED/EXPIRED attempt replays the SAME terminal record and NEVER re-executes (a key never resurrects) — the next attempt mints a NEW key (or omits the header for the derived (invoiceId, attemptSeq) key), which allocates the next attemptSeq and a fresh nonce (R-2), so a failed/expired attempt never blocks a legitimate new payment attempt while retries of the SAME attempt stay deduplicated. Attempt rows are permanent (append-only ledger posture): replay-by-key never expires; the only TTLs are the 10-minute Order liveness clock inside the attempt and the attempt's own terminality. TEMPLATES (confirmed vote #3): "swap-direct" (payment currency = invoice currency — the debtor signs, fee semantics follow the RECEIPTED model: debtor-cost = target + 7 bps in the payment token, creditor-net = target); "swap-convert" (currency != payment currency — the DESK quotes the conversion Order, maxHops: 1, real desk conversion inventory — R-6, an ops item, not a protocol change); "swap-sponsored" (RESERVED Phase 2 — requesting it in Phase 1 is 501 PHASE_GATED; behind the public-bundler receipt gate — the surface's ONLY remaining 501, round-13 (A)). feeBearer is a PRICING TERM on the claim (who prices the fee into the deal), never a protocol path. The EXACT leg construction above is receipted by the F1 battery (execute -\> verify-by-deltas -\> replay-burn) — this spec pins the semantics (who nets what, who pays the fee, where the receipt comes from) AND, since round-13, the receipted dust-leg shape.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.invoice.createPaymentIntent({
  invoiceId: 'invoiceId',
  Idempotency_Key: 'Idempotency-Key',
  templateId: 'swap-direct',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.PaymentIntentRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `InvoiceClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.invoice.<a href="/src/api/resources/invoice/client/Client.ts">bindPaymentOrder</a>({ ...params }) -> SkiaApi.BindPaymentOrderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

THE ORDER_SIGNED WIRE PATH (round-13 (B), B-2 — the attempt state machine is drivable from the declared surface: the debtor's agent signs the intent's Order template OFFLINE and posts it here; NO new EIP-712 type — the Order signature IS the payment's signature, the one-pattern rule). TEMPLATE LAW (the two-tier convention, round-13 (C): template law answers 400): the posted order must satisfy the attempt's payment template law — nonce == the attempt's fresh nonce (R-2), signerWallet == the DEBTOR, senderWallet == the creditor, senderToken/signerToken == the template's resolved tokens, senderAmount == the round-trip dust leg (1 atomic unit), protocolFee == the order-struct bps, expiry == mint + 600 (the 10-minute clock — two-clocks rule), signerAmount a positive integer within the CURRENT outstanding + dust (the STALE-TEMPLATE guard: outstanding only shrinks — a template minted before a settlement/credit can never bind; request a fresh intent instead of overpaying); signatureType == 0. THE SIGNATURE MUST RECOVER to the debtor over the exact fields (400 INVOICE_SIGNATURE_INVALID otherwise — SwapERC20 v4 EIP-712 order domain). An expired window (10-minute liveness past mint) refuses 409 INVOICE_STATE_INVALID and flips the attempt EXPIRED (round-13 (C): fold/machine tier — no third status tier). An idempotent re-bind of the SAME order digest returns 200 with the same record; a different order on an ORDER_SIGNED attempt is 409 (one signed Order per attempt). The app lane POST /api/invoices/{invoiceId}/payments/ {attemptId}/order is the SAME handler (one law, two mounts); the custodial DEMO signing path /api/.../sign is the TESTNET-only console convenience (SIGNING_REQUIRES_CUSTODIAL_WALLET).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.invoice.bindPaymentOrder({
  invoiceId: 'invoiceId',
  attemptId: 'attemptId',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.BindPaymentOrderRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `InvoiceClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.invoice.<a href="/src/api/resources/invoice/client/Client.ts">getInvoiceReceivable</a>({ ...params }) -> SkiaApi.Receivable</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

SERVED (round-13). The fold view of ONE invoice (Receivable). STATUS IS NEVER STORED — it is a PURE FOLD over the append-only event list (property-tested: no unreachable states; overdue/partial always derivable). Money arithmetic is INTEGER atomic-unit math — floats never touch money on this surface. The late fee is a NON-COMPOUNDING read-time accrual on outstanding − disputed (see Receivable for the locked formula; round-13 (H): the clock FREEZES at the DEFAULT event's recordedAt once the invoice is DEFAULTED). Auth: bearer must be the issuer or the debtor (403 otherwise). The events list is included — the audit trail is first-class.

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.invoice.getInvoiceReceivable({
  invoiceId: 'invoiceId',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.GetInvoiceReceivableRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `InvoiceClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>

<details><summary><code>client.invoice.<a href="/src/api/resources/invoice/client/Client.ts">listReceivables</a>({ ...params }) -> SkiaApi.ListReceivablesResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

SERVED (round-13). Fold views for every invoice where the bearer address is issuer or debtor. Filters: role (issuer\|debtor — default: both roles of the caller), status (fold state), currency, settleChainId (numeric). Cursor pagination: limit \<= 100 (default 50), cursor = the last invoiceId (lexicographic) — the ledger is append-only so a lexicographic cursor is stable. CURSOR CAVEAT (round-13 (I), G-5): a lexicographic cursor is NOT insertion-monotonic — an invoice issued mid-scan whose id sorts LOWER than the cursor lands on an earlier page and is missed by the CONTINUING scan (a fresh scan without a cursor always sees it); the (recordedAt, invoiceId) stable-scan ordering stays a service change, disclosed rather than silently assumed. Same fold discipline as the single view: integer money math, derived status, read-time non-compounding late-fee accrual (frozen at DEFAULT per round-13 (H)).

</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```typescript
await client.invoice.listReceivables({
  role: 'issuer',
  status: 'ISSUED',
  currency: 'currency',
  settleChainId: 10,
  limit: 50,
  cursor: 'cursor',
});
```

</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request:** `SkiaApi.ListReceivablesRequest`

</dd>
</dl>

<dl>
<dd>

**requestOptions:** `InvoiceClient.RequestOptions`

</dd>
</dl>
</dd>
</dl>

</dd>
</dl>
</details>
