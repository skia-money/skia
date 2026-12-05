import * as core from '../../core';

export const InvoiceEventType = {
  Issue: 'ISSUE',
  Ack: 'ACK',
  Reject: 'REJECT',
  Dispute: 'DISPUTE',
  CreditNote: 'CREDIT_NOTE',
  Resolve: 'RESOLVE',
  Payment: 'PAYMENT',
  Void: 'VOID',
  Default: 'DEFAULT',
} as const;

export type InvoiceEventType = (typeof InvoiceEventType)[keyof typeof InvoiceEventType];

export const invoiceEventType = core.cast.identity<InvoiceEventType>();
