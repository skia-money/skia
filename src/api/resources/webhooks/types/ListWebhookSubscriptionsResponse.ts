import * as core from '../../../../core';
import {
  WebhookSubscription,
  webhookSubscription,
  webhookSubscriptionRequest,
  webhookSubscriptionResponse,
} from '../../../types/WebhookSubscription';

export interface ListWebhookSubscriptionsResponse {
  subscriptions?: WebhookSubscription[];
}

/**
 * Cast schema for the ListWebhookSubscriptionsResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const listWebhookSubscriptionsResponse =
  core.cast.identity<ListWebhookSubscriptionsResponse>();

/**
 * Cast schema for mapping API responses to the ListWebhookSubscriptionsResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const listWebhookSubscriptionsResponseResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['subscriptions']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return {
    ...__extras,
    subscriptions: Array.isArray(raw['subscriptions'])
      ? (raw['subscriptions'] as any[]).map((v: any) =>
          v == null ? v : webhookSubscriptionResponse.parse(v),
        )
      : (raw['subscriptions'] as any),
  };
}, []);

/**
 * Cast schema for mapping the ListWebhookSubscriptionsResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const listWebhookSubscriptionsResponseRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return {
    subscriptions: Array.isArray(raw['subscriptions'])
      ? (raw['subscriptions'] as any[]).map((v: any) =>
          v == null ? v : webhookSubscriptionRequest.parse(v),
        )
      : (raw['subscriptions'] as any),
  };
}, []);
