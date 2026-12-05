import * as core from '../../../../core';
import {
  CreateWebhookSubscriptionRequestEventsItem,
  createWebhookSubscriptionRequestEventsItem,
} from './CreateWebhookSubscriptionRequestEventsItem';
import { CreateWebhookSubscriptionRequestEvents } from '../../../types/CreateWebhookSubscriptionRequestEvents';

export interface CreateWebhookSubscriptionRequest {
  callbackUrl: string;
  events: CreateWebhookSubscriptionRequestEventsItem[];
  /** DEPRECATED (R4-22): replaced by the signing secret returned ONCE in the 201 response when SV-9 ships. It never was a secret — the server never echoed it. */
  secretHint?: string | null;
}

export namespace CreateWebhookSubscriptionRequest {
  export type Events = CreateWebhookSubscriptionRequestEvents;
  export namespace Events {
    export type Item = CreateWebhookSubscriptionRequestEventsItem;
    export const Item = CreateWebhookSubscriptionRequestEventsItem;
  }
}

/**
 * Cast schema for the CreateWebhookSubscriptionRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const createWebhookSubscriptionRequest =
  core.cast.identity<CreateWebhookSubscriptionRequest>();

/**
 * Cast schema for mapping API responses to the CreateWebhookSubscriptionRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const createWebhookSubscriptionRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['callbackUrl', 'events', 'secretHint']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      callbackUrl: raw['callbackUrl'],
      events: raw['events'],
      secretHint: raw['secretHint'],
    };
  },
  ['callbackUrl', 'events'],
);

/**
 * Cast schema for mapping the CreateWebhookSubscriptionRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const createWebhookSubscriptionRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      callbackUrl: raw['callbackUrl'],
      events: raw['events'],
      secretHint: raw['secretHint'],
    };
  },
  ['callbackUrl', 'events'],
);
