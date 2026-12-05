export interface IssueSessionKeyRequest {
  address: string;
  label?: string;
  expiryHours?: number;
  /** Decimal ETH amount. NATIVE-VALUE cap per rolling 24h (SkiaAccount.validateUserOp) — NOT an ERC-20 trade-volume cap (R4-4); the per-token dailyTokenLimit below is the token-notional bound. An agent reading this as a spend cap is wrong by design. */
  dailyLimitEth?: string;
  /** HUMAN-units decimal token amount — per-token 24h outflow cap applied to EVERY settlement token (USDC + DAI at their decimals; SessionTokenCap.dailyLimitRaw). v4 (P0-3, BUILT 2026-11-15): the account fails closed on settlement for tokens without a configured cap, so issuance ALWAYS binds caps — a spec-conformant client that omits this field gets the default, never a 400 (SESSION_TOKEN_CAPS_REQUIRED guards the lib entry for direct callers only). v3-generation accounts (current deployed fleet until the repin wave) do NOT enforce caps on-chain. */
  dailyTokenLimit?: string;
}
