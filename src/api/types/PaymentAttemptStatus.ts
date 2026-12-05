import * as core from '../../core';

export const PaymentAttemptStatus = {
  IntentCreated: 'INTENT_CREATED',
  OrderSigned: 'ORDER_SIGNED',
  Submitted: 'SUBMITTED',
  Receipted: 'RECEIPTED',
  Failed: 'FAILED',
  Expired: 'EXPIRED',
} as const;

export type PaymentAttemptStatus = (typeof PaymentAttemptStatus)[keyof typeof PaymentAttemptStatus];

export const paymentAttemptStatus = core.cast.identity<PaymentAttemptStatus>();
