import * as core from '../../core';

export const PaymentAttemptTemplateId = {
  SwapDirect: 'swap-direct',
  SwapConvert: 'swap-convert',
  SwapSponsored: 'swap-sponsored',
} as const;

export type PaymentAttemptTemplateId =
  (typeof PaymentAttemptTemplateId)[keyof typeof PaymentAttemptTemplateId];

export const paymentAttemptTemplateId = core.cast.identity<PaymentAttemptTemplateId>();
