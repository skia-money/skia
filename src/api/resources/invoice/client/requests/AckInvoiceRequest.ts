import {
  AckInvoiceRequestDecision,
  ackInvoiceRequestDecision,
} from '../../types/AckInvoiceRequestDecision';

export interface AckInvoiceRequest {
  invoiceId: string;
  /** The decision word is ledger-recorded and NOT covered by the countersignature — the disclosed Phase-1 ledger-trust boundary (Phase 2 binds decisions into signed structs alongside the transcript protocol). */
  decision: AckInvoiceRequestDecision;
  /** 65-byte countersignature over the SAME claim digest; MUST recover to claim.debtor and verify against the issued claimHash. */
  debtorSignature: string;
}

export namespace AckInvoiceRequest {
  export type Decision = AckInvoiceRequestDecision;
  export const Decision = AckInvoiceRequestDecision;
}
