import * as core from '../../../../core';

export const PaymentIntentRequestTemplateId = {
  SwapDirect: 'swap-direct',
  SwapConvert: 'swap-convert',
  SwapSponsored: 'swap-sponsored',
} as const;

export type PaymentIntentRequestTemplateId =
  (typeof PaymentIntentRequestTemplateId)[keyof typeof PaymentIntentRequestTemplateId];

export const paymentIntentRequestTemplateId = core.cast.identity<PaymentIntentRequestTemplateId>();
