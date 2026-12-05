import { CreditNotice, creditNotice } from '../../../../types/CreditNotice';

export interface CreditNoteRequest {
  invoiceId: string;
  /** The ONLY second EIP-712 type on the invoice surface (confirmed vote #2): an issuer-signed credit note, stored as a CREDIT_NOTE ledger event. Canonical encodeType: CreditNotice(bytes32 claimHash,string creditId, uint256 amount,uint64 issuedAt,string memo) — in the SAME D-INV-1 domain as the referenced claim. The signature MUST recover to the referenced claim's issuer. Bilateral only — no arbitrator role exists in Phase 1. */
  creditNotice: CreditNotice;
  /** 65-byte EIP-712 CreditNotice signature; MUST recover to the referenced claim's issuer. */
  issuerSignature: string;
}
