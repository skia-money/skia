import * as core from '../../../../core';
import type * as SkiaApi from '../../..';
import { BaseService } from '../../../../services/base-service';
import {
  BaseClientOptions,
  BaseRequestOptions,
  ContentType,
  HttpResponse,
} from '../../../../http/types';
import { RequestBuilder } from '../../../../http/transport/request-builder';
import { SerializationStyle } from '../../../../http/serialization/base-serializer';
import { SkiaApiError } from '../../../../http/errors/throwable-error';
import { requireCredential, resolveAuthHeaders } from '../../../../http/auth';
import { HttpResponsePromise, WithRawResponse } from '../../../../http/response-promise';
import { Supplier, resolveHeaders } from '../../../../http/utils/supplier';
import { SkiaApiEnvironment } from '../../../../http/environment';
import {
  ListWebhookSubscriptionsResponse,
  listWebhookSubscriptionsResponseResponse,
} from '../types/ListWebhookSubscriptionsResponse';
import {
  CreateWebhookSubscriptionRequest,
  createWebhookSubscriptionRequestRequest,
} from '../types/CreateWebhookSubscriptionRequest';
import {
  WebhookSubscription,
  webhookSubscriptionResponse,
} from '../../../types/WebhookSubscription';
import { Error_ } from '../../../types/Error_';
import { DeleteWebhookSubscriptionRequest } from './requests';

export declare namespace WebhooksClient {
  export type Options = Partial<BaseClientOptions>;
  export interface RequestOptions extends BaseRequestOptions {}
}

/**
 * Client for Webhooks operations.
 * Provides methods to interact with Webhooks-related API endpoints.
 * All methods return promises and handle request/response serialization automatically.
 */
export class WebhooksClient extends BaseService {
  protected listWebhookSubscriptionsConfig?: Partial<BaseClientOptions>;

  protected createWebhookSubscriptionConfig?: Partial<BaseClientOptions>;

  protected deleteWebhookSubscriptionConfig?: Partial<BaseClientOptions>;

