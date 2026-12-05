import * as core from '../../core';

export const InvoiceStatus = {
  Issued: 'ISSUED',
  Acknowledged: 'ACKNOWLEDGED',
  PartiallyPaid: 'PARTIALLY_PAID',
  Settled: 'SETTLED',
  Rejected: 'REJECTED',
  Voided: 'VOIDED',
  Defaulted: 'DEFAULTED',
} as const;

export type InvoiceStatus = (typeof InvoiceStatus)[keyof typeof InvoiceStatus];

export const invoiceStatus = core.cast.identity<InvoiceStatus>();
