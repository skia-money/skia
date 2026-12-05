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
import { HttpResponsePromise, WithRawResponse } from '../../../../http/response-promise';
import { Supplier, resolveHeaders } from '../../../../http/utils/supplier';
import { SkiaApiEnvironment } from '../../../../http/environment';
import { CreateWalletRequest, createWalletRequestRequest } from '../types/CreateWalletRequest';
import {
  CreateWalletResponse,
  createWalletResponseResponse,
} from '../../../types/CreateWalletResponse';
import { Error_ } from '../../../types/Error_';
import { WalletSummary, walletSummaryResponse } from '../../../types/WalletSummary';
import { GetWalletRequest, ListWalletOrdersRequest, TapFaucetRequest } from './requests';
import {
  ListWalletOrdersResponse,
  listWalletOrdersResponseResponse,
} from '../types/ListWalletOrdersResponse';
import { FaucetResult, faucetResultResponse } from '../../../types/FaucetResult';

export declare namespace WalletsClient {
  export type Options = Partial<BaseClientOptions>;
  export interface RequestOptions extends BaseRequestOptions {}
}

/**
 * Client for Wallets operations.
 * Provides methods to interact with Wallets-related API endpoints.
 * All methods return promises and handle request/response serialization automatically.
 */
export class WalletsClient extends BaseService {
  protected createWalletConfig?: Partial<BaseClientOptions>;

  protected getWalletConfig?: Partial<BaseClientOptions>;

  protected listWalletOrdersConfig?: Partial<BaseClientOptions>;

  protected tapFaucetConfig?: Partial<BaseClientOptions>;

  /**
   * Sets method-level configuration for createWallet.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setCreateWalletConfig(config: Partial<BaseClientOptions>): this {
    this.createWalletConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for getWallet.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setGetWalletConfig(config: Partial<BaseClientOptions>): this {
    this.getWalletConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for listWalletOrders.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setListWalletOrdersConfig(config: Partial<BaseClientOptions>): this {
    this.listWalletOrdersConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for tapFaucet.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setTapFaucetConfig(config: Partial<BaseClientOptions>): this {
    this.tapFaucetConfig = config;
    return this;
  }

  /**
   * Custody is SERVER-CUSTODIAL — the ONLY Phase-1 production path (external custody is typed for wire completeness but NOT verified E2E; self-custody claims wait for the external-path gate, R2-13). chainBootstrapError is surfaced for observability; the wallet remains fully usable via DB seeds + a later faucet tap.
   * @param {SkiaApi.CreateWalletRequest} request
   * @param {WalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.CreateWalletResponse>} - Wallet created
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.wallets.createWallet({})
   */
  createWallet(
    request: SkiaApi.CreateWalletRequest = {},
    requestOptions?: WalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.CreateWalletResponse> {
    return HttpResponsePromise.fromPromise(this.__createWallet(request, requestOptions));
  }
  private async __createWallet(
    request: SkiaApi.CreateWalletRequest = {},
    requestOptions?: WalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.CreateWalletResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.createWalletConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = await (async () => {
      let _requestBuilder = new RequestBuilder()
        .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
        .setBaseUrl(resolvedBaseUrl)
        .setMethod('POST')
        .setPath('/api/wallets')
        .setRequestSchema(createWalletRequestRequest)
        .setRequestContentType(ContentType.Json)
        .addResponse({
          schema: createWalletResponseResponse,
          contentType: ContentType.Json,
          status: 201,
        })
        .setDeclaredErrorStatuses([400]);
      if (request !== undefined) {
        _requestBuilder = _requestBuilder
          .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
          .addBody(request);
      }
      return _requestBuilder.build();
    })();
    return this.client.callWithRawResponse<SkiaApi.CreateWalletResponse>(_request);
  }

  /**
   * The canonical chain-facts read: settlementNetwork carries the REAL EIP-155 id the EIP-712 domain is built from — prefer it over label ids (R2-2). Currently unguarded on testnet (see x-auth-posture).
   * @param {SkiaApi.GetWalletRequest} request
   * @param {WalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.WalletSummary>} - Wallet summary
   *
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.wallets.getWallet({
   *         address: "address"
   *     })
   */
  getWallet(
    request: SkiaApi.GetWalletRequest,
    requestOptions?: WalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.WalletSummary> {
    return HttpResponsePromise.fromPromise(this.__getWallet(request, requestOptions));
  }
  private async __getWallet(
    request: SkiaApi.GetWalletRequest,
    requestOptions?: WalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.WalletSummary>> {
    const resolvedConfig = this.getResolvedConfig(this.getWalletConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/wallets/{address}')
      .setRequestSchema(core.cast.identity<unknown>())
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: walletSummaryResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([404])
      .addPathParam({
        key: 'address',
        value: request.address,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.WalletSummary>(_request);
  }

  /**
   * The real route (C6): orders are indexed BY WALLET. The fictional GET /api/orders/{orderId} never existed and does not enter this spec. txHash is null for DB-simulated settlements (mirrors RevealResponse).
   * @param {SkiaApi.ListWalletOrdersRequest} request
   * @param {WalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.ListWalletOrdersResponse>} - Trade records
   *
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.wallets.listWalletOrders({
   *         address: "address"
   *     })
   */
  listWalletOrders(
    request: SkiaApi.ListWalletOrdersRequest,
    requestOptions?: WalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.ListWalletOrdersResponse> {
    return HttpResponsePromise.fromPromise(this.__listWalletOrders(request, requestOptions));
  }
  private async __listWalletOrders(
    request: SkiaApi.ListWalletOrdersRequest,
    requestOptions?: WalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.ListWalletOrdersResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.listWalletOrdersConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/wallets/{address}/orders')
      .setRequestSchema(core.cast.identity<unknown>())
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: listWalletOrdersResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([])
      .addPathParam({
        key: 'address',
        value: request.address,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.ListWalletOrdersResponse>(_request);
  }

  /**
   * Mocks have an open faucet(); zero value. mode reports whether the tap minted on-chain (active network) or simulated; gasTopUp reports the sponsor grant when one was wired. HONESTY (R4-2): this surface is anonymous BY DECISION on testnet and is an anonymous WRITE that can trigger real on-chain relayer transfers on the backed chain — a known griefing vector for relayer gas/inventory; the posture call is SV-1 (keep-open vs bearer-gate). Address errors are 404 (server truth), not 400 (R4-12).
   * @param {SkiaApi.TapFaucetRequest} request
   * @param {WalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.FaucetResult>} - Faucet result + refreshed balances
   *
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link SkiaApi.TooManyRequestsError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.wallets.tapFaucet({
   *         address: "address"
   *     })
   */
  tapFaucet(
    request: SkiaApi.TapFaucetRequest,
    requestOptions?: WalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.FaucetResult> {
    return HttpResponsePromise.fromPromise(this.__tapFaucet(request, requestOptions));
  }
  private async __tapFaucet(
    request: SkiaApi.TapFaucetRequest,
    requestOptions?: WalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.FaucetResult>> {
    const resolvedConfig = this.getResolvedConfig(this.tapFaucetConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/wallets/{address}/faucet')
      .setRequestSchema(core.cast.identity<unknown>())
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: faucetResultResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([404, 429])
      .addPathParam({
        key: 'address',
        value: request.address,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.FaucetResult>(_request);
  }
}
