import { AirSwapOrder, airSwapOrder } from '../../../../types/AirSwapOrder';

export interface RevealRequest {
  /** Response-REPLAY aid, NOT the correctness mechanism (R4-5): once-only settlement is a SERVER invariant (transactional claim-before-execute, SV-2 — LANDED 2026-11-18). Scope = one logical reveal (one commitId); TTL = the commitment's lifetime; same key with a DIFFERENT body or caller → 400 IDEMPOTENCY_REUSED (SV-3, LANDED 2026-11-18). Still send it on every attempt: with it, a retried reveal gets the stored response; without it, a retried reveal after a lost response relies on ALREADY_REVEALED (400) as the recovery answer. */
  'Idempotency-Key'?: string;
  commitId: string;
  /** The exact 9-field SwapERC20 EIP-712 struct + 2 auxiliary submission fields. Field names are contract-bound; do not rename. */
  order: AirSwapOrder;
}
