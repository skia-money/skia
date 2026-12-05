import * as core from '../../core';

export const InvoiceClaimFeeBearer = {
  Debtor: 'debtor',
  Issuer: 'issuer',
} as const;

export type InvoiceClaimFeeBearer =
  (typeof InvoiceClaimFeeBearer)[keyof typeof InvoiceClaimFeeBearer];

export const invoiceClaimFeeBearer = core.cast.identity<InvoiceClaimFeeBearer>();
