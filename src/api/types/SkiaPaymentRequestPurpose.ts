import * as core from '../../core';

export const SkiaPaymentRequestPurpose = {
  Quote: 'quote',
  Execution: 'execution',
} as const;

export type SkiaPaymentRequestPurpose =
  (typeof SkiaPaymentRequestPurpose)[keyof typeof SkiaPaymentRequestPurpose];

export const skiaPaymentRequestPurpose = core.cast.identity<SkiaPaymentRequestPurpose>();
