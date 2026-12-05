import * as core from '../../core';

export const PaymentIntentResponseSettleVia = {
  CommitReveal: 'commit-reveal',
} as const;

export type PaymentIntentResponseSettleVia =
  (typeof PaymentIntentResponseSettleVia)[keyof typeof PaymentIntentResponseSettleVia];

export const paymentIntentResponseSettleVia = core.cast.identity<PaymentIntentResponseSettleVia>();
