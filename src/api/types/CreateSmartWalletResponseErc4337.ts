import * as core from '../../core';

export interface CreateSmartWalletResponseErc4337 {
  entryPoint?: string;
  entryPointKind?: string;
  accountFactory?: string;
  paymaster?: string;
  /** CREATE2(SkiaAccountFactory, bytes32(salt), keccak(creationCode ++ abi.encode(entryPoint, owner))). */
  addressFormula?: string;
}

/**
 * Cast schema for the CreateSmartWalletResponseErc4337 model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const createSmartWalletResponseErc4337 =
  core.cast.identity<CreateSmartWalletResponseErc4337>();

/**
 * Cast schema for mapping API responses to the CreateSmartWalletResponseErc4337 application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const createSmartWalletResponseErc4337Response = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>([
    'entryPoint',
    'entryPointKind',
    'accountFactory',
    'paymaster',
    'addressFormula',
  ]);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return {
    ...__extras,
    entryPoint: raw['entryPoint'],
    entryPointKind: raw['entryPointKind'],
    accountFactory: raw['accountFactory'],
    paymaster: raw['paymaster'],
    addressFormula: raw['addressFormula'],
  };
}, []);

/**
 * Cast schema for mapping the CreateSmartWalletResponseErc4337 application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const createSmartWalletResponseErc4337Request = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return {
    entryPoint: raw['entryPoint'],
    entryPointKind: raw['entryPointKind'],
    accountFactory: raw['accountFactory'],
    paymaster: raw['paymaster'],
    addressFormula: raw['addressFormula'],
  };
}, []);
