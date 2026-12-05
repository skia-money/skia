import * as core from '../../../../core';
import {
  AirSwapOrder,
  airSwapOrder,
  airSwapOrderRequest,
  airSwapOrderResponse,
} from '../../../types/AirSwapOrder';
import { RevealRequest } from '../client/requests/RevealRequest';

/**
 * The revealed order must reproduce the STORED commitment hash over the STORED commitNonce + commitmentExpiry (server values authoritative). ORDERING INVARIANT (R4-14): revealDeadline ≤ commitmentExpiry == order.expiry (pinned to SV-8 verification).
 */
export type { RevealRequest };

/**
 * Cast schema for the RevealRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const revealRequest = core.cast.identity<RevealRequest>();

/**
 * Cast schema for mapping API responses to the RevealRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const revealRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['commitId', 'order']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      commitId: raw['commitId'],
      order: raw['order'] == null ? raw['order'] : airSwapOrderResponse.parse(raw['order']),
    };
  },
  ['commitId', 'order'],
);

/**
 * Cast schema for mapping the RevealRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const revealRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      commitId: raw['commitId'],
      order: raw['order'] == null ? raw['order'] : airSwapOrderRequest.parse(raw['order']),
    };
  },
  ['commitId', 'order'],
);
