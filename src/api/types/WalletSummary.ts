import * as core from '../../core';
import {
  BalanceEntry,
  balanceEntry,
  balanceEntryRequest,
  balanceEntryResponse,
} from './BalanceEntry';
import { WalletSummaryCustody, walletSummaryCustody } from './WalletSummaryCustody';
import { WalletSummaryWalletType, walletSummaryWalletType } from './WalletSummaryWalletType';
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

export interface WalletSummary {
  address: string;
  label: string | null;
  createdAt: string;
  balances: BalanceEntry[];
  totalUsd: string;
  /** TierStatus snapshot (see Monetization). */
  tier: Record<string, unknown>;
  /** CUSTODY HONESTY (R2-13/CR-18): server-custodial is the ONLY Phase-1 production path; simulated is the simulation surface; external is TYPED for wire completeness but NOT verified E2E — self-custody claims wait for the external-path gate. */
  custody?: WalletSummaryCustody;
  walletType?: WalletSummaryWalletType;
  smartAccount?: SmartAccountInfo;
  /** The REAL chain facts: chainIdNumeric here is the EIP-155 id the EIP-712 domain is built from — PREFER over label ids (R2-2). */
  settlementNetwork?: SettlementNetworkInfo;
}

export namespace WalletSummary {
  export type Custody = WalletSummaryCustody;
  export const Custody = WalletSummaryCustody;
  export type WalletType = WalletSummaryWalletType;
  export const WalletType = WalletSummaryWalletType;
}

/**
 * Cast schema for the WalletSummary model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const walletSummary = core.cast.identity<WalletSummary>();

/**
 * Cast schema for mapping API responses to the WalletSummary application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const walletSummaryResponse = core.cast.object(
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
    };
  },
  ['address', 'label', 'createdAt', 'balances', 'totalUsd', 'tier'],
);

/**
 * Cast schema for mapping the WalletSummary application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const walletSummaryRequest = core.cast.object(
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
    };
  },
  ['address', 'label', 'createdAt', 'balances', 'totalUsd', 'tier'],
);
