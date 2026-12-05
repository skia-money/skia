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
import { QuoteResponse, quoteResponseResponse } from '../../../types/QuoteResponse';
import { Error_ } from '../../../types/Error_';
import { CommitRequest, GetQuoteRequest, RevealRequest } from './requests';
import { commitRequestRequest } from '../types/CommitRequest';
import { CommitResponse, commitResponseResponse } from '../../../types/CommitResponse';
import { revealRequestRequest } from '../types/RevealRequest';
import { RevealResponse, revealResponseResponse } from '../../../types/RevealResponse';
import { CommitmentParts, commitmentPartsRequest } from '../types/CommitmentParts';
import {
  CommitmentHashResult,
  commitmentHashResultResponse,
} from '../../../types/CommitmentHashResult';

export declare namespace CoreSettlementClient {
  export type Options = Partial<BaseClientOptions>;
  export interface RequestOptions extends BaseRequestOptions {}
}

/**
 * Client for CoreSettlement operations.
 * Provides methods to interact with CoreSettlement-related API endpoints.
 * All methods return promises and handle request/response serialization automatically.
 */
export class CoreSettlementClient extends BaseService {
  protected getQuoteConfig?: Partial<BaseClientOptions>;

  protected commitOrderConfig?: Partial<BaseClientOptions>;

  protected revealOrderConfig?: Partial<BaseClientOptions>;

  protected computeCommitmentHashConfig?: Partial<BaseClientOptions>;

