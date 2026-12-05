import * as core from '../../core';
import { InvoiceStatus, invoiceStatus } from './InvoiceStatus';
import {
  InvoiceEvent,
  invoiceEvent,
  invoiceEventRequest,
  invoiceEventResponse,
} from './InvoiceEvent';

/**
 * THE FOLD VIEW — computed at read time; nothing here is stored except the event list it derives from. FOLD PRECEDENCE — LOCKED BEFORE CODE (R-3, the Gemini condition): payments reduce PRINCIPAL ONLY; credit notes reduce PRINCIPAL ONLY (credited exactly once — the dispute closure a note triggers is a FLAG transition, never a second deduction); the late fee is a NON-COMPOUNDING read-time accrual on outstanding − disputed: lateFeeAccrued = floor(undisputedOutstanding × lateFeeBpsPerDay × wholeDaysPastDue / 10000), where wholeDaysPastDue counts whole 86400-second days from dueAt + gracePeriodSeconds (unix seconds, never block numbers). FEES NEVER CONSUME PAYMENTS in Phase 1 — the late fee is a computed number for reporting and policy, NOT a balance: it never increases outstanding and never reduces a payment. Disputed amount: the latest open DISPUTE's disputedAmount (SUPERSEDES, never sums); a derived RESOLVE zeroes it. Overage (paid + credited > face) is surfaced as surplus and settled OUT-OF-BAND in Phase 1 (disclosed). LATE-FEE CLOCK AT DEFAULT (round-13 (H), G-3): the accrual clock freezes at the DEFAULT event's recordedAt — lateFeeAccrued counts whole days only up to min(now, T_default) once the invoice is DEFAULTED; the base stays the live undisputed remainder (a post-DEFAULT payment shrinks the fee, never grows the clock). Integer atomic-unit arithmetic ONLY.
 */
export interface Receivable {
  invoiceId: string;
  claimHash: string;
  issuer: string;
  debtor: string;
  currency: string;
  settleChainId: number;
  faceAmount: string;
  /** DERIVED FOLD STATE — NEVER STORED (property-tested: no unreachable states; overdue/partial always derivable from the event list). Fold skeleton: ISSUE -> ISSUED; +ACK -> ACKNOWLEDGED; +first RECEIPTED payment while outstanding > 0 -> PARTIALLY_PAID; outstanding == 0 -> SETTLED (terminal); +REJECT -> REJECTED (terminal); +VOID -> VOIDED (terminal) — VOID GUARD (round-13 (G), G-2): REFUSED once paidToDate > 0 (409 INVOICE_STATE_INVALID) — a VOID after money moved strands debtor funds on the out-of-band refund path; VOID stays a clean-withdrawal instrument for UNPAID claims and moneyed claims unwind with credit notes (creditedToDate does NOT trip the guard); +DEFAULT (issuer-signed, ONLY after dueAt + gracePeriodSeconds, ONLY from a non-terminal state with outstanding > 0) -> DEFAULTED (terminal). DEFAULT is an ASSERTED issuer-declared reputation signal after grace — NOT cryptographic proof of non-payment (the debtor may have paid on a rail outside the issuer's view; R-5 — decentralized default attestation is Phase 3). LATE-FEE CLOCK (round-13 (H), G-3): the accrual clock FREEZES at the DEFAULT event's recordedAt once the invoice is DEFAULTED — terminals are absorbing, the fee clock stops with the status (the base stays the live undisputed remainder). OVERDUE and OPEN-DISPUTE are orthogonal FLAGS on the Receivable view, not states. Payments received on a VOIDED/REJECTED claim are recorded as events; refunds are OUT-OF-BAND in Phase 1 (disclosed — no on-chain refund rail exists for them). */
  status: InvoiceStatus;
  /** max(0, face − paidToDate − creditedToDate). */
  outstanding: string;
  /** Σ RECEIPTED PAYMENT amounts (invoice-currency atomic units). */
  paidToDate: string;
  /** Σ CREDIT_NOTE amounts. */
  creditedToDate: string;
  /** The latest open DISPUTE's amount; 0 when none or resolved. */
  openDisputedAmount: string;
  /** now > dueAt + gracePeriodSeconds AND outstanding > 0 AND status not terminal. */
  overdue: boolean;
  /** Read-time derived (the locked formula); 0 before accrual start. NEVER a balance. */
  lateFeeAccrued: string;
  /** max(0, paidToDate + creditedToDate − faceAmount) — out-of-band refund in Phase 1 (disclosed). */
  surplus?: string;
  dueAt: number;
  gracePeriodSeconds: number;
  lateFeeBpsPerDay: number;
  events?: InvoiceEvent[];
}

