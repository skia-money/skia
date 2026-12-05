import { SkiaApiEnvironment } from './http/environment';
import {
  BaseClientOptions,
  BaseRequestOptions,
  NormalizedClientOptions,
  core,
  normalizeClientOptions,
} from './http/types';
import { Supplier } from './http/utils/supplier';
import { makePassthroughRequest } from './http/utils/passthrough-request';
import { resolveAuthHeaders } from './http/auth';
import { RUNTIME } from './http/utils/runtime';
import { DiscoveryClient } from './api/resources/discovery';
import { CoreSettlementClient } from './api/resources/coreSettlement';
import { MonetizationClient } from './api/resources/monetization';
import { WalletsClient } from './api/resources/wallets';
import { SmartWalletsClient } from './api/resources/smartWallets';
import { WebhooksClient } from './api/resources/webhooks';
import { RegistryClient } from './api/resources/registry';
import { InvoiceClient } from './api/resources/invoice';

export declare namespace SkiaApiClient {
  export type Options = BaseClientOptions;
  export interface RequestOptions extends BaseRequestOptions {}
}

export class SkiaApiClient {
  protected readonly _options: NormalizedClientOptions<BaseClientOptions>;

  protected _discovery: DiscoveryClient | undefined;

  protected _coreSettlement: CoreSettlementClient | undefined;

  protected _monetization: MonetizationClient | undefined;

  protected _wallets: WalletsClient | undefined;

  protected _smartWallets: SmartWalletsClient | undefined;

  protected _webhooks: WebhooksClient | undefined;

  protected _registry: RegistryClient | undefined;

  protected _invoice: InvoiceClient | undefined;

  constructor(options: BaseClientOptions) {
    this._options = normalizeClientOptions(options);
  }

  public get discovery(): DiscoveryClient {
    return (this._discovery ??= new DiscoveryClient(this._options));
  }

  public get coreSettlement(): CoreSettlementClient {
    return (this._coreSettlement ??= new CoreSettlementClient(this._options));
  }

  public get monetization(): MonetizationClient {
    return (this._monetization ??= new MonetizationClient(this._options));
  }

  public get wallets(): WalletsClient {
    return (this._wallets ??= new WalletsClient(this._options));
  }

  public get smartWallets(): SmartWalletsClient {
    return (this._smartWallets ??= new SmartWalletsClient(this._options));
  }

  public get webhooks(): WebhooksClient {
    return (this._webhooks ??= new WebhooksClient(this._options));
  }

  public get registry(): RegistryClient {
    return (this._registry ??= new RegistryClient(this._options));
  }

  public get invoice(): InvoiceClient {
    return (this._invoice ??= new InvoiceClient(this._options));
  }

  /**
   * Escape hatch for calling an endpoint this SDK doesn't wrap: resolves `input` against the
   * configured baseUrl/environment, applies the SDK's default headers, auth, timeout, and retry
   * policy, and returns the raw `Response` — no request/response schema validation.
   */
  public async fetch(
    input: Request | string | URL,
    init?: RequestInit,
    requestOptions?: core.PassthroughRequest.RequestOptions,
  ): Promise<Response> {
    const resolvedAuthHeaders = await resolveAuthHeaders(
      this._options,
      async () => await Supplier.get(this._options.token),
      'Bearer',
    );
    const identityHeaders = {
      'X-Fern-Language': 'JavaScript',
      'X-Fern-SDK-Name': '@skia-money/sdk',
      'X-Fern-SDK-Version': '1.0.0',
      'User-Agent': '@skia-money/sdk/1.0.0',
      'X-Fern-Runtime': RUNTIME.type,
      ...(RUNTIME.version !== undefined ? { 'X-Fern-Runtime-Version': RUNTIME.version } : {}),
    };
    return makePassthroughRequest(
      input,
      init,
      {
        baseUrl: this._options.baseUrl ?? this._options.environment,
        headers: { ...identityHeaders, ...this._options.headers },
        authHeaders: {
          ...resolvedAuthHeaders,
        },
        timeoutInSeconds: this._options.timeoutInSeconds,
        maxRetries: this._options.maxRetries,
        fetch: this._options.fetch,
        logging: this._options.logging,
      },
      requestOptions,
    );
  }
}
