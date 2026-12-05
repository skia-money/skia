import * as core from '../../core';

/**
 * The exact 9-field SwapERC20 EIP-712 struct + 2 auxiliary submission fields. Field names are contract-bound; do not rename.

 */
export interface AirSwapOrder {
  nonce: string;
  expiry: string;
  signerWallet: string;
  signerToken: string;
  signerAmount: string;
  protocolFee: string;
  /** Taker; must match msg.sender at settlement (swap()). ZERO-SENDER FORM (R4-9): 0x0 as signed — reveal resolves the entryPoint to swapAnySender() from the STORED commit sender (SV-6b, LANDED 2026-11-18). */
  senderWallet: string;
  senderToken: string;
  senderAmount: string;
  /** EIP-712 signature from signerWallet. */
  signature: string;
  /** 0 for EIP-712. */
  signatureType: number;
}

/**
 * Cast schema for the AirSwapOrder model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const airSwapOrder = core.cast.identity<AirSwapOrder>();

/**
 * Cast schema for mapping API responses to the AirSwapOrder application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const airSwapOrderResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'nonce',
      'expiry',
      'signerWallet',
      'signerToken',
      'signerAmount',
      'protocolFee',
      'senderWallet',
      'senderToken',
      'senderAmount',
      'signature',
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
      nonce: raw['nonce'],
      expiry: raw['expiry'],
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      protocolFee: raw['protocolFee'],
      senderWallet: raw['senderWallet'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      signature: raw['signature'],
      signatureType: raw['signatureType'],
    };
  },
  [
    'nonce',
    'expiry',
    'signerWallet',
    'signerToken',
    'signerAmount',
    'protocolFee',
    'senderWallet',
    'senderToken',
    'senderAmount',
    'signature',
    'signatureType',
  ],
);

/**
 * Cast schema for mapping the AirSwapOrder application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const airSwapOrderRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      nonce: raw['nonce'],
      expiry: raw['expiry'],
      signerWallet: raw['signerWallet'],
      signerToken: raw['signerToken'],
      signerAmount: raw['signerAmount'],
      protocolFee: raw['protocolFee'],
      senderWallet: raw['senderWallet'],
      senderToken: raw['senderToken'],
      senderAmount: raw['senderAmount'],
      signature: raw['signature'],
      signatureType: raw['signatureType'],
    };
  },
  [
    'nonce',
    'expiry',
    'signerWallet',
    'signerToken',
    'signerAmount',
    'protocolFee',
    'senderWallet',
    'senderToken',
    'senderAmount',
    'signature',
    'signatureType',
  ],
);
