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
import { RegistryResponse, registryResponseResponse } from '../../../types/RegistryResponse';
import { GetRegistryRequest } from './requests';

export declare namespace RegistryClient {
  export type Options = Partial<BaseClientOptions>;
  export interface RequestOptions extends BaseRequestOptions {}
}

/**
 * Client for Registry operations.
 * Provides methods to interact with Registry-related API endpoints.
 * All methods return promises and handle request/response serialization automatically.
 */
export class RegistryClient extends BaseService {
  protected getRegistryConfig?: Partial<BaseClientOptions>;

  /**
   * Sets method-level configuration for getRegistry.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setGetRegistryConfig(config: Partial<BaseClientOptions>): this {
    this.getRegistryConfig = config;
    return this;
  }

  /**
   * Read-only, public (same posture as layer-info): every asset described by six attested property groups (exposure, backing, yield, control, reach, mechanics) PLUS the v0.2.0 capability-graph assurance axes (legalClass, jurisdictionRestrictions, oracleProvenance, opinion, verificationRefs), reached through routes that carry executor, price source, latency, reversibility and the v0.2.0 trust-chain axes (venue, venueRelationship, capabilityState, activationTier). FACTS, NOT ADVICE — quotes remain the only executable numbers; there is no recommendation endpoint; opinion.* is namespaced and never executable. REGISTRY READS NEVER GATE: a gated route appears with executableNow: false, never as an error; PHASE_GATED (501) applies only to execution paths. LIVE since v0.4.4: served by the config-as-code registry lib that passed the 29/29 first-test (tool-results/registry-first-test); schema v0.1.0 at launch, extended additively to v0.2.0 in v0.4.6 (first-test now 41/41 incl. the CG-* capability-graph legs). Attestation reuses the layer-info signedBuilderMessage mechanism verbatim (no new trust root). Queries against dormant chains return an empty result with a note — reads are friendlier than throws.
   * @param {SkiaApi.GetRegistryRequest} request
   * @param {RegistryClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.RegistryResponse>} - Attested registry response (ETag = attestation.payloadHash — R4-20)
   *
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.registry.getRegistry()
   */
  getRegistry(
    request: SkiaApi.GetRegistryRequest = {},
    requestOptions?: RegistryClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.RegistryResponse> {
    return HttpResponsePromise.fromPromise(this.__getRegistry(request, requestOptions));
  }
  private async __getRegistry(
    request: SkiaApi.GetRegistryRequest = {},
    requestOptions?: RegistryClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.RegistryResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.getRegistryConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/registry')
      .setRequestSchema(core.cast.identity<unknown>())
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: registryResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([])
      .addQueryParam({
        key: 'chainId',
        value: request.chainId,
      })
      .addQueryParam({
        key: 'symbol',
        value: request.symbol,
      })
      .addQueryParam({
        key: 'exposure',
        value: request.exposure,
      })
      .addQueryParam({
        key: 'capitalState',
        value: request.capitalState,
      })
      .addQueryParam({
        key: 'includeGated',
        value: request.includeGated,
      })
      .addQueryParam({
        key: 'includeDeprecated',
        value: request.includeDeprecated,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.RegistryResponse>(_request);
  }
}
