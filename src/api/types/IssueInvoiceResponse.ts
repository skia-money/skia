import * as core from '../../core';
import {
  IssueInvoiceResponseRestrictionCheck,
  issueInvoiceResponseRestrictionCheck,
} from './IssueInvoiceResponseRestrictionCheck';
import { InvoiceStatus, invoiceStatus } from './InvoiceStatus';

export interface IssueInvoiceResponse {
  invoiceId: string;
  /** keccak256(0x19 ‖ 0x01 ‖ domainSeparator ‖ structHash) — the claim's EIP-712 digest ITSELF (round-13 (F) pin, G-1; reference implementation src/lib/server/invoice-claim.ts) — the digest every countersignature references. */
  claimHash: string;
  /** Issuance-gate outcome (R-4): attested = encoded restrictions were read and checked (no overlap); no-attestation = metadata absent OR registry transport failure (allow + LOUD flag); stale = provenance past verifyCadenceSeconds, treated as absent. The gate is APPLICATION-LAYER policy consuming registry-encoded data — the registry still ENCODES restrictions and does NOT ENFORCE them (v0.2.0 posture unchanged). */
  restrictionCheck: IssueInvoiceResponseRestrictionCheck;
  /** DERIVED FOLD STATE — NEVER STORED (property-tested: no unreachable states; overdue/partial always derivable from the event list). Fold skeleton: ISSUE -> ISSUED; +ACK -> ACKNOWLEDGED; +first RECEIPTED payment while outstanding > 0 -> PARTIALLY_PAID; outstanding == 0 -> SETTLED (terminal); +REJECT -> REJECTED (terminal); +VOID -> VOIDED (terminal) — VOID GUARD (round-13 (G), G-2): REFUSED once paidToDate > 0 (409 INVOICE_STATE_INVALID) — a VOID after money moved strands debtor funds on the out-of-band refund path; VOID stays a clean-withdrawal instrument for UNPAID claims and moneyed claims unwind with credit notes (creditedToDate does NOT trip the guard); +DEFAULT (issuer-signed, ONLY after dueAt + gracePeriodSeconds, ONLY from a non-terminal state with outstanding > 0) -> DEFAULTED (terminal). DEFAULT is an ASSERTED issuer-declared reputation signal after grace — NOT cryptographic proof of non-payment (the debtor may have paid on a rail outside the issuer's view; R-5 — decentralized default attestation is Phase 3). LATE-FEE CLOCK (round-13 (H), G-3): the accrual clock FREEZES at the DEFAULT event's recordedAt once the invoice is DEFAULTED — terminals are absorbing, the fee clock stops with the status (the base stays the live undisputed remainder). OVERDUE and OPEN-DISPUTE are orthogonal FLAGS on the Receivable view, not states. Payments received on a VOIDED/REJECTED claim are recorded as events; refunds are OUT-OF-BAND in Phase 1 (disclosed — no on-chain refund rail exists for them). */
  status: InvoiceStatus;
}

export namespace IssueInvoiceResponse {
  export type RestrictionCheck = IssueInvoiceResponseRestrictionCheck;
  export const RestrictionCheck = IssueInvoiceResponseRestrictionCheck;
}

/**
 * Cast schema for the IssueInvoiceResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const issueInvoiceResponse = core.cast.identity<IssueInvoiceResponse>();

/**
 * Cast schema for mapping API responses to the IssueInvoiceResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const issueInvoiceResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'invoiceId',
      'claimHash',
      'restrictionCheck',
      'status',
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
      claimHash: raw['claimHash'],
      restrictionCheck: raw['restrictionCheck'],
      status: raw['status'],
    };
  },
  ['invoiceId', 'claimHash', 'restrictionCheck', 'status'],
);

/**
 * Cast schema for mapping the IssueInvoiceResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const issueInvoiceResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      invoiceId: raw['invoiceId'],
      claimHash: raw['claimHash'],
      restrictionCheck: raw['restrictionCheck'],
      status: raw['status'],
    };
  },
  ['invoiceId', 'claimHash', 'restrictionCheck', 'status'],
);
