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
import { PostPaidQuoteRequest, postPaidQuoteRequestRequest } from '../types/PostPaidQuoteRequest';
import {
  PostPaidQuoteResponse,
  postPaidQuoteResponseResponse,
} from '../types/PostPaidQuoteResponse';
import { Error_ } from '../../../types/Error_';
import { TierStatus, tierStatusResponse } from '../../../types/TierStatus';
import { GetTierHistoryRequest, GetTierRequest } from './requests';
import { TierHistory, tierHistoryResponse } from '../../../types/TierHistory';
import { Leaderboard, leaderboardResponse } from '../../../types/Leaderboard';
import { VerifyPaymentRequest, verifyPaymentRequestRequest } from '../types/VerifyPaymentRequest';
import {
  PaymentVerification,
  paymentVerificationResponse,
} from '../../../types/PaymentVerification';

export declare namespace MonetizationClient {
  export type Options = Partial<BaseClientOptions>;
  export interface RequestOptions extends BaseRequestOptions {}
}

/**
 * Client for Monetization operations.
 * Provides methods to interact with Monetization-related API endpoints.
 * All methods return promises and handle request/response serialization automatically.
 */
export class MonetizationClient extends BaseService {
  protected postPaidQuoteConfig?: Partial<BaseClientOptions>;

  protected getTierConfig?: Partial<BaseClientOptions>;

  protected getTierHistoryConfig?: Partial<BaseClientOptions>;

  protected getLeaderboardConfig?: Partial<BaseClientOptions>;

  protected claimRebateConfig?: Partial<BaseClientOptions>;

  protected verifyPaymentConfig?: Partial<BaseClientOptions>;

