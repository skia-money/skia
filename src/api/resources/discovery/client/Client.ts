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
import { LayerInfo, layerInfoResponse } from '../../../types/LayerInfo';

export declare namespace DiscoveryClient {
  export type Options = Partial<BaseClientOptions>;
  export interface RequestOptions extends BaseRequestOptions {}
}

/**
 * Client for Discovery operations.
 * Provides methods to interact with Discovery-related API endpoints.
 * All methods return promises and handle request/response serialization automatically.
 */
export class DiscoveryClient extends BaseService {
  protected getLayerInfoConfig?: Partial<BaseClientOptions>;

  /**
   * Sets method-level configuration for getLayerInfo.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setGetLayerInfoConfig(config: Partial<BaseClientOptions>): this {
    this.getLayerInfoConfig = config;
    return this;
  }

  /**
   * Public discovery surface. supportedChains carries the CONTRACT-5/C10 honesty fields (status + the REAL testnet settlementChainIdNumeric); supportedTokens is the ACCEPTED symbol set (tier facts live in info.x-token-tiers and the registry). signedBuilderMessage is the builder attestation — the SAME mechanism the registry reuses (RFC §6.5).
   * @param {DiscoveryClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.LayerInfo>} - Layer info
   *
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.discovery.getLayerInfo()
   */
  getLayerInfo(
    requestOptions?: DiscoveryClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.LayerInfo> {
    return HttpResponsePromise.fromPromise(this.__getLayerInfo(requestOptions));
  }
  private async __getLayerInfo(
    requestOptions?: DiscoveryClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.LayerInfo>> {
    const resolvedConfig = this.getResolvedConfig(this.getLayerInfoConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/layer-info')
      .setRequestSchema(core.cast.identity<unknown>())
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: layerInfoResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([])
      .build();
    return this.client.callWithRawResponse<SkiaApi.LayerInfo>(_request);
  }
}
