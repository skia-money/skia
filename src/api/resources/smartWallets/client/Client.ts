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
  CreateSmartWalletRequest,
  createSmartWalletRequestRequest,
} from '../types/CreateSmartWalletRequest';
import {
  CreateSmartWalletResponse,
  createSmartWalletResponseResponse,
} from '../../../types/CreateSmartWalletResponse';
import { Error_ } from '../../../types/Error_';
import { WalletSummary, walletSummaryResponse } from '../../../types/WalletSummary';
import {
  DeploySmartWalletRequest,
  GetSmartWalletRequest,
  IssueSessionKeyRequest,
  ListSessionKeysRequest,
  RevokeSessionKeyRequest,
  UserOpRequest,
} from './requests';
import {
  DeploySmartWalletResponse,
  deploySmartWalletResponseResponse,
} from '../types/DeploySmartWalletResponse';
import {
  ListSessionKeysResponse,
  listSessionKeysResponseResponse,
} from '../types/ListSessionKeysResponse';
import { issueSessionKeyRequestRequest } from '../types/IssueSessionKeyRequest';
import { SessionKeyIssued, sessionKeyIssuedResponse } from '../../../types/SessionKeyIssued';
import {
  RevokeSessionKeyResponse,
  revokeSessionKeyResponseResponse,
} from '../types/RevokeSessionKeyResponse';
import { userOpRequestRequest } from '../types/UserOpRequest';
import { UserOpResult, userOpResultResponse } from '../../../types/UserOpResult';

export declare namespace SmartWalletsClient {
  export type Options = Partial<BaseClientOptions>;
  export interface RequestOptions extends BaseRequestOptions {}
}

/**
 * Client for SmartWallets operations.
 * Provides methods to interact with SmartWallets-related API endpoints.
 * All methods return promises and handle request/response serialization automatically.
 */
export class SmartWalletsClient extends BaseService {
  protected createSmartWalletConfig?: Partial<BaseClientOptions>;

  protected getSmartWalletConfig?: Partial<BaseClientOptions>;

  protected deploySmartWalletConfig?: Partial<BaseClientOptions>;

  protected listSessionKeysConfig?: Partial<BaseClientOptions>;

  protected issueSessionKeyConfig?: Partial<BaseClientOptions>;

  protected revokeSessionKeyConfig?: Partial<BaseClientOptions>;

  protected submitUserOpConfig?: Partial<BaseClientOptions>;

  /**
   * Sets method-level configuration for createSmartWallet.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setCreateSmartWalletConfig(config: Partial<BaseClientOptions>): this {
    this.createSmartWalletConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for getSmartWallet.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setGetSmartWalletConfig(config: Partial<BaseClientOptions>): this {
    this.getSmartWalletConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for deploySmartWallet.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setDeploySmartWalletConfig(config: Partial<BaseClientOptions>): this {
    this.deploySmartWalletConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for listSessionKeys.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setListSessionKeysConfig(config: Partial<BaseClientOptions>): this {
    this.listSessionKeysConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for issueSessionKey.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setIssueSessionKeyConfig(config: Partial<BaseClientOptions>): this {
    this.issueSessionKeyConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for revokeSessionKey.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setRevokeSessionKeyConfig(config: Partial<BaseClientOptions>): this {
    this.revokeSessionKeyConfig = config;
    return this;
  }

  /**
   * Sets method-level configuration for submitUserOp.
   * @param config - Partial configuration to override service-level defaults
   * @returns This service instance for method chaining
   */
  protected setSubmitUserOpConfig(config: Partial<BaseClientOptions>): this {
    this.submitUserOpConfig = config;
    return this;
  }