/**
 * Cast schema for the Receivable model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const receivable = core.cast.identity<Receivable>();

/**
 * Cast schema for mapping API responses to the Receivable application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const receivableResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>([
      'invoiceId',
      'claimHash',
      'issuer',
      'debtor',
      'currency',
      'settleChainId',
      'faceAmount',
      'status',
      'outstanding',
      'paidToDate',
      'creditedToDate',
      'openDisputedAmount',
      'overdue',
      'lateFeeAccrued',
      'surplus',
      'dueAt',
      'gracePeriodSeconds',
      'lateFeeBpsPerDay',
      'events',
    ]);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      invoiceId: raw['invoiceId'],
      claimHash: raw['claimHash'],
      issuer: raw['issuer'],
      debtor: raw['debtor'],
      currency: raw['currency'],
      settleChainId: raw['settleChainId'],
      faceAmount: raw['faceAmount'],
      status: raw['status'],
      outstanding: raw['outstanding'],
      paidToDate: raw['paidToDate'],
      creditedToDate: raw['creditedToDate'],
      openDisputedAmount: raw['openDisputedAmount'],
      overdue: raw['overdue'],
      lateFeeAccrued: raw['lateFeeAccrued'],
      surplus: raw['surplus'],
      dueAt: raw['dueAt'],
      gracePeriodSeconds: raw['gracePeriodSeconds'],
      lateFeeBpsPerDay: raw['lateFeeBpsPerDay'],
      events: Array.isArray(raw['events'])
        ? (raw['events'] as any[]).map((v: any) => (v == null ? v : invoiceEventResponse.parse(v)))
        : (raw['events'] as any),
    };
  },
  [
    'invoiceId',
    'claimHash',
    'issuer',
    'debtor',
    'currency',
    'settleChainId',
    'faceAmount',
    'status',
    'outstanding',
    'paidToDate',
    'creditedToDate',
    'openDisputedAmount',
    'overdue',
    'lateFeeAccrued',
    'dueAt',
    'gracePeriodSeconds',
    'lateFeeBpsPerDay',
  ],
);

/**
 * Cast schema for mapping the Receivable application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const receivableRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      invoiceId: raw['invoiceId'],
      claimHash: raw['claimHash'],
      issuer: raw['issuer'],
      debtor: raw['debtor'],
      currency: raw['currency'],
      settleChainId: raw['settleChainId'],
      faceAmount: raw['faceAmount'],
      status: raw['status'],
      outstanding: raw['outstanding'],
      paidToDate: raw['paidToDate'],
      creditedToDate: raw['creditedToDate'],
      openDisputedAmount: raw['openDisputedAmount'],
      overdue: raw['overdue'],
      lateFeeAccrued: raw['lateFeeAccrued'],
      surplus: raw['surplus'],
      dueAt: raw['dueAt'],
      gracePeriodSeconds: raw['gracePeriodSeconds'],
      lateFeeBpsPerDay: raw['lateFeeBpsPerDay'],
      events: Array.isArray(raw['events'])
        ? (raw['events'] as any[]).map((v: any) => (v == null ? v : invoiceEventRequest.parse(v)))
        : (raw['events'] as any),
    };
  },
  [
    'invoiceId',
    'claimHash',
    'issuer',
    'debtor',
    'currency',
    'settleChainId',
    'faceAmount',
    'status',
    'outstanding',
    'paidToDate',
    'creditedToDate',
    'openDisputedAmount',
    'overdue',
    'lateFeeAccrued',
    'dueAt',
    'gracePeriodSeconds',
    'lateFeeBpsPerDay',
  ],
);
