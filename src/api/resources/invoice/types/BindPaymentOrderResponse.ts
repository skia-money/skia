import * as core from '../../../../core';
import {
  BindPaymentOrderResponseStatus,
  bindPaymentOrderResponseStatus,
} from './BindPaymentOrderResponseStatus';

export interface BindPaymentOrderResponse {
  attemptId: string;
  status: BindPaymentOrderResponseStatus;
  /** The signed Order's digest — binds attempt <-> commit on the existing lanes. */
  orderDigest: string;
}

export namespace BindPaymentOrderResponse {
  export type Status = BindPaymentOrderResponseStatus;
  export const Status = BindPaymentOrderResponseStatus;
}

/**
 * Cast schema for the BindPaymentOrderResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const bindPaymentOrderResponse = core.cast.identity<BindPaymentOrderResponse>();

/**
 * Cast schema for mapping API responses to the BindPaymentOrderResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const bindPaymentOrderResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['attemptId', 'status', 'orderDigest']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      attemptId: raw['attemptId'],
      status: raw['status'],
      orderDigest: raw['orderDigest'],
    };
  },
  ['attemptId', 'status', 'orderDigest'],
);

/**
 * Cast schema for mapping the BindPaymentOrderResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const bindPaymentOrderResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { attemptId: raw['attemptId'], status: raw['status'], orderDigest: raw['orderDigest'] };
  },
  ['attemptId', 'status', 'orderDigest'],
);
