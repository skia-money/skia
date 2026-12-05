import * as core from '../../core';

export const WebhookSubscriptionEventsItem = {
  OrderExecuted: 'order.executed',
  WalletCreated: 'wallet.created',
  SessionKeyRevoked: 'session_key.revoked',
} as const;

export type WebhookSubscriptionEventsItem =
  (typeof WebhookSubscriptionEventsItem)[keyof typeof WebhookSubscriptionEventsItem];

export const webhookSubscriptionEventsItem = core.cast.identity<WebhookSubscriptionEventsItem>();
