import * as core from '../../../../core';
import {
  UserOpRequestCallsItem,
  userOpRequestCallsItem,
  userOpRequestCallsItemRequest,
  userOpRequestCallsItemResponse,
} from './UserOpRequestCallsItem';
import { UserOpRequestPurpose, userOpRequestPurpose } from './UserOpRequestPurpose';
import { UserOpRequest } from '../client/requests/UserOpRequest';
import { UserOpRequestCalls } from '../../../types/UserOpRequestCalls';

export type { UserOpRequest };

/**
 * Cast schema for the UserOpRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const userOpRequest = core.cast.identity<UserOpRequest>();

/**
 * Cast schema for mapping API responses to the UserOpRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const userOpRequestResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['calls', 'purpose']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      calls: Array.isArray(raw['calls'])
        ? (raw['calls'] as any[]).map((v: any) =>
            v == null ? v : userOpRequestCallsItemResponse.parse(v),
          )
        : (raw['calls'] as any),
      purpose: raw['purpose'],
    };
  },
  ['calls'],
);

/**
 * Cast schema for mapping the UserOpRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const userOpRequestRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      calls: Array.isArray(raw['calls'])
        ? (raw['calls'] as any[]).map((v: any) =>
            v == null ? v : userOpRequestCallsItemRequest.parse(v),
          )
        : (raw['calls'] as any),
      purpose: raw['purpose'],
    };
  },
  ['calls'],
);
