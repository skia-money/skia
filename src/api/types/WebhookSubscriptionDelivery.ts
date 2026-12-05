import * as core from '../../core';

/**
 * CONTRACT (SV-9): the envelope POSTed to callbackUrl.
 */
export interface WebhookSubscriptionDelivery {
  id?: string;
  type?: string;
  createdAt?: string;
  data?: Record<string, unknown>;
}

/**
 * Cast schema for the WebhookSubscriptionDelivery model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const webhookSubscriptionDelivery = core.cast.identity<WebhookSubscriptionDelivery>();

/**
 * Cast schema for mapping API responses to the WebhookSubscriptionDelivery application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const webhookSubscriptionDeliveryResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['id', 'type', 'createdAt', 'data']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return {
    ...__extras,
    id: raw['id'],
    type: raw['type'],
    createdAt: raw['createdAt'],
    data: raw['data'],
  };
}, []);

/**
 * Cast schema for mapping the WebhookSubscriptionDelivery application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const webhookSubscriptionDeliveryRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return { id: raw['id'], type: raw['type'], createdAt: raw['createdAt'], data: raw['data'] };
}, []);
