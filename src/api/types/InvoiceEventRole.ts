import * as core from '../../core';

export const InvoiceEventRole = {
  Issuer: 'ISSUER',
  Debtor: 'DEBTOR',
} as const;

export type InvoiceEventRole = (typeof InvoiceEventRole)[keyof typeof InvoiceEventRole];

export const invoiceEventRole = core.cast.identity<InvoiceEventRole>();
