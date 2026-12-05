import * as core from '../../core';
import {
  BalanceEntry,
  balanceEntry,
  balanceEntryRequest,
  balanceEntryResponse,
} from './BalanceEntry';
import {
  CreateSmartWalletResponseCustody,
  createSmartWalletResponseCustody,
} from './CreateSmartWalletResponseCustody';
import {
  CreateSmartWalletResponseWalletType,
  createSmartWalletResponseWalletType,
} from './CreateSmartWalletResponseWalletType';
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
  CreateSmartWalletResponseErc4337,
  createSmartWalletResponseErc4337,
  createSmartWalletResponseErc4337Request,
  createSmartWalletResponseErc4337Response,
} from './CreateSmartWalletResponseErc4337';
import {
  WalletSummary,
  walletSummary,
  walletSummaryRequest,
  walletSummaryResponse,
} from './WalletSummary';

export interface CreateSmartWalletResponse extends WalletSummary {
  /** CUSTODY HONESTY (R2-13/CR-18): server-custodial is the ONLY Phase-1 production path; simulated is the simulation surface; external is TYPED for wire completeness but NOT verified E2E — self-custody claims wait for the external-path gate. */
  custody?: CreateSmartWalletResponseCustody;
  walletType?: CreateSmartWalletResponseWalletType;
  /** CREATE2 address — identical on every chain. */
  counterfactualAddress: string;
  accountSalt: string;
  erc4337?: CreateSmartWalletResponseErc4337;
  chainBootstrapError?: string | null;
  settlementNetworkDescription?: string | null;
}

export namespace CreateSmartWalletResponse {
  export type Custody = CreateSmartWalletResponseCustody;
  export const Custody = CreateSmartWalletResponseCustody;
  export type WalletType = CreateSmartWalletResponseWalletType;
  export const WalletType = CreateSmartWalletResponseWalletType;
  export interface Erc4337 {
    entryPoint?: CreateSmartWalletResponseErc4337['entryPoint'];
    entryPointKind?: CreateSmartWalletResponseErc4337['entryPointKind'];
    accountFactory?: CreateSmartWalletResponseErc4337['accountFactory'];
    paymaster?: CreateSmartWalletResponseErc4337['paymaster'];
    addressFormula?: CreateSmartWalletResponseErc4337['addressFormula'];
  }
}

/**
 * Cast schema for the CreateSmartWalletResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const createSmartWalletResponse = core.cast.identity<CreateSmartWalletResponse>();

/**
 * Cast schema for mapping API responses to the CreateSmartWalletResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const createSmartWalletResponseResponse = core.cast.object(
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
      'counterfactualAddress',
      'accountSalt',
      'erc4337',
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
      counterfactualAddress: raw['counterfactualAddress'],
      accountSalt: raw['accountSalt'],
      erc4337:
        raw['erc4337'] == null
          ? raw['erc4337']
          : createSmartWalletResponseErc4337Response.parse(raw['erc4337']),
      chainBootstrapError: raw['chainBootstrapError'],
      settlementNetworkDescription: raw['settlementNetworkDescription'],
    };
  },
  [
    'address',
    'label',
    'createdAt',
    'balances',
    'totalUsd',
    'tier',
    'counterfactualAddress',
    'accountSalt',
  ],
);

/**
 * Cast schema for mapping the CreateSmartWalletResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const createSmartWalletResponseRequest = core.cast.object(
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
      counterfactualAddress: raw['counterfactualAddress'],
      accountSalt: raw['accountSalt'],
      erc4337:
        raw['erc4337'] == null
          ? raw['erc4337']
          : createSmartWalletResponseErc4337Request.parse(raw['erc4337']),
      chainBootstrapError: raw['chainBootstrapError'],
      settlementNetworkDescription: raw['settlementNetworkDescription'],
    };
  },
  [
    'address',
    'label',
    'createdAt',
    'balances',
    'totalUsd',
    'tier',
    'counterfactualAddress',
    'accountSalt',
  ],
);
