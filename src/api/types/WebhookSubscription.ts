import * as core from '../../core';
import {
  WebhookSubscriptionEventsItem,
  webhookSubscriptionEventsItem,
} from './WebhookSubscriptionEventsItem';
import {
  WebhookSubscriptionDelivery,
  webhookSubscriptionDelivery,
  webhookSubscriptionDeliveryRequest,
  webhookSubscriptionDeliveryResponse,
} from './WebhookSubscriptionDelivery';
import { WebhookSubscriptionEvents } from './WebhookSubscriptionEvents';

/**
 * DELIVERY NOT IMPLEMENTED (R4-22 + round-4 addition 4, per CLAIM-1): this object describes a STORED subscription — no dispatcher exists today, no events ever fire until SV-9. The contract below is frozen so clients code against it once (same honesty pattern as the rebate 501 stub).
 */
export interface WebhookSubscription {
  subscriptionId: string;
  createdAt: string;
  events: WebhookSubscriptionEventsItem[];
  /** CONTRACT (ships with SV-9): https-only + private/IP-range blocklist (SSRF rule). */
  callbackUrl: string;
  /** CONTRACT (SV-9): HMAC-SHA256 secret, returned ONCE at creation; deliveries carry X-Skia-Signature over the raw body. secretHint is deprecated — it never was a secret. */
  signingSecret?: string;
  /** CONTRACT (SV-9): the envelope POSTed to callbackUrl. */
  delivery?: WebhookSubscriptionDelivery;
}

export namespace WebhookSubscription {
  export type Events = WebhookSubscriptionEvents;
  export namespace Events {
    export type Item = WebhookSubscriptionEventsItem;
    export const Item = WebhookSubscriptionEventsItem;
  }
  export interface Delivery {
    id?: WebhookSubscriptionDelivery['id'];
    type?: WebhookSubscriptionDelivery['type'];
    createdAt?: WebhookSubscriptionDelivery['createdAt'];
    data?: WebhookSubscriptionDelivery['data'];
  }
}

/**
 * Cast schema for the WebhookSubscription model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const webhookSubscription = core.cast.identity<WebhookSubscription>();

/**
 * Cast schema for mapping API responses to the WebhookSubscription application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const webhookSubscriptionResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'subscriptionId',
      'createdAt',
      'events',
      'callbackUrl',
      'signingSecret',
      'delivery',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      subscriptionId: raw['subscriptionId'],
      createdAt: raw['createdAt'],
      events: raw['events'],
      callbackUrl: raw['callbackUrl'],
      signingSecret: raw['signingSecret'],
      delivery:
        raw['delivery'] == null
          ? raw['delivery']
          : webhookSubscriptionDeliveryResponse.parse(raw['delivery']),
    };
  },
  ['subscriptionId', 'createdAt', 'events', 'callbackUrl'],
);

/**
 * Cast schema for mapping the WebhookSubscription application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const webhookSubscriptionRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      subscriptionId: raw['subscriptionId'],
      createdAt: raw['createdAt'],
      events: raw['events'],
      callbackUrl: raw['callbackUrl'],
      signingSecret: raw['signingSecret'],
      delivery:
        raw['delivery'] == null
          ? raw['delivery']
          : webhookSubscriptionDeliveryRequest.parse(raw['delivery']),
    };
  },
  ['subscriptionId', 'createdAt', 'events', 'callbackUrl'],
);
