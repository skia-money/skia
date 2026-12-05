import * as core from '../../../../core';

export const CreateWebhookSubscriptionRequestEventsItem = {
  OrderExecuted: 'order.executed',
  WalletCreated: 'wallet.created',
  SessionKeyRevoked: 'session_key.revoked',
} as const;

export type CreateWebhookSubscriptionRequestEventsItem =
  (typeof CreateWebhookSubscriptionRequestEventsItem)[keyof typeof CreateWebhookSubscriptionRequestEventsItem];

export const createWebhookSubscriptionRequestEventsItem =
  core.cast.identity<CreateWebhookSubscriptionRequestEventsItem>();