  /**
   * Sets method-level configuration for listWebhookSubscriptions.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setListWebhookSubscriptionsConfig(config: Partial<BaseClientOptions>): this {
    this.listWebhookSubscriptionsConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for createWebhookSubscription.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setCreateWebhookSubscriptionConfig(config: Partial<BaseClientOptions>): this {
    this.createWebhookSubscriptionConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for deleteWebhookSubscription.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setDeleteWebhookSubscriptionConfig(config: Partial<BaseClientOptions>): this {
    this.deleteWebhookSubscriptionConfig = config;
    return this;
  }

  /**
   * Owned subscriptions, newest first. Reminder (R4-22): delivery is NOT implemented (SV-9) — these rows describe intent, not flowing events.
   * @param {WebhooksClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.ListWebhookSubscriptionsResponse>} - Subscriptions (newest first)
   *
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.webhooks.listWebhookSubscriptions()
   */
  listWebhookSubscriptions(
    requestOptions?: WebhooksClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.ListWebhookSubscriptionsResponse> {
    return HttpResponsePromise.fromPromise(this.__listWebhookSubscriptions(requestOptions));
  }
  private async __listWebhookSubscriptions(
    requestOptions?: WebhooksClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.ListWebhookSubscriptionsResponse>> {
    const resolvedConfig = this.getResolvedConfig(
      this.listWebhookSubscriptionsConfig,
      requestOptions,
    );
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/webhook/subscriptions')
      .setRequestSchema(core.cast.identity<unknown>())
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: listWebhookSubscriptionsResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([])
      .build();
    return this.client.callWithRawResponse<SkiaApi.ListWebhookSubscriptionsResponse>(_request);
  }

  /**
   * HONESTY FIRST (R4-22 + round-4 addition 4, per CLAIM-1): the CRUD is live but NO delivery engine exists today — no dispatcher, no HMAC, no outbound code. Creating a subscription does NOT imply events will fire; they never do until SV-9 ships. Same honesty pattern as the rebate stub. CONTRACT FROZEN NOW (clients code against it once): events enum ["order.executed", "wallet.created", "session_key.revoked"] (extensible), delivery envelope { id, type, createdAt, data }, HMAC-SHA256 signature header X-Skia-Signature, and the signing secret returned ONCE at creation (secretHint is deprecated — it never was a secret). SSRF rule (ships with SV-9): https-only callbacks + private/IP-range blocklist. Server truth today: `events` strings are stored UNVALIDATED; enum enforcement arrives with SV-9.
   * @param {SkiaApi.CreateWebhookSubscriptionRequest} request
   * @param {WebhooksClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.WebhookSubscription>} - Subscription created (STORED ONLY — delivery pending SV-9; no events fire today)
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.webhooks.createWebhookSubscription({
   *         callbackUrl: "callbackUrl",
   *         events: ["order.executed"]
   *     })
   */
  createWebhookSubscription(
    request: SkiaApi.CreateWebhookSubscriptionRequest,
    requestOptions?: WebhooksClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.WebhookSubscription> {
    return HttpResponsePromise.fromPromise(
      this.__createWebhookSubscription(request, requestOptions),
    );
  }
  private async __createWebhookSubscription(
    request: SkiaApi.CreateWebhookSubscriptionRequest,
    requestOptions?: WebhooksClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.WebhookSubscription>> {
    const resolvedConfig = this.getResolvedConfig(
      this.createWebhookSubscriptionConfig,
      requestOptions,
    );
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/webhook/subscriptions')
      .setRequestSchema(createWebhookSubscriptionRequestRequest)
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: webhookSubscriptionResponse,
        contentType: ContentType.Json,
        status: 201,
      })
      .setDeclaredErrorStatuses([400])
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody(request)
      .build();
    return this.client.callWithRawResponse<SkiaApi.WebhookSubscription>(_request);
  }

  /**
   *
   * @param {SkiaApi.DeleteWebhookSubscriptionRequest} request
   * @param {WebhooksClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<void>} - Deleted (no body — server truth: the v0.3.0 "200" row was a drift; subscriptions/[subscriptionId]/route.ts returns 204).
   *
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.webhooks.deleteWebhookSubscription({
   *         subscriptionId: "subscriptionId"
   *     })
   */
  deleteWebhookSubscription(
    request: SkiaApi.DeleteWebhookSubscriptionRequest,
    requestOptions?: WebhooksClient.RequestOptions,
  ): HttpResponsePromise<void> {
    return HttpResponsePromise.fromPromise(
      this.__deleteWebhookSubscription(request, requestOptions),
    );
  }
  private async __deleteWebhookSubscription(
    request: SkiaApi.DeleteWebhookSubscriptionRequest,
    requestOptions?: WebhooksClient.RequestOptions,
  ): Promise<WithRawResponse<void>> {
    const resolvedConfig = this.getResolvedConfig(
      this.deleteWebhookSubscriptionConfig,
      requestOptions,
    );
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('DELETE')
      .setPath('/api/webhook/subscriptions/{subscriptionId}')
      .setRequestSchema(core.cast.identity<unknown>())
      .addAuthHeaders(
        await resolveAuthHeaders(
          resolvedConfig,
          async () =>
            requireCredential(
              await Supplier.get(resolvedConfig?.token),
              "Please provide 'token' when initializing the client",
            ),
          'Bearer',
        ),
      )
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: core.cast.NEVER as unknown as core.cast.CastSchema<any, any>,
        contentType: ContentType.NoContent,
        status: 204,
      })
      .setDeclaredErrorStatuses([404])
      .addPathParam({
        key: 'subscriptionId',
        value: request.subscriptionId,
      })
      .build();
    return this.client.callWithRawResponse<void>(_request);
  }
}
