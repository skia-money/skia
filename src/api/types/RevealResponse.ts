import * as core from '../../core';
import { RevealResponseStatus, revealResponseStatus } from './RevealResponseStatus';
import {
  AirSwapOrder,
  airSwapOrder,
  airSwapOrderRequest,
  airSwapOrderResponse,
} from './AirSwapOrder';
import {
  RevealResponseSettlementMode,
  revealResponseSettlementMode,
} from './RevealResponseSettlementMode';
import { RevealResponseEntryPoint, revealResponseEntryPoint } from './RevealResponseEntryPoint';
import {
  RevealResponseSettlement,
  revealResponseSettlement,
  revealResponseSettlementRequest,
  revealResponseSettlementResponse,
} from './RevealResponseSettlement';

export interface RevealResponse {
  orderId: string;
  /** Receipt-confirmed hash when settled on-chain; NULL for a DB-simulated settlement. Front ends MUST surface settlementMode and MUST NOT link a simulated result to an explorer. (C8/R2-3 — the v0.1.0 contract typed a required string while the server wired a synthetic hash; that lie is fixed here.) */
  txHash: string | null;
  status: RevealResponseStatus;
  /** The exact 9-field SwapERC20 EIP-712 struct + 2 auxiliary submission fields. Field names are contract-bound; do not rename.
   */
  order: AirSwapOrder;
  /** true = settled via a REAL SwapERC20 transaction; false = DB-simulated. */
  onChain: boolean;
  /** ADDITIVE server field (C8); clients derive it from onChain when absent. */
  settlementMode?: RevealResponseSettlementMode;
  blockNumber?: number | null;
  explorerUrl?: string | null;
  /** Which SwapERC20 entry executed — RESOLVED FROM THE STORED COMMIT SENDER (SV-6b, LANDED 2026-11-18; the rule is the contract now): sender-bound commit → swap(); zero-sender (permissionless) commit → swapAnySender(). NOT chosen by the caller at reveal. */
  entryPoint?: RevealResponseEntryPoint;
  /** Convenience echo for display; authoritative data is the order + txHash. */
  settlement?: RevealResponseSettlement;
}

export namespace RevealResponse {
  export type Status = RevealResponseStatus;
  export const Status = RevealResponseStatus;
  export type SettlementMode = RevealResponseSettlementMode;
  export const SettlementMode = RevealResponseSettlementMode;
  export type EntryPoint = RevealResponseEntryPoint;
  export const EntryPoint = RevealResponseEntryPoint;
  export interface Settlement {
    chainId?: RevealResponseSettlement['chainId'];
    soldToken?: RevealResponseSettlement['soldToken'];
    soldAmount?: RevealResponseSettlement['soldAmount'];
    boughtToken?: RevealResponseSettlement['boughtToken'];
    boughtAmount?: RevealResponseSettlement['boughtAmount'];
  }
}

/**
 * Cast schema for the RevealResponse model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const revealResponse = core.cast.identity<RevealResponse>();

/**
 * Cast schema for mapping API responses to the RevealResponse application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const revealResponseResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'orderId',
      'txHash',
      'status',
      'order',
      'onChain',
      'settlementMode',
      'blockNumber',
      'explorerUrl',
      'entryPoint',
      'settlement',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      orderId: raw['orderId'],
      txHash: raw['txHash'],
      status: raw['status'],
      order: raw['order'] == null ? raw['order'] : airSwapOrderResponse.parse(raw['order']),
      onChain: raw['onChain'],
      settlementMode: raw['settlementMode'],
      blockNumber: raw['blockNumber'],
      explorerUrl: raw['explorerUrl'],
      entryPoint: raw['entryPoint'],
      settlement:
        raw['settlement'] == null
          ? raw['settlement']
          : revealResponseSettlementResponse.parse(raw['settlement']),
    };
  },
  ['orderId', 'txHash', 'status', 'order', 'onChain'],
);

/**
 * Cast schema for mapping the RevealResponse application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const revealResponseRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      orderId: raw['orderId'],
      txHash: raw['txHash'],
      status: raw['status'],
      order: raw['order'] == null ? raw['order'] : airSwapOrderRequest.parse(raw['order']),
      onChain: raw['onChain'],
      settlementMode: raw['settlementMode'],
      blockNumber: raw['blockNumber'],
      explorerUrl: raw['explorerUrl'],
      entryPoint: raw['entryPoint'],
      settlement:
        raw['settlement'] == null
          ? raw['settlement']
          : revealResponseSettlementRequest.parse(raw['settlement']),
    };
  },
  ['orderId', 'txHash', 'status', 'order', 'onChain'],
);
