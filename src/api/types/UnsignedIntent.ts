import * as core from '../../core';
import {
  UnsignedIntentSignatureType,
  unsignedIntentSignatureType,
} from './UnsignedIntentSignatureType';

/**
 * The COMPLETE SwapERC20 order skeleton, signed by the maker (relayer) with EIP-712 (domain: SwapERC20, version 4, chainId, verifyingContract). This signature is the taker's exit capability: the order is verifiable and self-settleable on-chain. Reveal must echo these fields exactly. WIRE NAME STAYS `unsignedIntent` (R2-7 stability) even though the object CARRIES the maker's signature — the SDK type is honestly `MakerIntent`; the MCP surface already says signedOrder.

 */
export interface UnsignedIntent {
  /** Maker/relayer address. */
  signerWallet: string;
  /** tokenOut as token address. */
  signerToken: string;
  signerAmount: string;
  /** TWO QUOTE FORMS (R4-9): (a) sender-BOUND — bearer present at quote, senderWallet = the bearer; commit must present the same bearer; reveal executes swap(); self-settle exit applies. (b) ZERO-SENDER / permissionless — anonymous quote, senderWallet = 0x0 AS SIGNED (the maker signature covers 0x0 and cannot be re-signed); commit keeps 0x0 and binds commitId → authenticated bearer (SV-6b, LANDED 2026-11-18); reveal executes swapAnySender(). senderWallet is IN the preimage, so the two forms hash differently — the form is bound; no preimage change needed (round-4 addition 5). */
  senderWallet: string;
  /** tokenIn as token address. */
  senderToken: string;
  senderAmount: string;
  protocolFee: string;
  /** AirSwap order nonce (distinct from commitNonce). NONCE BEHAVIOR — x-verification: CLOSED (v0.4.5 — SV-5 closes on the external round-3 two-wallet receipt: two fresh wallets settled atomically WITHOUT the API/relayer, each burn under the CALLER's bitmap; the bytecode reading is confirmed AND receipted): nonceBitmap is TAKER-keyed (SwapERC20.sol:138-139) and swapAnySender() burns under the CALLER's bitmap (line 271) — so ONE signed permissionless quote is fillable ONCE PER DISTINCT TAKER (relayer multi-fill hazard), and maker cancel() does not reach either bitmap (upstream-v4 divergence — upstream is signer-keyed). FIX ON THE BOARD (CV-1, mainnet gate): re-key nonces to signerWallet (upstream v4) BEFORE any integrator hardcodes the SwapERC20 address — the re-key moves the CREATE2 address, the EIP-712 verifyingContract, and re-binds SkiaDefaultPolicy.target + session-key allowlists + the D-INV-1 invoice-claim domain (G-1, round-13 (F): every pre-rekey claimHash breaks — disclosed, acceptable pre-mainnet). Until the re-key: a permissionless quote is a one-fill-per-taker instrument, not a global one-fill. */
  nonce: string;
  /** Unix seconds; matches the quote expiry. */
  expiry: string;
  /** 65-byte r||s||v EIP-712 signature from signerWallet. SIGNING TRAP (external round-2 benchmark; docs/testnet-deployment.md SIGNING TRAP block): the order digest MUST be built with the NESTED OrderERC20 encodeType (Party-style nested structs — order-crypto.ts encodeType). Hashing the on-chain ORDER_TYPEHASH VALUE (0x2584b14e…) over the 12 FLAT scalar fields yields a WRONG digest and the contract reverts UNAUTHORIZED at the signer-match require (SwapERC20.sol:320-323) — a HASH failure indistinguishable from an authorization failure. Self-check before spending gas: the deployed hashOrder (selector 0x8c51e6d0) / hashOrderCore (0x322e6d1a) getters must equal your locally computed digest. UNAUTHORIZED is OVERLOADED on this contract (external round-3): it covers bad signatures (including this hash failure), wrong msg.sender, and missing authorization links — self-diagnose in that order until the CV-1 revert split (SIGNATURE_INVALID / SENDER_MISMATCH / SIGNER_NOT_AUTHORIZED) ships. Full type reference: docs/settlement-interface-reference.md. */
  makerSignature: string;
  /** 0 = EIP-712. */
  signatureType: UnsignedIntentSignatureType;
}

export namespace UnsignedIntent {
  export type SignatureType = UnsignedIntentSignatureType;
}

/**
 * Cast schema for the UnsignedIntent model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const unsignedIntent = core.cast.identity<UnsignedIntent>();

/**
 * Cast schema for mapping API responses to the UnsignedIntent application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const unsignedIntentResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'signerWallet',
      'signerToken',
      'signerAmount',
      'senderWallet',
      'senderToken',
      'senderAmount',
      'protocolFee',
      'nonce',
      'expiry',
      'makerSignature',
      'signatureType',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      senderWallet: raw['senderWallet'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      protocolFee: raw['protocolFee'],
      nonce: raw['nonce'],
      expiry: raw['expiry'],
      makerSignature: raw['makerSignature'],
      signatureType: raw['signatureType'],
    };
  },
  [
    'signerWallet',
    'signerToken',
    'signerAmount',
    'senderWallet',
    'senderToken',
    'senderAmount',
    'protocolFee',
    'nonce',
    'expiry',
    'makerSignature',
    'signatureType',
  ],
);

/**
 * Cast schema for mapping the UnsignedIntent application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const unsignedIntentRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      senderWallet: raw['senderWallet'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      protocolFee: raw['protocolFee'],
      nonce: raw['nonce'],
      expiry: raw['expiry'],
      makerSignature: raw['makerSignature'],
      signatureType: raw['signatureType'],
    };
  },
  [
    'signerWallet',
    'signerToken',
    'signerAmount',
    'senderWallet',
    'senderToken',
    'senderAmount',
    'protocolFee',
    'nonce',
    'expiry',
    'makerSignature',
    'signatureType',
  ],
);