  /**
   * Address = CREATE2(SkiaAccountFactory, salt, owner, canonical EntryPoint v0.7) — chainId-free, identical on every chain. Deployment is lazy (with the first sponsored op) unless /deploy is called.
   * @param {SkiaApi.CreateSmartWalletRequest} request
   * @param {SmartWalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.CreateSmartWalletResponse>} - Smart wallet created (counterfactual)
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.smartWallets.createSmartWallet({})
   */
  createSmartWallet(
    request: SkiaApi.CreateSmartWalletRequest = {},
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.CreateSmartWalletResponse> {
    return HttpResponsePromise.fromPromise(this.__createSmartWallet(request, requestOptions));
  }
  private async __createSmartWallet(
    request: SkiaApi.CreateSmartWalletRequest = {},
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.CreateSmartWalletResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.createSmartWalletConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = await (async () => {
      let _requestBuilder = new RequestBuilder()
        .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
        .setBaseUrl(resolvedBaseUrl)
        .setMethod('POST')
        .setPath('/api/wallets/smart')
        .setRequestSchema(createSmartWalletRequestRequest)
        .setRequestContentType(ContentType.Json)
        .addResponse({
          schema: createSmartWalletResponseResponse,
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
    return this.client.callWithRawResponse<SkiaApi.CreateSmartWalletResponse>(_request);
  }

  /**
   *
   * @param {SkiaApi.GetSmartWalletRequest} request
   * @param {SmartWalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.WalletSummary>} - Wallet summary (walletType "smart", smartAccount populated)
   *
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.smartWallets.getSmartWallet({
   *         address: "address"
   *     })
   */
  getSmartWallet(
    request: SkiaApi.GetSmartWalletRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.WalletSummary> {
    return HttpResponsePromise.fromPromise(this.__getSmartWallet(request, requestOptions));
  }
  private async __getSmartWallet(
    request: SkiaApi.GetSmartWalletRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.WalletSummary>> {
    const resolvedConfig = this.getResolvedConfig(this.getSmartWalletConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/wallets/smart/{address}')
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
   * Bearer-enforced server-side (requireSmartWallet: 401 without bearer, 403 unless bearer == path address — src/lib/server/smart-wallets.ts:24-31). The spec's v0.3.0 `security: []` underclaimed enforcement (R4-2). The residual risk (bearer forgery — the token IS the address string) is disclosed once in x-auth-posture, not per-path. Deployment is a REAL EntryPoint op (always on-chain — labeled anyway, R4-23).
   * @param {SkiaApi.DeploySmartWalletRequest} request
   * @param {SmartWalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.DeploySmartWalletResponse>} - Deployment submitted (deploy-only ops are sponsorable per SkiaDefaultPolicy)
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.UnauthorizedError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link SkiaApi.BadGatewayError}
   * @throws {@link SkiaApi.ServiceUnavailableError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.smartWallets.deploySmartWallet({
   *         address: "address"
   *     })
   */
  deploySmartWallet(
    request: SkiaApi.DeploySmartWalletRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.DeploySmartWalletResponse> {
    return HttpResponsePromise.fromPromise(this.__deploySmartWallet(request, requestOptions));
  }
  private async __deploySmartWallet(
    request: SkiaApi.DeploySmartWalletRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.DeploySmartWalletResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.deploySmartWalletConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/wallets/smart/{address}/deploy')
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
        schema: deploySmartWalletResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 401, 403, 404, 502, 503])
      .addPathParam({
        key: 'address',
        value: request.address,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.DeploySmartWalletResponse>(_request);
  }

  /**
   *
   * @param {SkiaApi.ListSessionKeysRequest} request
   * @param {SmartWalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.ListSessionKeysResponse>} - Active session keys
   *
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.smartWallets.listSessionKeys({
   *         address: "address"
   *     })
   */
  listSessionKeys(
    request: SkiaApi.ListSessionKeysRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.ListSessionKeysResponse> {
    return HttpResponsePromise.fromPromise(this.__listSessionKeys(request, requestOptions));
  }
  private async __listSessionKeys(
    request: SkiaApi.ListSessionKeysRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.ListSessionKeysResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.listSessionKeysConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('GET')
      .setPath('/api/wallets/smart/{address}/session-keys')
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
        schema: listSessionKeysResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([])
      .addPathParam({
        key: 'address',
        value: request.address,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.ListSessionKeysResponse>(_request);
  }

  /**
   * Delegated key with expiry + a daily NATIVE cap + per-token 24h outflow caps + a maker allowlist — ALL enforced on-chain in SkiaAccount.validateUserOp on the v4 canonical pin (BUILT 2026-11-15: setSessionMakers binds [canonical relayer]; setSessionTokenCaps binds a cap for EVERY settlement token; _enforceOrderConstraints parses the AirSwap head inside validateUserOp, so the bounds hold even if a client filter broke — session-key-architecture.md §2.1). GENERATION CAVEAT (honest, v0.4.5): deployed fleet factories are v3-generation — v3 accounts enforce SHAPE-ONLY (target + selector + approve-spender guard, SkiaAccount.sol:401-434): no maker allowlist, no token caps on-chain. On v3, "via Skia's relayer only" holds via OPS COMPOSITION (ops built from server-obtained quotes), not on-chain — a raw-userops session key can fill ANY maker-signed order, including one the key holder made themselves. The v4 repin wave is REQUIRED (fleet blocker, receipted 2026-11-22) and flips this per chain: on v4 the relayer-only property IS contract-expressible via setSessionMakers([relayer]). CORRECTED (R4-3): the server issues swap + swapAnySender selectors ONLY — approve is deliberately excluded (the owner op grants the settlement allowance once), and v4-generation accounts fail closed on session approvals. KNOWN v1.5 LIMITATIONS (documented, not regressed): setSessionPolicy only ever sets rows true — revoke instead of re-granting tighter (a tighter re-grant silently retains the old scope); budget is charged at VALIDATION with no postOp refund (failed swaps burn cap); native dailyLimitEth is NOT an ERC-20 trade-volume cap — the per-token dailyTokenLimit is the token-notional bound. ERC-7562 NOTE: the smoked sponsored userOp went through direct-RPC handleOps — session-budget storage writes during VALIDATION under a real PUBLIC bundler's rules are still UNTESTED (queued; the one lane that could invalidate the sponsored session path). The privateKey is returned ONCE (TESTNET CUSTODIAL: key material is stored server-side in dev storage too).
   * @param {SkiaApi.IssueSessionKeyRequest} request
   * @param {SmartWalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.SessionKeyIssued>} - Session key issued
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.UnauthorizedError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.smartWallets.issueSessionKey({
   *         address: "address"
   *     })
   */
  issueSessionKey(
    request: SkiaApi.IssueSessionKeyRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.SessionKeyIssued> {
    return HttpResponsePromise.fromPromise(this.__issueSessionKey(request, requestOptions));
  }
  private async __issueSessionKey(
    request: SkiaApi.IssueSessionKeyRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.SessionKeyIssued>> {
    const resolvedConfig = this.getResolvedConfig(this.issueSessionKeyConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/wallets/smart/{address}/session-keys')
      .setRequestSchema(issueSessionKeyRequestRequest)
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
        schema: sessionKeyIssuedResponse,
        contentType: ContentType.Json,
        status: 201,
      })
      .setDeclaredErrorStatuses([400, 401, 403, 404])
      .addPathParam({
        key: 'address',
        value: request.address,
      })
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody({
        label: request.label,
        expiryHours: request.expiryHours,
        dailyLimitEth: request.dailyLimitEth,
        dailyTokenLimit: request.dailyTokenLimit,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.SessionKeyIssued>(_request);
  }

  /**
   *
   * @param {SkiaApi.RevokeSessionKeyRequest} request
   * @param {SmartWalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.RevokeSessionKeyResponse>} - Revocation submitted
   *
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.smartWallets.revokeSessionKey({
   *         address: "address",
   *         id: "id"
   *     })
   */
  revokeSessionKey(
    request: SkiaApi.RevokeSessionKeyRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.RevokeSessionKeyResponse> {
    return HttpResponsePromise.fromPromise(this.__revokeSessionKey(request, requestOptions));
  }
  private async __revokeSessionKey(
    request: SkiaApi.RevokeSessionKeyRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.RevokeSessionKeyResponse>> {
    const resolvedConfig = this.getResolvedConfig(this.revokeSessionKeyConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('DELETE')
      .setPath('/api/wallets/smart/{address}/session-keys/{id}')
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
        schema: revokeSessionKeyResponseResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([404])
      .addPathParam({
        key: 'address',
        value: request.address,
      })
      .addPathParam({
        key: 'id',
        value: request.id,
      })
      .build();
    return this.client.callWithRawResponse<SkiaApi.RevokeSessionKeyResponse>(_request);
  }

  /**
   * The generic agentic primitive: 1..8 calls execute INSIDE the SkiaAccount through the canonical EntryPoint v0.7, sponsored by SkiaPaymaster — the taker holds zero gas. SkiaDefaultPolicy only sponsors settlement-shaped ops (target == SwapERC20, approvals TO SwapERC20, 0-value self-management, deploy-only); everything else is rejected on-chain (EP AA34). Bearer-enforced server-side (requireSmartWallet — the v0.3.0 `security: []` underclaimed enforcement, R4-2; the residual bearer-forgery risk is disclosed in x-auth-posture, not here). CAUTION (R4-3): with a session key holding the pen, the shape-only allowlist means a raw userops batch can fill ANY maker-signed SwapERC20 order — compose ops from server-obtained quotes. The EOA path remains the escape hatch. gasSponsoredEth reports the actual sponsored cost. Every op here is ALWAYS on-chain (R4-23).
   * @param {SkiaApi.UserOpRequest} request
   * @param {SmartWalletsClient.RequestOptions} [requestOptions] - Request-specific configuration.
   * @returns {HttpResponsePromise<SkiaApi.UserOpResult>} - UserOperation executed
   *
   * @throws {@link SkiaApi.BadRequestError}
   * @throws {@link SkiaApi.UnauthorizedError}
   * @throws {@link SkiaApi.ForbiddenError}
   * @throws {@link SkiaApi.NotFoundError}
   * @throws {@link SkiaApi.TooManyRequestsError}
   * @throws {@link SkiaApi.BadGatewayError}
   * @throws {@link SkiaApi.ServiceUnavailableError}
   * @throws {@link errors.SkiaApiError}
   * @throws {@link errors.SkiaApiTimeoutError}
   *
   * @example
   *     await client.smartWallets.submitUserOp({
   *         address: "address",
   *         calls: [{
   *             to: "to"
   *         }]
   *     })
   */
  submitUserOp(
    request: SkiaApi.UserOpRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): HttpResponsePromise<SkiaApi.UserOpResult> {
    return HttpResponsePromise.fromPromise(this.__submitUserOp(request, requestOptions));
  }
  private async __submitUserOp(
    request: SkiaApi.UserOpRequest,
    requestOptions?: SmartWalletsClient.RequestOptions,
  ): Promise<WithRawResponse<SkiaApi.UserOpResult>> {
    const resolvedConfig = this.getResolvedConfig(this.submitUserOpConfig, requestOptions);
    const resolvedBaseUrl = await Supplier.get(
      resolvedConfig.baseUrl ?? resolvedConfig.environment,
    );
    const resolvedHeaders = await resolveHeaders(resolvedConfig.headers);
    const _request = new RequestBuilder()
      .setConfig({ ...resolvedConfig, headers: resolvedHeaders })
      .setBaseUrl(resolvedBaseUrl)
      .setMethod('POST')
      .setPath('/api/wallets/smart/{address}/userops')
      .setRequestSchema(userOpRequestRequest)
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
        schema: userOpResultResponse,
        contentType: ContentType.Json,
        status: 200,
      })
      .setDeclaredErrorStatuses([400, 401, 403, 404, 429, 502, 503])
      .addPathParam({
        key: 'address',
        value: request.address,
      })
      .addHeaderParam({ key: 'Content-Type', value: 'application/json' })
      .addBody({ calls: request.calls, purpose: request.purpose })
      .build();
    return this.client.callWithRawResponse<SkiaApi.UserOpResult>(_request);
  }
}