  /**
   * Sets method-level configuration for postPaidQuote.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setPostPaidQuoteConfig(config: Partial<BaseClientOptions>): this {
    this.postPaidQuoteConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for getTier.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setGetTierConfig(config: Partial<BaseClientOptions>): this {
    this.getTierConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for getTierHistory.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setGetTierHistoryConfig(config: Partial<BaseClientOptions>): this {
    this.getTierHistoryConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for getLeaderboard.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setGetLeaderboardConfig(config: Partial<BaseClientOptions>): this {
    this.getLeaderboardConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for claimRebate.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setClaimRebateConfig(config: Partial<BaseClientOptions>): this {
    this.claimRebateConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for verifyPayment.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setVerifyPaymentConfig(config: Partial<BaseClientOptions>): this {
    this.verifyPaymentConfig = config;
    return this;
  }

  /**
   * The Edge-layer monetized quote. Without a consumable payment the server answers 402 with an X-Payment-Request header carrying a SkiaPaymentRequest (legacy wire name `x402Version`; NOT the x402 standard — a custom pay-and-resubmit flow, C3 DELIBERATE-NO for Phase 1). Payment settles out of band; verify via POST /api/payment/verify, then resubmit. C3a/C3b hardening fields (expiresAt, requestBinding) are validated whenever present.
   * @param {SkiaApi.PostPaidQuoteRequest} request
   * @param {MonetizationClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.PostPaidQuoteResponse>} - Paid quote (payment already consumed)
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.PaymentRequiredError}
   * @throws {@link SkiaApi.TooManyRequestsError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.monetization.postPaidQuote({
   *         chainId: "ethereum",
   *         tokenIn: "tokenIn",
   *         tokenOut: "tokenOut",
   *         amountIn: "amountIn"
   *     })
   */
  postPaidQuote(
    request: SkiaApi.PostPaidQuoteRequest,
    requestOptions?: MonetizationClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.PostPaidQuoteResponse> {
    return HttpResponsePromise.fromPromise(this.__postPaidQuote(request, requestOptions));
  }
  private async __postPaidQuote(
    request: SkiaApi.PostPaidQuoteRequest,
    requestOptions?: MonetizationClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.PostPaidQuoteResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.postPaidQuoteConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/quote')
      .setRequestSchema(postPaidQuoteRequestRequest)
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
        schema: postPaidQuoteResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 402, 429])
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody(request)
      .build();
    return this.client.callWithRawResponse<SkiaApi.PostPaidQuoteResponse>(_request);
  }

  /**
   *
   * @param {SkiaApi.GetTierRequest} request
   * @param {MonetizationClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.TierStatus>} - Tier status
   *
   * @throws {@link SkiaApi.UnauthorizedError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.monetization.getTier({
   *         agentId: "agentId"
   *     })
   */
  getTier(
    request: SkiaApi.GetTierRequest,
    requestOptions?: MonetizationClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.TierStatus> {
    return HttpResponsePromise.fromPromise(this.__getTier(request, requestOptions));
  }
  private async __getTier(
    request: SkiaApi.GetTierRequest,
    requestOptions?: MonetizationClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.TierStatus>> {
    const resolvedConfig = this.getResolvedConfig(this.getTierConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/tier/{agentId}')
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
        schema: tierStatusResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([401, 403])
      .addPathParam({
        key: 'agentId',
        value: request.agentId,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.TierStatus>(_request);
  }

  /**
   *
   * @param {SkiaApi.GetTierHistoryRequest} request
   * @param {MonetizationClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.TierHistory>} - Tier history records (newest first)
   *
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.monetization.getTierHistory({
   *         agentId: "agentId"
   *     })
   */
  getTierHistory(
    request: SkiaApi.GetTierHistoryRequest,
    requestOptions?: MonetizationClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.TierHistory> {
    return HttpResponsePromise.fromPromise(this.__getTierHistory(request, requestOptions));
  }
  private async __getTierHistory(
    request: SkiaApi.GetTierHistoryRequest,
    requestOptions?: MonetizationClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.TierHistory>> {
    const resolvedConfig = this.getResolvedConfig(this.getTierHistoryConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/tier/{agentId}/history')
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
        schema: tierHistoryResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([403])
      .addPathParam({
        key: 'agentId',
        value: request.agentId,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.TierHistory>(_request);
  }

  /**
   *
   * @param {MonetizationClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.Leaderboard>} - Leaderboard (isYou marks the caller's entry)
   *
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.monetization.getLeaderboard()
   */
  getLeaderboard(
    requestOptions?: MonetizationClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.Leaderboard> {
    return HttpResponsePromise.fromPromise(this.__getLeaderboard(requestOptions));
  }
  private async __getLeaderboard(
    requestOptions?: MonetizationClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.Leaderboard>> {
    const resolvedConfig = this.getResolvedConfig(this.getLeaderboardConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/leaderboard')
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
        schema: leaderboardResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([])
      .build();
    return this.client.callWithRawResponse<SkiaApi.Leaderboard>(_request);
  }

  /**
   * Honest stub: the rebate feature is flagged off and planned for v1.8.0. Returns 501 NOT_IMPLEMENTED today — documented as shipped because the route IS live (docs follow the server).
   * @param {MonetizationClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<void>} - NOT_IMPLEMENTED
   *
   * @throws {@link SkiaApi.NotImplementedError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.monetization.claimRebate()
   */
  claimRebate(requestOptions?: MonetizationClient.RequestOptions): HttpResponsePromise<void> {
    return HttpResponsePromise.fromPromise(this.__claimRebate(requestOptions));
  }
  private async __claimRebate(
    requestOptions?: MonetizationClient.RequestOptions,
  ): Promise<WithRawResponse<void>> {
    const resolvedConfig = this.getResolvedConfig(this.claimRebateConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/rebate')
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
      .setDeclaredErrorStatuses([501])
      .build();
    return this.client.callWithRawResponse<void>(_request);
  }

  /**
   * Confirms a pending payment (pending → confirmed on read when settled). validatedAgainstSupportedTokens mirrors the accepted-set check (x-token-tiers).
   * @param {SkiaApi.VerifyPaymentRequest} request
   * @param {MonetizationClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.PaymentVerification>} - Payment verification
   *
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.monetization.verifyPayment({
   *         paymentId: "paymentId"
   *     })
   */
  verifyPayment(
    request: SkiaApi.VerifyPaymentRequest,
    requestOptions?: MonetizationClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.PaymentVerification> {
    return HttpResponsePromise.fromPromise(this.__verifyPayment(request, requestOptions));
  }
  private async __verifyPayment(
    request: SkiaApi.VerifyPaymentRequest,
    requestOptions?: MonetizationClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.PaymentVerification>> {
    const resolvedConfig = this.getResolvedConfig(this.verifyPaymentConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/payment/verify')
      .setRequestSchema(verifyPaymentRequestRequest)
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
        schema: paymentVerificationResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([404])
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody(request)
      .build();
    return this.client.callWithRawResponse<SkiaApi.PaymentVerification>(_request);
  }
}
