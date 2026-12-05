import * as core from '../../core';
import { SkiaChainId, skiaChainId } from './SkiaChainId';
import { TradeRecordLayer, tradeRecordLayer } from './TradeRecordLayer';
import { TradeRecordStatus, tradeRecordStatus } from './TradeRecordStatus';

export interface TradeRecord {
  id: string;
  /** null for a DB-simulated settlement (mirrors RevealResponse.txHash). */
  txHash: string | null;
  /** App-chain key. 8 live + 4 dormant (taiko/bsc/polygon/hyperevm — wire-accepted only; no deployment; the SDK refuses them client-side; hyperevm is staged with its deployment pre-verified in simulation — mainnet id 999 probe-verified, testnet 998). monad joined LIVE in v0.4.5 via DEPLOYMENT REPRODUCTION (canonical set replayed from the recovered salts/initcodes by a non-original wallet, 2026-11-19, battery green): mainnet id 143, testnet id 10143 — both probe-verified via eth_chainId (rpc.monad.xyz / rpc-testnet.monadinfra.com). ROBINHOOD MAINNET FACT (probe-verified 2026-11-19): Robinhood Chain mainnet EXISTS — id 4663 (eth_chainId 0x1237); the testnet id 46630 remains the settlement + alias lane pre-mainnet-integration. ALIAS DISCIPLINE (R4-26): where numeric EIP-155 ids are accepted (MCP layer), they resolve to TESTNET settlementChainIdNumeric values only — mainnet labels are forbidden pre-mainnet (MCP schema v0.1.2 carries the same sentence); the MCP numeric alias additions (4663 / 143 / 10143 / 998 / 999) are queued for the v0.1.4 regen so runtime and docs move together. */
  chainId: SkiaChainId;
  soldToken: string;
  soldAmount: string;
  boughtToken: string;
  boughtAmount: string;
  layer: TradeRecordLayer;
  status: TradeRecordStatus;
  timestamp: string;
  onChain?: boolean;
  explorerUrl?: string | null;
  /** ADDITIVE OPTIONAL (R4-24): the originating commitId — makes the ALREADY_REVEALED recovery path ("re-read order history") unambiguous under retries. Server echo is SV-10 (queued). */
  commitId?: string;
}

export namespace TradeRecord {
  export type Layer = TradeRecordLayer;
  export const Layer = TradeRecordLayer;
  export type Status = TradeRecordStatus;
  export const Status = TradeRecordStatus;
}

/**
 * Cast schema for the TradeRecord model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const tradeRecord = core.cast.identity<TradeRecord>();

/**
 * Cast schema for mapping API responses to the TradeRecord application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const tradeRecordResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'id',
      'txHash',
      'chainId',
      'soldToken',
      'soldAmount',
      'boughtToken',
      'boughtAmount',
      'layer',
      'status',
      'timestamp',
      'onChain',
      'explorerUrl',
      'commitId',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      id: raw['id'],
      txHash: raw['txHash'],
      chainId: raw['chainId'],
      soldToken: raw['soldToken'],
      soldAmount: raw['soldAmount'],
      boughtToken: raw['boughtToken'],
      boughtAmount: raw['boughtAmount'],
      layer: raw['layer'],
      status: raw['status'],
      timestamp: raw['timestamp'],
      onChain: raw['onChain'],
      explorerUrl: raw['explorerUrl'],
      commitId: raw['commitId'],
    };
  },
  [
    'id',
    'txHash',
    'chainId',
    'soldToken',
    'soldAmount',
    'boughtToken',
    'boughtAmount',
    'layer',
    'status',
    'timestamp',
  ],
);

/**
 * Cast schema for mapping the TradeRecord application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const tradeRecordRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      id: raw['id'],
      txHash: raw['txHash'],
      chainId: raw['chainId'],
      soldToken: raw['soldToken'],
      soldAmount: raw['soldAmount'],
      boughtToken: raw['boughtToken'],
      boughtAmount: raw['boughtAmount'],
      layer: raw['layer'],
      status: raw['status'],
      timestamp: raw['timestamp'],
      onChain: raw['onChain'],
      explorerUrl: raw['explorerUrl'],
      commitId: raw['commitId'],
    };
  },
  [
    'id',
    'txHash',
    'chainId',
    'soldToken',
    'soldAmount',
    'boughtToken',
    'boughtAmount',
    'layer',
    'status',
    'timestamp',
  ],
);
