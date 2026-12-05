import * as core from '../../core';
import { InvoiceEventType, invoiceEventType } from './InvoiceEventType';
import { InvoiceEventRole, invoiceEventRole } from './InvoiceEventRole';

/**
 * One append-only ledger event. APPEND-ONLY IS ABSOLUTE: corrections are new events (CREDIT_NOTE / VOID), never edits or deletions. RESOLVE events carry derived: true + sourceEventId (the closing CREDIT_NOTE or the mooting PAYMENT) — provenance or it did not happen. The fold reads events in seq order and computes status; nothing about status is stored.
 */
export interface InvoiceEvent {
  /** Ledger-minted unique event id. */
  eventId: string;
  invoiceId: string;
  /** Monotonic per invoice; the fold reads in seq order. */
  seq: number;
  /** THE 9-KIND EVENT TAXONOMY (one-pattern rule: every state-changing act is a signature + an event). ISSUE = the claim signature itself; ACK/REJECT = debtor countersignature over the SAME claim digest (NO second EIP-712 type for the ack); DISPUTE = debtor countersignature, disputedAmount ledger-recorded (the disclosed Phase-1 ledger-trust boundary); CREDIT_NOTE = issuer-signed CreditNotice (the ONLY second type); RESOLVE = LEDGER-RECORDED DERIVED event — credit-note coverage of the open dispute, or mooting on full settlement — NEVER client-posted (no arbitrator, no resolve endpoint); PAYMENT = the debtor's existing Order signature IS the payment's signature (no new type; the Swap event — nonce indexed, both parties, both legs, protocolFeeAmount, blockNumber — is already the complete settlement receipt including the fee; chainId is recorded alongside from day one); VOID = issuer signature (withdrawal); DEFAULT = issuer signature, only after dueAt + gracePeriodSeconds (an ASSERTED signal, not proof). */
  type: InvoiceEventType;
  /** Recovered signer address. */
  actor: string;
  /** Signing role — role-bound signatures (confirmed vote #1). */
  role: InvoiceEventRole;
  claimHash: string;
  /** 65-byte r||s||v signature (the claim signature on ISSUE; the countersignature on ACK/REJECT/DISPUTE/VOID/DEFAULT; the CreditNotice signature on CREDIT_NOTE). PAYMENT carries the Order reference (orderDigest + nonce) instead — the debtor's existing Order signature IS the payment's signature. */
  signature?: string;
  /** Type-specific fields: DISPUTE {disputedAmount, reason}; CREDIT_NOTE {creditId, amount}; PAYMENT {attemptId, attemptSeq, nonce, chainId, txHash, amount (invoice-currency atomic units the creditor netted), receiptRefs}; RESOLVE {sourceEventId, coveredAmount}; DEFAULT {declaredAfterGraceSeconds}. */
  payload?: Record<string, unknown>;
  /** true ONLY for ledger-derived RESOLVE events — never client-posted. */
  derived?: boolean;
  /** Provenance for derived RESOLVE events. */
  sourceEventId?: string;
  /** Unix seconds. */
  recordedAt: number;
}

export namespace InvoiceEvent {
  export type Role = InvoiceEventRole;
  export const Role = InvoiceEventRole;
}

/**
 * Cast schema for the InvoiceEvent model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const invoiceEvent = core.cast.identity<InvoiceEvent>();

/**
 * Cast schema for mapping API responses to the InvoiceEvent application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const invoiceEventResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'eventId',
      'invoiceId',
      'seq',
      'type',
      'actor',
      'role',
      'claimHash',
      'signature',
      'payload',
      'derived',
      'sourceEventId',
      'recordedAt',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      eventId: raw['eventId'],
      invoiceId: raw['invoiceId'],
      seq: raw['seq'],
      type: raw['type'],
      actor: raw['actor'],
      role: raw['role'],
      claimHash: raw['claimHash'],
      signature: raw['signature'],
      payload: raw['payload'],
      derived: raw['derived'],
      sourceEventId: raw['sourceEventId'],
      recordedAt: raw['recordedAt'],
    };
  },
  ['eventId', 'invoiceId', 'seq', 'type', 'actor', 'role', 'claimHash', 'recordedAt'],
);

/**
 * Cast schema for mapping the InvoiceEvent application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const invoiceEventRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      eventId: raw['eventId'],
      invoiceId: raw['invoiceId'],
      seq: raw['seq'],
      type: raw['type'],
      actor: raw['actor'],
      role: raw['role'],
      claimHash: raw['claimHash'],
      signature: raw['signature'],
      payload: raw['payload'],
      derived: raw['derived'],
      sourceEventId: raw['sourceEventId'],
      recordedAt: raw['recordedAt'],
    };
  },
  ['eventId', 'invoiceId', 'seq', 'type', 'actor', 'role', 'claimHash', 'recordedAt'],
);
