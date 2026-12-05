import * as core from '../../core';
import {
  BalanceEntry,
  balanceEntry,
  balanceEntryRequest,
  balanceEntryResponse,
} from './BalanceEntry';
import {
  CreateWalletResponseCustody,
  createWalletResponseCustody,
} from './CreateWalletResponseCustody';
import {
  CreateWalletResponseWalletType,
  createWalletResponseWalletType,
} from './CreateWalletResponseWalletType';
import {
  SmartAccountInfo,
  smartAccountInfo,
  smartAccountInfoRequest,
  smartAccountInfoResponse,
} from './SmartAccountInfo';
import {
  SettlementNetworkInfo,
  settlementNetworkInfo,
  settlementNetworkInfoRequest,
  settlementNetworkInfoResponse,
} from './SettlementNetworkInfo';
import {
  WalletSummary,
  walletSummary,
  walletSummaryRequest,
  walletSummaryResponse,
} from './WalletSummary';

export interface CreateWalletResponse extends WalletSummary {
  /** CUSTODY HONESTY (R2-13/CR-18): server-custodial is the ONLY Phase-1 production path; simulated is the simulation surface; external is TYPED for wire completeness but NOT verified E2E — self-custody claims wait for the external-path gate. */
  custody?: CreateWalletResponseCustody;
  walletType?: CreateWalletResponseWalletType;
  /** Observability: bootstrap failure is surfaced, the wallet stays usable via DB seeds + faucet. */
  chainBootstrapError?: string | null;
  settlementNetworkDescription?: string | null;
}

export namespace CreateWalletResponse {
  export type Custody = CreateWalletResponseCustody;
  export const Custody = CreateWalletResponseCustody;
  export type WalletType = CreateWalletResponseWalletType;
  export const WalletType = CreateWalletResponseWalletType;
}

/**
 * Cast schema for the CreateWalletResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const createWalletResponse = core.cast.identity<CreateWalletResponse>();

/**
 * Cast schema for mapping API responses to the CreateWalletResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const createWalletResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'address',
      'label',
      'createdAt',
      'balances',
      'totalUsd',
      'tier',
      'custody',
      'walletType',
      'smartAccount',
      'settlementNetwork',
      'chainBootstrapError',
      'settlementNetworkDescription',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      address: raw['address'],
      label: raw['label'],
      createdAt: raw['createdAt'],
      balances: Array.isArray(raw['balances'])
        ? (raw['balances'] as any[]).map((v: any) =>
            v == null ? v : balanceEntryResponse.parse(v),
          )
        : (raw['balances'] as any),
      totalUsd: raw['totalUsd'],
      tier: raw['tier'],
      custody: raw['custody'],
      walletType: raw['walletType'],
      smartAccount:
        raw['smartAccount'] == null
          ? raw['smartAccount']
          : smartAccountInfoResponse.parse(raw['smartAccount']),
      settlementNetwork:
        raw['settlementNetwork'] == null
          ? raw['settlementNetwork']
          : settlementNetworkInfoResponse.parse(raw['settlementNetwork']),
      chainBootstrapError: raw['chainBootstrapError'],
      settlementNetworkDescription: raw['settlementNetworkDescription'],
    };
  },
  ['address', 'label', 'createdAt', 'balances', 'totalUsd', 'tier'],
);

/**
 * Cast schema for mapping the CreateWalletResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const createWalletResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      address: raw['address'],
      label: raw['label'],
      createdAt: raw['createdAt'],
      balances: Array.isArray(raw['balances'])
        ? (raw['balances'] as any[]).map((v: any) => (v == null ? v : balanceEntryRequest.parse(v)))
        : (raw['balances'] as any),
      totalUsd: raw['totalUsd'],
      tier: raw['tier'],
      custody: raw['custody'],
      walletType: raw['walletType'],
      smartAccount:
        raw['smartAccount'] == null
          ? raw['smartAccount']
          : smartAccountInfoRequest.parse(raw['smartAccount']),
      settlementNetwork:
        raw['settlementNetwork'] == null
          ? raw['settlementNetwork']
          : settlementNetworkInfoRequest.parse(raw['settlementNetwork']),
      chainBootstrapError: raw['chainBootstrapError'],
      settlementNetworkDescription: raw['settlementNetworkDescription'],
    };
  },
  ['address', 'label', 'createdAt', 'balances', 'totalUsd', 'tier'],
);
