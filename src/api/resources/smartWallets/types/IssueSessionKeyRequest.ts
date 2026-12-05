import * as core from '../../../../core';
import { IssueSessionKeyRequest } from '../client/requests/IssueSessionKeyRequest';

export type { IssueSessionKeyRequest };

/**
 * Cast schema for the IssueSessionKeyRequest model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const issueSessionKeyRequest = core.cast.identity<IssueSessionKeyRequest>();

/**
 * Cast schema for mapping API responses to the IssueSessionKeyRequest application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const issueSessionKeyRequestResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>([
    'label',
    'expiryHours',
    'dailyLimitEth',
    'dailyTokenLimit',
  ]);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return {
    ...__extras,
    label: raw['label'],
    expiryHours: raw['expiryHours'],
    dailyLimitEth: raw['dailyLimitEth'],
    dailyTokenLimit: raw['dailyTokenLimit'],
  };
}, []);

/**
 * Cast schema for mapping the IssueSessionKeyRequest application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const issueSessionKeyRequestRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return {
    label: raw['label'],
    expiryHours: raw['expiryHours'],
    dailyLimitEth: raw['dailyLimitEth'],
    dailyTokenLimit: raw['dailyTokenLimit'],
  };
}, []);
