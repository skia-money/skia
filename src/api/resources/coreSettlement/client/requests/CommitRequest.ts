import { SkiaChainId, skiaChainId } from '../../../../types/SkiaChainId';

export interface CommitRequest {
  /** Response-REPLAY aid, NOT the correctness mechanism (R4-5): once-only settlement is a SERVER invariant (transactional claim-before-execute, SV-2 — LANDED 2026-11-18). Scope = one logical reveal (one commitId); TTL = the commitment's lifetime; same key with a DIFFERENT body or caller → 400 IDEMPOTENCY_REUSED (SV-3, LANDED 2026-11-18). Still send it on every attempt: with it, a retried reveal gets the stored response; without it, a retried reveal after a lost response relies on ALREADY_REVEALED (400) as the recovery answer. */
  'Idempotency-Key'?: string;
  /** keccak256(abi.encodePacked(signerWallet, signerToken, signerAmount, senderWallet, senderToken, senderAmount, commitNonce, commitmentExpiry)). Server recomputes at reveal over the STORED commitNonce + stored commitmentExpiry (the server values are authoritative — one preimage description, one rule); mismatch → 400 HASH_MISMATCH. PREIMAGE FROZEN, EXPLICITLY (R4-15): chainId and protocolFee are deliberately NOT preimage fields (hash parity proven live 32/32 — do-not-regress). Consequence: the commitment is chain-agnostic under deterministic same-address deployments, and zero-sender (0x0) commits hash differently from sender-bound ones — the form is bound by the preimage itself. Mainnet gate: adding chainId is a v2 preimage break — decided BEFORE mainnet, never after. */
  commitmentHash: string;
  /** Commit-phase anti-replay value (bytes32 hex; R4-25 pattern). */
  commitNonce: string;
  signerWallet: string;
  signerToken: string;
  signerAmount: string;
  /** Sender-BOUND form: the taker; must match the authenticated bearer (403 FORBIDDEN otherwise). ZERO-SENDER form (R4-9): stays 0x0 AS SIGNED and the sender-match check is EXEMPT at commit — the maker signature covers 0x0 and cannot be re-signed; commit binds commitId → authenticated bearer instead (SV-6b, LANDED 2026-11-18 — the server accepts this form; only the binding bearer may reveal). */
  senderWallet: string;
  senderToken: string;
  senderAmount: string;
  /** unix-seconds STRING (canonical, C9/CR-11). The hash canonicalizes to uint256 seconds either way — parity proven live 32/32 — but a hashed field with two accepted wire formats invites mismatches; the SDK sends exactly one format. ISO is still accepted server-side during the transition ONLY. (The v0.1.0 `format: date-time` pin is REMOVED.) ORDERING INVARIANT (R4-14): revealDeadline ≤ commitmentExpiry == order.expiry. */
  commitmentExpiry: string;
  /** App-chain key. 8 live + 4 dormant (taiko/bsc/polygon/hyperevm — wire-accepted only; no deployment; the SDK refuses them client-side; hyperevm is staged with its deployment pre-verified in simulation — mainnet id 999 probe-verified, testnet 998). monad joined LIVE in v0.4.5 via DEPLOYMENT REPRODUCTION (canonical set replayed from the recovered salts/initcodes by a non-original wallet, 2026-11-19, battery green): mainnet id 143, testnet id 10143 — both probe-verified via eth_chainId (rpc.monad.xyz / rpc-testnet.monadinfra.com). ROBINHOOD MAINNET FACT (probe-verified 2026-11-19): Robinhood Chain mainnet EXISTS — id 4663 (eth_chainId 0x1237); the testnet id 46630 remains the settlement + alias lane pre-mainnet-integration. ALIAS DISCIPLINE (R4-26): where numeric EIP-155 ids are accepted (MCP layer), they resolve to TESTNET settlementChainIdNumeric values only — mainnet labels are forbidden pre-mainnet (MCP schema v0.1.2 carries the same sentence); the MCP numeric alias additions (4663 / 143 / 10143 / 998 / 999) are queued for the v0.1.4 regen so runtime and docs move together. */
  chainId?: SkiaChainId;
  /** ADDITIVE (CR-12): links the commit to its quote when one exists. */
  quoteId?: string;
}
