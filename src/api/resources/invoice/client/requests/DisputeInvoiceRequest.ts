export interface DisputeInvoiceRequest {
  invoiceId: string;
  /** Atomic units; <= outstanding (partial disputes allowed); SUPERSEDES any open dispute (replace, never sum). */
  disputedAmount: string;
  /** Free text; NOT a negotiation transcript (Phase 2). */
  reason?: string;
  /** Countersignature over the claim digest (the disputedAmount is ledger-recorded — the disclosed boundary). */
  debtorSignature: string;
}
