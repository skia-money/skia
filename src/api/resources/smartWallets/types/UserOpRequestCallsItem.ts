import * as core from '../../../../core';

export interface UserOpRequestCallsItem {
  to: string;
  /** Wei string. */
  value?: string;
  data?: string;
}

/**
 * Cast schema for the UserOpRequestCallsItem model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const userOpRequestCallsItem = core.cast.identity<UserOpRequestCallsItem>();

/**
 * Cast schema for mapping API responses to the UserOpRequestCallsItem application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const userOpRequestCallsItemResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['to', 'value', 'data']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return { ...__extras, to: raw['to'], value: raw['value'], data: raw['data'] };
  },
  ['to'],
);

/**
 * Cast schema for mapping the UserOpRequestCallsItem application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const userOpRequestCallsItemRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return { to: raw['to'], value: raw['value'], data: raw['data'] };
  },
  ['to'],
);
