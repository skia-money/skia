import * as core from '../../core';
import {
  SkiaPaymentRequestX402Version,
  skiaPaymentRequestX402Version,
} from './SkiaPaymentRequestX402Version';
import { SkiaPaymentRequestScheme, skiaPaymentRequestScheme } from './SkiaPaymentRequestScheme';
import {
  SkiaPaymentRequestAsset,
  skiaPaymentRequestAsset,
  skiaPaymentRequestAssetRequest,
  skiaPaymentRequestAssetResponse,
} from './SkiaPaymentRequestAsset';
import { SkiaPaymentRequestPurpose, skiaPaymentRequestPurpose } from './SkiaPaymentRequestPurpose';
import {
  SkiaPaymentRequestRequestBinding,
  skiaPaymentRequestRequestBinding,
  skiaPaymentRequestRequestBindingRequest,
  skiaPaymentRequestRequestBindingResponse,
} from './SkiaPaymentRequestRequestBinding';

/**
 * NAMING HONESTY: the field `x402Version` is the server's legacy wire name — this is NOT the x402 standard; it is a custom pay-and-resubmit flow (402 + X-Payment-Request header, settlement out of band). C3 DELIBERATE-NO for Phase 1; the "skia-swap scheme inside the standard envelope" path is the mainnet-gate option.
 */
export interface SkiaPaymentRequest {
  /** Legacy wire field; NOT the x402 protocol version. */
  x402Version: SkiaPaymentRequestX402Version;
  scheme: SkiaPaymentRequestScheme;
  /** e.g. 'base'. */
  network: string;
  /** Server revenue wallet. */
  payTo: string;
  asset: SkiaPaymentRequestAsset;
  /** Base units (uint256 string). */
  amount: string;
  paymentId: string;
  purpose: SkiaPaymentRequestPurpose;
  memo: string;
  /** C3a (ADDITIVE): unix seconds. A payment request without an expiry is replayable forever; the PaymentGuard refuses expired requests whenever the field is present (fail-closed the day the server sends it). */
  expiresAt?: number;
  /** C3b (ADDITIVE): binds the payment to the exact HTTP request it pays for — closes the cross-request replay gap. Validated when present. */
  requestBinding?: SkiaPaymentRequestRequestBinding;
}

export namespace SkiaPaymentRequest {
  export type X402Version = SkiaPaymentRequestX402Version;
  export type Scheme = SkiaPaymentRequestScheme;
  export const Scheme = SkiaPaymentRequestScheme;
  export interface Asset {
    tokenAddress: SkiaPaymentRequestAsset['tokenAddress'];
    symbol: SkiaPaymentRequestAsset['symbol'];
    decimals: SkiaPaymentRequestAsset['decimals'];
  }
  export type Purpose = SkiaPaymentRequestPurpose;
  export const Purpose = SkiaPaymentRequestPurpose;
  export interface RequestBinding {
    method: SkiaPaymentRequestRequestBinding['method'];
    path: SkiaPaymentRequestRequestBinding['path'];
    bodyHash: SkiaPaymentRequestRequestBinding['bodyHash'];
  }
}

/**
 * Cast schema for the SkiaPaymentRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const skiaPaymentRequest = core.cast.identity<SkiaPaymentRequest>();

/**
 * Cast schema for mapping API responses to the SkiaPaymentRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const skiaPaymentRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'x402Version',
      'scheme',
      'network',
      'payTo',
      'asset',
      'amount',
      'paymentId',
      'purpose',
      'memo',
      'expiresAt',
      'requestBinding',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      x402Version: raw['x402Version'],
      scheme: raw['scheme'],
      network: raw['network'],
      payTo: raw['payTo'],
      asset:
        raw['asset'] == null ? raw['asset'] : skiaPaymentRequestAssetResponse.parse(raw['asset']),
      amount: raw['amount'],
      paymentId: raw['paymentId'],
      purpose: raw['purpose'],
      memo: raw['memo'],
      expiresAt: raw['expiresAt'],
      requestBinding:
        raw['requestBinding'] == null
          ? raw['requestBinding']
          : skiaPaymentRequestRequestBindingResponse.parse(raw['requestBinding']),
    };
  },
  ['x402Version', 'scheme', 'network', 'payTo', 'asset', 'amount', 'paymentId', 'purpose', 'memo'],
);

/**
 * Cast schema for mapping the SkiaPaymentRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const skiaPaymentRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      x402Version: raw['x402Version'],
      scheme: raw['scheme'],
      network: raw['network'],
      payTo: raw['payTo'],
      asset:
        raw['asset'] == null ? raw['asset'] : skiaPaymentRequestAssetRequest.parse(raw['asset']),
      amount: raw['amount'],
      paymentId: raw['paymentId'],
      purpose: raw['purpose'],
      memo: raw['memo'],
      expiresAt: raw['expiresAt'],
      requestBinding:
        raw['requestBinding'] == null
          ? raw['requestBinding']
          : skiaPaymentRequestRequestBindingRequest.parse(raw['requestBinding']),
    };
  },
  ['x402Version', 'scheme', 'network', 'payTo', 'asset', 'amount', 'paymentId', 'purpose', 'memo'],
);
