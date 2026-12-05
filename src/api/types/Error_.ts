import * as core from '../../core';

export const error_ = core.cast.identity<Error_>();

export interface Error_ {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export const errorResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['code', 'message', 'retryable', 'details']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      code: raw['code'],
      message: raw['message'],
      retryable: raw['retryable'],
      details: raw['details'],
    };
  },
  ['code', 'message', 'retryable'],
);

export const errorRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      code: raw['code'],
      message: raw['message'],
      retryable: raw['retryable'],
      details: raw['details'],
    };
  },
  ['code', 'message', 'retryable'],
);
