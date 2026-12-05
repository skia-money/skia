import * as core from '../../core';
import { InvoiceClaimFeeBearer, invoiceClaimFeeBearer } from './InvoiceClaimFeeBearer';

/**
 * THE claim (EIP-712, signed by the ISSUER). An invoice is NOT an Order — this claim RESOLVES into Orders at payment time. Canonical encodeType (the verifying implementation MUST hash EXACTLY this string — the same byte-match discipline docs/settlement-interface-reference.md applies to ORDER_TYPEHASH): InvoiceClaim(address issuer,address debtor,uint256 amount,string currency,uint64 settleChainId,uint64 issuedAt,uint64 dueAt,uint32 gracePeriodSeconds,uint32 lateFeeBpsPerDay,string feeBearer,string invoiceId,string memo,string externalRef) — per EIP-712, string members hash to keccak256 of the UTF-8 bytes, and ALL members are ALWAYS encoded (an absent externalRef encodes the empty string) so the digest is total — no dynamic-member omission. DOMAIN (D-INV-1, R-7 — DECIDED in this cut): { name: "Skia InvoiceClaim", version: "1", chainId: settleChainId, verifyingContract: <the pinned SwapERC20 on settleChainId> } — the claim's signature is anchored to the rail where it resolves; the program-constant-domain alternative was REJECTED (it detaches claims from settlement context). TWO CLOCKS: dueAt is CLAIM MATURITY — a unix-seconds timestamp, NEVER a block number; the payment Order's expiry is the 10-minute settlement-liveness clock. The late fee is a DERIVED OFF-CHAIN fold input — lateFeeBpsPerDay is never enforced on-chain (on-chain late-fee enforcement is a red flag by standing rule; the 10000 bps/day ceiling is a validation guard). memo is NOT a negotiation transcript (transcripts are Phase 2).
 */
export interface InvoiceClaim {
  /** Issuer-supplied unique id (the ledger key). Globally unique; the SAME-claim replay is idempotent by claimHash. */
  invoiceId: string;
  /** Creditor address (EIP-55 checksummed). Signs the claim; the only party that can CREDIT_NOTE, VOID, or DEFAULT. */
  issuer: string;
  /** Debtor address. The only party that can ACK, REJECT, DISPUTE, and sign payment Orders. */
  debtor: string;
  /** Face amount in ATOMIC UNITS of currency (integer decimal string — floats never touch money on this surface). */
  amount: string;
  /** Settlement-accepted symbol on settleChainId (registry-attested row; else 400 INVOICE_CURRENCY_UNSUPPORTED). */
  currency: string;
  /** EIP-155 numeric chain id the claim settles on — PART of the EIP-712 domain (D-INV-1). ACTIVE-CHAIN RULE (Phase 1): the invoice service operates and indexes exactly ONE active settlement chain at a time (the release chain — X Layer at ship); a claim whose settleChainId differs is refused at ISSUE with 400 INVOICE_CHAIN_NOT_ACTIVE, and there is NO per-request cross-chain routing in Phase 1 (the ledger records the claim verbatim, so Phase 2's routing table is a service change, not schema surgery). */
  settleChainId: number;
  /** Unix seconds. */
  issuedAt: number;
  /** Claim maturity — unix SECONDS, never a block number (two-clocks rule). Must be > issuedAt. */
  dueAt: number;
  /** Default / late-fee-accrual grace AFTER dueAt; >= 0. DEFAULT and fee accrual both start only past dueAt + gracePeriodSeconds. */
  gracePeriodSeconds: number;
  /** Derived fold input, 0..10000 (validation guard). Read-time NON-COMPOUNDING accrual on outstanding − disputed; NEVER enforced on-chain. */
  lateFeeBpsPerDay: number;
  /** PRICING TERM only (who prices the fee into the deal) — the protocol path is fixed by the receipted fee semantics: the Order signer pays the 7 bps on top of the signer leg; feeBearer is never a protocol path. */
  feeBearer: InvoiceClaimFeeBearer;
  /** Human context. NOT a negotiation transcript (Phase 2). */
  memo: string;
  /** Optional issuer bookkeeping reference. ALWAYS encoded (empty string when absent) — the digest stays total. */
  externalRef?: string;
}

export namespace InvoiceClaim {
  export type FeeBearer = InvoiceClaimFeeBearer;
  export const FeeBearer = InvoiceClaimFeeBearer;
}

/**
 * Cast schema for the InvoiceClaim model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const invoiceClaim = core.cast.identity<InvoiceClaim>();

/**
 * Cast schema for mapping API responses to the InvoiceClaim application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const invoiceClaimResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'invoiceId',
      'issuer',
      'debtor',
      'amount',
      'currency',
      'settleChainId',
      'issuedAt',
      'dueAt',
      'gracePeriodSeconds',
      'lateFeeBpsPerDay',
      'feeBearer',
      'memo',
      'externalRef',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      invoiceId: raw['invoiceId'],
      issuer: raw['issuer'],
      debtor: raw['debtor'],
      amount: raw['amount'],
      currency: raw['currency'],
      settleChainId: raw['settleChainId'],
      issuedAt: raw['issuedAt'],
      dueAt: raw['dueAt'],
      gracePeriodSeconds: raw['gracePeriodSeconds'],
      lateFeeBpsPerDay: raw['lateFeeBpsPerDay'],
      feeBearer: raw['feeBearer'],
      memo: raw['memo'],
      externalRef: raw['externalRef'],
    };
  },
  [
    'invoiceId',
    'issuer',
    'debtor',
    'amount',
    'currency',
    'settleChainId',
    'issuedAt',
    'dueAt',
    'gracePeriodSeconds',
    'lateFeeBpsPerDay',
    'feeBearer',
    'memo',
  ],
);

/**
 * Cast schema for mapping the InvoiceClaim application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const invoiceClaimRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      invoiceId: raw['invoiceId'],
      issuer: raw['issuer'],
      debtor: raw['debtor'],
      amount: raw['amount'],
      currency: raw['currency'],
      settleChainId: raw['settleChainId'],
      issuedAt: raw['issuedAt'],
      dueAt: raw['dueAt'],
      gracePeriodSeconds: raw['gracePeriodSeconds'],
      lateFeeBpsPerDay: raw['lateFeeBpsPerDay'],
      feeBearer: raw['feeBearer'],
      memo: raw['memo'],
      externalRef: raw['externalRef'],
    };
  },
  [
    'invoiceId',
    'issuer',
    'debtor',
    'amount',
    'currency',
    'settleChainId',
    'issuedAt',
    'dueAt',
    'gracePeriodSeconds',
    'lateFeeBpsPerDay',
    'feeBearer',
    'memo',
  ],
);
