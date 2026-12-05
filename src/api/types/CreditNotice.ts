import * as core from '../../core';

/**
 * The ONLY second EIP-712 type on the invoice surface (confirmed vote #2): an issuer-signed credit note, stored as a CREDIT_NOTE ledger event. Canonical encodeType: CreditNotice(bytes32 claimHash,string creditId, uint256 amount,uint64 issuedAt,string memo) — in the SAME D-INV-1 domain as the referenced claim. The signature MUST recover to the referenced claim's issuer. Bilateral only — no arbitrator role exists in Phase 1.
 */
export interface CreditNotice {
  /** keccak256(0x19 ‖ 0x01 ‖ domainSeparator ‖ structHash) over the referenced InvoiceClaim — the EIP-712 DIGEST itself (round-13 (F) pin, G-1; reference implementation src/lib/server/invoice-claim.ts) — binds the note to ONE claim. CV-1 note: the D-INV-1 domain's verifyingContract moves at the re-key, so pre-rekey claimHashes break (disclosed). */
  claimHash: string;
  /** Unique per invoice (409 INVOICE_STATE_INVALID on reuse). */
  creditId: string;
  /** Atomic units of the claim currency; > 0 and <= outstanding at fold time. */
  amount: string;
  /** Unix seconds. */
  issuedAt: number;
  /** Human context (the bilateral resolution note). */
  memo: string;
}

/**
 * Cast schema for the CreditNotice model — a bare identity (see cast.ts): this
 * export is never itself used for wire<->app rename, only referenced by name from other files.
 */
export const creditNotice = core.cast.identity<CreditNotice>();

/**
 * Cast schema for mapping API responses to the CreditNotice application shape.
 * Renames wire keys to idiomatic property names; performs no validation (see cast.ts).
 */
export const creditNoticeResponse = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    const __declaredKeys = new Set<string>(['claimHash', 'creditId', 'amount', 'issuedAt', 'memo']);
    const __extras: { [key: string]: unknown } = {};
    for (const __key of globalThis.Object.keys(raw as object)) {
      if (!__declaredKeys.has(__key)) {
        __extras[__key] = (raw as { [key: string]: unknown })[__key];
      }
    }
    return {
      ...__extras,
      claimHash: raw['claimHash'],
      creditId: raw['creditId'],
      amount: raw['amount'],
      issuedAt: raw['issuedAt'],
      memo: raw['memo'],
    };
  },
  ['claimHash', 'creditId', 'amount', 'issuedAt', 'memo'],
);

/**
 * Cast schema for mapping the CreditNotice application shape to API requests.
 * Renames idiomatic property names back to wire keys; performs no validation (see cast.ts).
 */
export const creditNoticeRequest = core.cast.object(
  (raw: any): any => {
    if (raw === null || raw === undefined) {
      return raw;
    }
    return {
      claimHash: raw['claimHash'],
      creditId: raw['creditId'],
      amount: raw['amount'],
      issuedAt: raw['issuedAt'],
      memo: raw['memo'],
    };
  },
  ['claimHash', 'creditId', 'amount', 'issuedAt', 'memo'],
);
