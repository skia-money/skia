import * as core from '../../core';

export const SkiaPaymentRequestScheme = {
  Erc20: 'erc20',
} as const;

export type SkiaPaymentRequestScheme =
  (typeof SkiaPaymentRequestScheme)[keyof typeof SkiaPaymentRequestScheme];

export const skiaPaymentRequestScheme = core.cast.identity<SkiaPaymentRequestScheme>();
