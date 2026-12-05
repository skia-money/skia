import * as core from '../../../../core';
import {
  InvoiceClaim,
  invoiceClaim,
  invoiceClaimRequest,
  invoiceClaimResponse,
} from '../../../types/InvoiceClaim';

export interface IssueInvoiceRequest {
  /** THE claim (EIP-712, signed by the ISSUER). An invoice is NOT an Order — this claim RESOLVES into Orders at payment time. Canonical encodeType (the verifying implementation MUST hash EXACTLY this string — the same byte-match discipline docs/settlement-interface-reference.md applies to ORDER_TYPEHASH): InvoiceClaim(address issuer,address debtor,uint256 amount,string currency,uint64 settleChainId,uint64 issuedAt,uint64 dueAt,uint32 gracePeriodSeconds,uint32 lateFeeBpsPerDay,string feeBearer,string invoiceId,string memo,string externalRef) — per EIP-712, string members hash to keccak256 of the UTF-8 bytes, and ALL members are ALWAYS encoded (an absent externalRef encodes the empty string) so the digest is total — no dynamic-member omission. DOMAIN (D-INV-1, R-7 — DECIDED in this cut): { name: "Skia InvoiceClaim", version: "1", chainId: settleChainId, verifyingContract: <the pinned SwapERC20 on settleChainId> } — the claim's signature is anchored to the rail where it resolves; the program-constant-domain alternative was REJECTED (it detaches claims from settlement context). TWO CLOCKS: dueAt is CLAIM MATURITY — a unix-seconds timestamp, NEVER a block number; the payment Order's expiry is the 10-minute settlement-liveness clock. The late fee is a DERIVED OFF-CHAIN fold input — lateFeeBpsPerDay is never enforced on-chain (on-chain late-fee enforcement is a red flag by standing rule; the 10000 bps/day ceiling is a validation guard). memo is NOT a negotiation transcript (transcripts are Phase 2). */
  claim: InvoiceClaim;
  /** 65-byte r||s||v EIP-712 signature over the claim digest (D-INV-1 domain); MUST recover to claim.issuer. */
  issuerSignature: string;
  /** Optional — the counterparties' (issuer + debtor) jurisdiction codes, ISSUER-DECLARED at ISSUE (Amendment 2, D): ISO-3166 alpha-2 (e.g. "US", "CA"), case-insensitive, deduplicated; malformed entries are 400 INVALID_PARAM. Consumed by the R-4 issuance gate: on a RESTRICTED currency the declaration is REQUIRED (an absent declaration refuses 422 — the gate cannot clear what it cannot check); on an unrestricted currency it is unused (the response flags no-attestation). Phase 2 replaces the issuer declaration with attested counterparty identity — a SERVICE change, never a schema surgery. */
  counterpartyJurisdictions?: string[];
}

/**
 * Cast schema for the IssueInvoiceRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const issueInvoiceRequest = core.cast.identity<IssueInvoiceRequest>();

/**
 * Cast schema for mapping API responses to the IssueInvoiceRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const issueInvoiceRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'claim',
      'issuerSignature',
      'counterpartyJurisdictions',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      claim: raw['claim'] == null ? raw['claim'] : invoiceClaimResponse.parse(raw['claim']),
      issuerSignature: raw['issuerSignature'],
      counterpartyJurisdictions: raw['counterpartyJurisdictions'],
    };
  },
  ['claim', 'issuerSignature'],
);

/**
 * Cast schema for mapping the IssueInvoiceRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const issueInvoiceRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      claim: raw['claim'] == null ? raw['claim'] : invoiceClaimRequest.parse(raw['claim']),
      issuerSignature: raw['issuerSignature'],
      counterpartyJurisdictions: raw['counterpartyJurisdictions'],
    };
  },
  ['claim', 'issuerSignature'],
);
