import * as core from '../../core';

export const PaymentVerificationStatus = {
  Pending: 'pending',
  Confirmed: 'confirmed',
  Failed: 'failed',
} as const;

export type PaymentVerificationStatus =
  (typeof PaymentVerificationStatus)[keyof typeof PaymentVerificationStatus];

export const paymentVerificationStatus = core.cast.identity<PaymentVerificationStatus>();
