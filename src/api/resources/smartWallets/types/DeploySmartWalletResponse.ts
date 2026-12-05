import * as core from '../../../../core';
import {
  DeploySmartWalletResponseOnChain,
  deploySmartWalletResponseOnChain,
} from './DeploySmartWalletResponseOnChain';

export interface DeploySmartWalletResponse {
  txHash?: string | null;
  deployed?: boolean;
  /** Constant (R4-23): this lane is ALWAYS a real EntryPoint op — labeled for pattern consistency, not duality. SV-10 wires the echo. */
  onChain?: DeploySmartWalletResponseOnChain;
}

export namespace DeploySmartWalletResponse {
  export type OnChain = DeploySmartWalletResponseOnChain;
}

/**
 * Cast schema for the DeploySmartWalletResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const deploySmartWalletResponse = core.cast.identity<DeploySmartWalletResponse>();

/**
 * Cast schema for mapping API responses to the DeploySmartWalletResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const deploySmartWalletResponseResponse = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  const __declaredKeys = new Set<string>(['txHash', 'deployed', 'onChain']);
  const __extras: { [key: string]: unknown } = {};
  for (const __key of globalThis.Object.keys(raw as object)) {
    if (!__declaredKeys.has(__key)) {
      __extras[__key] = (raw as { [key: string]: unknown })[__key];
    }
  }
  return { ...__extras, txHash: raw['txHash'], deployed: raw['deployed'], onChain: raw['onChain'] };
}, []);

/**
 * Cast schema for mapping the DeploySmartWalletResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const deploySmartWalletResponseRequest = core.cast.object((raw: any): any => {
  if (raw === null || raw === undefined) {
    return raw;
  }
  return { txHash: raw['txHash'], deployed: raw['deployed'], onChain: raw['onChain'] };
}, []);
