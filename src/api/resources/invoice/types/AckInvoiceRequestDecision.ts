import * as core from '../../../../core';

export const AckInvoiceRequestDecision = {
  Acknowledge: 'acknowledge',
  Reject: 'reject',
} as const;

export type AckInvoiceRequestDecision =
  (typeof AckInvoiceRequestDecision)[keyof typeof AckInvoiceRequestDecision];

export const ackInvoiceRequestDecision = core.cast.identity<AckInvoiceRequestDecision>();
