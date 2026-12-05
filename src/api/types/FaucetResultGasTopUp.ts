import * as core from '../../core';

export interface FaucetResultGasTopUp {
  toppedUp?: boolean;
  txHash?: string | null;
  grantWei?: string;
}

/**
 * Cast schema for the FaucetResultGasTopUp model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const faucetResultGasTopUp = core.cast.identity<FaucetResultGasTopUp>();

/**
 * Cast schema for mapping API responses to the FaucetResultGasTopUp application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const faucetResultGasTopUpResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['toppedUp', 'txHash', 'grantWei']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return {
    ...__extras,
    toppedUp: raw['toppedUp'],
    txHash: raw['txHash'],
    grantWei: raw['grantWei'],
  };
}, []);

/**
 * Cast schema for mapping the FaucetResultGasTopUp application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const faucetResultGasTopUpRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return { toppedUp: raw['toppedUp'], txHash: raw['txHash'], grantWei: raw['grantWei'] };
}, []);