  /**
   * Sets method-level configuration for getQuote.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setGetQuoteConfig(config: Partial<BaseClientOptions>): this {
    this.getQuoteConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for commitOrder.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setCommitOrderConfig(config: Partial<BaseClientOptions>): this {
    this.commitOrderConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for revealOrder.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setRevealOrderConfig(config: Partial<BaseClientOptions>): this {
    this.revealOrderConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for computeCommitmentHash.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setComputeCommitmentHashConfig(config: Partial<BaseClientOptions>): this {
    this.computeCommitmentHashConfig = config;
    return this;
  }

  /**
   * No auth, no payment. Monetized only at settlement spread. Response echoes the request and includes the exact uint256 signer/sender settlement fields so the caller can construct /api/commit without holding request state. Phase-1 trigger set for PHASE_GATED is empty here (all Phase-1 quotes are SWAP-class between accepted symbols); the error contract ships now so agents code against it once (CR-10). PILOT NOTE (R4-13): the ACTIVE settlement network is arbitrum-sepolia; base-sepolia is the Phase-2 PRIMARY pilot but is SIMULATED until the operator flips SKIA_EVM_NETWORK=base-sepolia (one env line + one sync re-run) or per-chain reveal ships (SV-7). QuoteResponse.settlementMode tells the agent which at QUOTE time (R4-17; SHIPPED v0.4.5 — schema field + server emission).
   * @param {SkiaApi.GetQuoteRequest} request
   * @param {CoreSettlementClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.QuoteResponse>} - Quote returned — embeds a live signed bearer instrument; NEVER cached (R4-8)
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.TooManyRequestsError}
   * @throws {@link SkiaApi.NotImplementedError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.coreSettlement.getQuote({
   *         chainId: "ethereum",
   *         tokenIn: "tokenIn",
   *         tokenOut: "tokenOut",
   *         amountIn: "amountIn"
   *     })
   */
  getQuote(
    request: SkiaApi.GetQuoteRequest,
    requestOptions?: CoreSettlementClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.QuoteResponse> {
    return HttpResponsePromise.fromPromise(this.__getQuote(request, requestOptions));
  }
  private async __getQuote(
    request: SkiaApi.GetQuoteRequest,
    requestOptions?: CoreSettlementClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.QuoteResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.getQuoteConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/quote')
      .setRequestSchema(core.cast.identity<unknown>())
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: quoteResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 429, 501])
      .addQueryParam({
        key: 'chainId',
        value: request.chainId,
      })
      .addQueryParam({
        key: 'tokenIn',
        value: request.tokenIn,
      })
      .addQueryParam({
        key: 'tokenOut',
        value: request.tokenOut,
      })
      .addQueryParam({
        key: 'amountIn',
        value: request.amountIn,
      })
      .addQueryParam({
        key: 'expiry',
        value: request.expiry,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.QuoteResponse>(_request);
  }

  /**
   * NO CONFIDENTIALITY (R4-10): the commit body carries all nine preimage fields in plaintext — the withheld pieces are the makerSignature, the AirSwap order nonce, and protocolFee. What the commit buys is equivocation-binding: the intent is bound to the taker under an expiry window, and the SERVER's stored commitNonce + commitmentExpiry are authoritative at reveal. The commitmentHash preimage is FULLY determined by this body (one description, one rule — do-not-regress). PHASE-GATING INFERENCE RULE (R4-16): the Phase-1 trigger set is EMPTY — every /api/commit body is SWAP-class until registry routes activate; when they do, class inference comes from the route table (asset pair + capitalState), and an optional additive `routeClass` field may be declared then (no required-field change).
   * @param {SkiaApi.CommitRequest} request
   * @param {CoreSettlementClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.CommitResponse>} - Commitment accepted
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.UnauthorizedError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.TooManyRequestsError}
   * @throws {@link SkiaApi.NotImplementedError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.coreSettlement.commitOrder({
   *         commitmentHash: "commitmentHash",
   *         commitNonce: "commitNonce",
   *         signerWallet: "signerWallet",
   *         signerToken: "signerToken",
   *         signerAmount: "signerAmount",
   *         senderWallet: "senderWallet",
   *         senderToken: "senderToken",
   *         senderAmount: "senderAmount",
   *         commitmentExpiry: "commitmentExpiry"
   *     })
   */
  commitOrder(
    request: SkiaApi.CommitRequest,
    requestOptions?: CoreSettlementClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.CommitResponse> {
    return HttpResponsePromise.fromPromise(this.__commitOrder(request, requestOptions));
  }
  private async __commitOrder(
    request: SkiaApi.CommitRequest,
    requestOptions?: CoreSettlementClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.CommitResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.commitOrderConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/commit')
      .setRequestSchema(commitRequestRequest)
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
        schema: commitResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 401, 403, 429, 501])
      .addHeaderParam({
        key: 'Idempotency-Key',
        value: request['Idempotency-Key'],
      })
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody({
        commitmentHash: request.commitmentHash,
        commitNonce: request.commitNonce,
        signerWallet: request.signerWallet,
        signerToken: request.signerToken,
        signerAmount: request.signerAmount,
        senderWallet: request.senderWallet,
        senderToken: request.senderToken,
        senderAmount: request.senderAmount,
        commitmentExpiry: request.commitmentExpiry,
        chainId: request.chainId,
        quoteId: request.quoteId,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.CommitResponse>(_request);
  }

  /**
   * THE state-creating step. Once-only is a SERVER invariant — transactional claim-before-execute (SV-2, LANDED 2026-11-18: a guarded updateMany claims committed→settling before ANY settlement executes; losers get ALREADY_REVEALED, failed settlements release the claim, crashed claims are reclaimable after a TTL). Idempotency-Key is a response-REPLAY aid, not the correctness mechanism; still send it on every attempt (same key for retries of the same logical reveal). Server recomputes commitmentHash from the order fields + the STORED commitNonce + stored commitmentExpiry — the stored values are authoritative, and the revealed order fields must reproduce the stored hash. Recovery path for ALREADY_REVEALED: re-read order history; the SDK reconstructs the response client-side. NEVER re-reveal after a lost response. NONCE_ALREADY_USED (409) is the advertised exit: if the taker self-settled the signed order first, the commitId is burned and the agent re-quotes.
   * @param {SkiaApi.RevealRequest} request
   * @param {CoreSettlementClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.RevealResponse>} - Order verified and settled (check onChain/settlementMode before any explorer link)
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.UnauthorizedError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link SkiaApi.ConflictError}
   * @throws {@link SkiaApi.GoneError}
   * @throws {@link SkiaApi.TooManyRequestsError}
   * @throws {@link SkiaApi.BadGatewayError}
   * @throws {@link SkiaApi.ServiceUnavailableError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.coreSettlement.revealOrder({
   *         commitId: "commitId",
   *         order: {
   *             nonce: "nonce",
   *             expiry: "expiry",
   *             signerWallet: "signerWallet",
   *             signerToken: "signerToken",
   *             signerAmount: "signerAmount",
   *             protocolFee: "protocolFee",
   *             senderWallet: "senderWallet",
   *             senderToken: "senderToken",
   *             senderAmount: "senderAmount",
   *             signature: "signature",
   *             signatureType: 1
   *         }
   *     })
   */
  revealOrder(
    request: SkiaApi.RevealRequest,
    requestOptions?: CoreSettlementClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.RevealResponse> {
    return HttpResponsePromise.fromPromise(this.__revealOrder(request, requestOptions));
  }
  private async __revealOrder(
    request: SkiaApi.RevealRequest,
    requestOptions?: CoreSettlementClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.RevealResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.revealOrderConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/reveal')
      .setRequestSchema(revealRequestRequest)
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
        schema: revealResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 401, 404, 409, 410, 429, 502, 503])
      .addHeaderParam({
        key: 'Idempotency-Key',
        value: request['Idempotency-Key'],
      })
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody({ commitId: request.commitId, order: request.order })
      .build();
    return this.client.callWithRawResponse<SkiaApi.RevealResponse>(_request);
  }

  /**
   * Computes the commitmentHash exactly as /api/commit will verify it. Both expiry formats (ISO date-time and unix-seconds string) canonicalize to uint256 seconds — parity proven live 32/32 (C9); the SDK sends exactly one format (unix-seconds string, canonical).
   * @param {SkiaApi.CommitmentParts} request
   * @param {CoreSettlementClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.CommitmentHashResult>} - Hash computed
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.coreSettlement.computeCommitmentHash({
   *         signerWallet: "signerWallet",
   *         signerToken: "signerToken",
   *         signerAmount: "signerAmount",
   *         senderWallet: "senderWallet",
   *         senderToken: "senderToken",
   *         senderAmount: "senderAmount",
   *         commitNonce: "commitNonce",
   *         commitmentExpiry: "commitmentExpiry"
   *     })
   */
  computeCommitmentHash(
    request: SkiaApi.CommitmentParts,
    requestOptions?: CoreSettlementClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.CommitmentHashResult> {
    return HttpResponsePromise.fromPromise(this.__computeCommitmentHash(request, requestOptions));
  }
  private async __computeCommitmentHash(
    request: SkiaApi.CommitmentParts,
    requestOptions?: CoreSettlementClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.CommitmentHashResult>> {
    const resolvedConfig = this.getResolvedConfig(this.computeCommitmentHashConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/commitment-hash')
      .setRequestSchema(commitmentPartsRequest)
      .setRequestContentType(ContentType.Json)
      .addResponse({
        schema: commitmentHashResultResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400])
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody(request)
      .build();
    return this.client.callWithRawResponse<SkiaApi.CommitmentHashResult>(_request);
  }
}
