import * as core from '../../../../core';

export const BindPaymentOrderResponseStatus = {
  OrderSigned: 'ORDER_SIGNED',
} as const;

export type BindPaymentOrderResponseStatus =
  (typeof BindPaymentOrderResponseStatus)[keyof typeof BindPaymentOrderResponseStatus];

export const bindPaymentOrderResponseStatus = core.cast.identity<BindPaymentOrderResponseStatus>();
