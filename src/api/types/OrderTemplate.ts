import * as core from '../../core';

/**
 * The UNSIGNED SwapERC20 Order skeleton for ONE payment attempt — the same field set as UnsignedIntent MINUS makerSignature/signatureType (signing is the debtor's agent's job; the signed order binds via the bind endpoint POST /v1/invoices/{invoiceId}/payments/{attemptId}/order — round-13 (B)). THE RECEIPTED LEG CONSTRUCTION — PINNED round-13 (D), B-4: SwapERC20 requires sender.amount > 0 (INVALID_AMOUNT refuted the zero-value sender leg — receipted by the step-3 E2E and the F1 battery), so the template carries TARGET + 1 atomic unit with a 1-atomic-unit round-trip dust leg: debtor-cost = target + fee, creditor-net = target, dust returns to the debtor (the service self-heals the creditor's dust allowance — settlement.ts). TARGET = the attempt's pinned intentAmount or the outstanding at intent creation (never above outstanding at intent creation). The F1 battery receipts the leg bytes against the deployed contract.
 */
export interface OrderTemplate {
  /** The DEBTOR (fee payer by the receipted protocol path — the signer pays the 7 bps on top of the signer leg). */
  signerWallet: string;
  /** swap-direct: the claim currency token; swap-convert: the payment-currency token. */
  signerToken: string;
  /** swap-direct: the attempt's TARGET + 1 atomic-unit dust leg (TARGET = the pinned amount or the outstanding at intent creation — round-13 (D) amount law; the spec's former "exactly face" sentence is SUPERSEDED). swap-convert: the desk-priced payment-currency equivalent of the TARGET + 1 dust unit of the payment currency. */
  signerAmount: string;
  /** The counterparty of the signer leg — the creditor receives the FULL signerAmount (the receipted fee semantics: signer pays signerAmount + fee, fee to Treasury, counterparty receives the full amount). */
  senderWallet: string;
  /** swap-direct: the claim currency token; swap-convert: the claim currency token on the final hop (maxHops: 1). */
  senderToken: string;
  /** The round-trip DUST LEG — 1 atomic unit of the claim currency (swap-convert: of the payment currency), pulled FROM the creditor and returned to the debtor (sender.amount > 0 on-chain — INVALID_AMOUNT refuted the zero-value sender leg; receipted round-13 (D)). */
  senderAmount: string;
  /** The AirSwap protocol fee bps for the order struct (the receipted 7 bps desk fee is the spread path). */
  protocolFee: string;
  /** The attempt's FRESH nonce — never reused (R-2). */
  nonce: string;
  /** Unix seconds; now + 600 — the 10-minute settlement-liveness clock, DISTINCT from the claim's dueAt (two-clocks rule). */
  expiry: string;
}

/**
 * Cast schema for the OrderTemplate model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const orderTemplate = core.cast.identity<OrderTemplate>();

/**
 * Cast schema for mapping API responses to the OrderTemplate application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const orderTemplateResponse = core.cast.object(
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
  ],
);

/**
 * Cast schema for mapping the OrderTemplate application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const orderTemplateRequest = core.cast.object(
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
  ],
);
