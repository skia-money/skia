/**
 * scripts/invoice-fold-property-test.ts — THE PROPERTY GATE (work order
 * step 2): proves the pure fold (src/lib/server/invoice-fold.ts) has
 * NO UNREACHABLE STATES and satisfies the locked spec semantics.
 *
 * Spec law: docs/mvp-spec-v0.4.7.yaml (R-3 fold precedence LOCKED BEFORE
 * CODE; the 7 fold states; the 9-kind taxonomy; the two-clocks rule; the
 * locked late-fee formula). Property harness is SELF-CONTAINED (bun run,
 * no external test framework) and FULLY DETERMINISTIC (mulberry32 seeded —
 * the seed is printed so every run is receiptable).
 *
 * Properties proved:
 *   P0  NO-UNREACHABLE-STATES — breadth-first closure driven through the
 *       REAL fold: starting from ISSUED, applying every canonical event kind
 *       reaches EXACTLY the 7 declared statuses (no phantom state, no dead
 *       declared state); terminal states are ABSORBING (every kind on a
 *       terminal either errors or leaves the status unchanged).
 *   P1  TOTALITY — all 7 states x 9 kinds x payload variants: applyEvent
 *       returns a Result (ok or typed FoldError) and NEVER throws.
 *   P2  MODEL EQUIVALENCE — an INDEPENDENT mini-model (second implementation
 *       written from the spec text, not sharing code with the fold) drives
 *       seeded random valid histories; after EVERY step the fold view and
 *       the model agree (status, paid, credited, disputed, outstanding,
 *       surplus, seq), the money invariants hold, and every event the model
 *       rejects, the fold rejects too (negative agreement, typed).
 *   P3  PURITY — fold is deterministic (double fold deep-equal), does NOT
 *       mutate its inputs, is invariant to event arrival order (seq-sorted
 *       internally), and rejects structural ledger corruption (empty ledger,
 *       seq gaps/dups, ISSUE not first, unknown kind, non-derived RESOLVE,
 *       claim-hash drift, duplicate nonce/attemptId, cross-chain payment,
 *       non-canonical amounts).
 *   P4  LATE-FEE FORMULA — the locked formula verified EXACTLY on crafted
 *       boundaries (accrual start, whole-day flooring, disputed carve-out,
 *       supersede, bps guards) + the overdue truth table + fees never consume
 *       payments + the fee-on-terminal law (REJECTED/VOIDED accrue nothing;
 *       DEFAULTED FREEZES at the DEFAULT event's recordedAt — round-13 G-3:
 *       the clock stops with the terminal status; the base stays live).
 *       + the round-13 VOID guard (VOID refused once paidToDate > 0).
 *
 *   bun run invoice:fold-property        (package.json gate)
 */

import {
  applyEvent,
  computeReceivable,
  ENABLED_KINDS,
  foldInvoice,
  INVOICE_STATUSES,
  INVOICE_EVENT_TYPES,
  isTerminal,
  lateFeeAccrued,
  validateClaimStructure,
  type FoldableEvent,
  type FoldResult,
  type InvoiceClaimFields,
  type InvoiceEventType,
  type InvoiceFoldView,
  type InvoiceStatus,
} from "../src/lib/server/invoice-fold";

/* ------------------------------------------------------- deterministic rng */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 0x53141; // receiptable: printed in the summary, deterministic runs
const rng = mulberry32(SEED);
const randInt = (lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

/* ------------------------------------------------------------ harness */

let passed = 0;
const failures: string[] = [];
function assert(cond: boolean, label: string): void {
  if (cond) passed++;
  else failures.push(label);
}

function isOk<T>(r: FoldResult<T>): r is { ok: true; value: T } {
  return r.ok === true;
}
function codeOf<T>(r: FoldResult<T>): string | null {
  return r.ok ? null : r.error.code;
}

/* --------------------------------------------------------- canonical claim */

const ISSUER = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa01";
const DEBTOR = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb02";
const SIG = `0x${"ab".repeat(65)}`;
const CHAIN = 196; // X Layer — the Phase-1 active chain
const FACE = 1_000_000n;

function mkClaim(face: string, bps = 7, grace = 600): InvoiceClaimFields {
  const issuedAt = 1_700_000_000;
  return {
    invoiceId: "inv-prop-0001",
    claimHash: `0x${"cd".repeat(32)}`,
    issuer: ISSUER,
    debtor: DEBTOR,
    amount: face,
    currency: "USDG", // the multi-currency demo lane's face denomination (Kimi/R-6)
    settleChainId: CHAIN,
    issuedAt,
    dueAt: issuedAt + 86400 * 30,
    gracePeriodSeconds: grace,
    lateFeeBpsPerDay: bps,
    feeBearer: "debtor",
    memo: "property-test claim",
    externalRef: "",
  };
}
const CLAIM = mkClaim(FACE.toString());
const accrualStartOf = (c: InvoiceClaimFields): number => c.dueAt + c.gracePeriodSeconds;

/* ------------------------------------------------ canonical event builders */

let evCounter = 0;
function mkEvt(fields: {
  seq: number;
  type: InvoiceEventType;
  actor: string;
  role: "ISSUER" | "DEBTOR";
  payload?: Record<string, unknown>;
  recordedAt?: number;
  derived?: boolean;
  sourceEventId?: string;
  claimHash?: string;
}): FoldableEvent {
  evCounter++;
  return {
    eventId: `ev_prop_${evCounter}`,
    seq: fields.seq,
    type: fields.type,
    actor: fields.actor,
    role: fields.role,
    claimHash: fields.claimHash ?? CLAIM.claimHash,
    signature: SIG,
    payload: fields.payload,
    derived: fields.derived ?? false,
    sourceEventId: fields.sourceEventId,
    recordedAt: fields.recordedAt ?? CLAIM.issuedAt + fields.seq * 60,
  };
}

const mkIssue = (seq = 1, claimHash?: string): FoldableEvent =>
  mkEvt({ seq, type: "ISSUE", actor: ISSUER, role: "ISSUER", claimHash });
const mkAck = (seq: number): FoldableEvent => mkEvt({ seq, type: "ACK", actor: DEBTOR, role: "DEBTOR" });
const mkReject = (seq: number): FoldableEvent => mkEvt({ seq, type: "REJECT", actor: DEBTOR, role: "DEBTOR" });
const mkDispute = (seq: number, amount: string): FoldableEvent =>
  mkEvt({ seq, type: "DISPUTE", actor: DEBTOR, role: "DEBTOR", payload: { disputedAmount: amount, reason: "property" } });
const mkCredit = (seq: number, creditId: string, amount: string): FoldableEvent =>
  mkEvt({ seq, type: "CREDIT_NOTE", actor: ISSUER, role: "ISSUER", payload: { creditId, amount } });
function mkPayment(
  seq: number,
  attemptSeq: number,
  amount: string,
  opts?: { nonce?: string; chainId?: number; recordedAt?: number; attemptId?: string },
): FoldableEvent {
  return mkEvt({
    seq,
    type: "PAYMENT",
    actor: DEBTOR,
    role: "DEBTOR",
    payload: {
      attemptId: opts?.attemptId ?? `at_${attemptSeq}`,
      attemptSeq,
      nonce: opts?.nonce ?? (1_000_000n + BigInt(attemptSeq)).toString(),
      chainId: opts?.chainId ?? CHAIN,
      txHash: `0x${"11".repeat(32)}`,
      amount,
      receiptRefs: [],
    },
    recordedAt: opts?.recordedAt,
  });
}
const mkResolve = (seq: number, covered: string): FoldableEvent =>
  mkEvt({
    seq,
    type: "RESOLVE",
    actor: ISSUER,
    role: "ISSUER",
    payload: { sourceEventId: `ev_src_${seq}`, coveredAmount: covered },
    derived: true,
    sourceEventId: `ev_src_${seq}`,
  });
const mkVoid = (seq: number): FoldableEvent => mkEvt({ seq, type: "VOID", actor: ISSUER, role: "ISSUER" });
function mkDefault(seq: number, gap = 3600, claim: InvoiceClaimFields = CLAIM): FoldableEvent {
  return mkEvt({
    seq,
    type: "DEFAULT",
    actor: ISSUER,
    role: "ISSUER",
    payload: { declaredAfterGraceSeconds: gap },
    recordedAt: claim.dueAt + claim.gracePeriodSeconds + gap,
  });
}

/** Canonical payload variants per kind — drives the closure + totality proofs. */
function canonicalVariants(kind: InvoiceEventType, view: InvoiceFoldView, claim: InvoiceClaimFields): FoldableEvent[] {
  const seq = view.seq + 1;
  const outstanding = BigInt(view.outstanding);
  switch (kind) {
    case "ISSUE":
      return [mkIssue(seq), mkIssue(seq, `0x${"ee".repeat(32)}`)];
    case "ACK":
      return [mkAck(seq)];
    case "REJECT":
      return [mkReject(seq)];
    case "DISPUTE":
      return outstanding > 0n ? [mkDispute(seq, "1"), mkDispute(seq, outstanding.toString())] : [mkDispute(seq, "1")];
    case "CREDIT_NOTE":
      return outstanding > 0n
        ? [mkCredit(seq, `cr_${seq}a`, "1"), mkCredit(seq, `cr_${seq}b`, outstanding.toString())]
        : [mkCredit(seq, `cr_${seq}a`, "1")];
    case "RESOLVE":
      return BigInt(view.openDisputedAmount) > 0n
        ? [mkResolve(seq, view.openDisputedAmount)]
        : [mkResolve(seq, "1")];
    case "PAYMENT": {
      const variants = [mkPayment(seq, seq, "1")];
      if (outstanding > 0n) variants.push(mkPayment(seq, seq, outstanding.toString()));
      variants.push(mkPayment(seq, seq, (outstanding + 5n).toString())); // overage -> surplus path
      return variants;
    }
    case "VOID":
      return [mkVoid(seq)];
    case "DEFAULT":
      return [
        mkDefault(seq),
        mkEvt({ // BEFORE grace -> must ALWAYS reject (the pure time check)
          seq,
          type: "DEFAULT",
          actor: ISSUER,
          role: "ISSUER",
          payload: { declaredAfterGraceSeconds: 1 },
          recordedAt: claim.dueAt + claim.gracePeriodSeconds - 10,
        }),
      ];
    default:
      return [];
  }
}

/* =============== P0: NO UNREACHABLE STATES (closure through the REAL fold) */

function canonicalViewFor(status: InvoiceStatus): { claim: InvoiceClaimFields; events: FoldableEvent[] } {
  switch (status) {
    case "ISSUED":
      return { claim: CLAIM, events: [mkIssue(1)] };
    case "ACKNOWLEDGED":
      return { claim: CLAIM, events: [mkIssue(1), mkAck(2)] };
    case "PARTIALLY_PAID":
      return { claim: CLAIM, events: [mkIssue(1), mkAck(2), mkPayment(3, 1, "1")] };
    case "SETTLED":
      return { claim: CLAIM, events: [mkIssue(1), mkAck(2), mkPayment(3, 1, FACE.toString())] };
    case "REJECTED":
      return { claim: CLAIM, events: [mkIssue(1), mkReject(2)] };
    case "VOIDED":
      return { claim: CLAIM, events: [mkIssue(1), mkAck(2), mkVoid(3)] };
    case "DEFAULTED":
      return { claim: CLAIM, events: [mkIssue(1), mkAck(2), mkDefault(3)] };
  }
}

function p0NoUnreachableStates(): void {
  // Every declared state is constructible by a canonical history.
  for (const status of INVOICE_STATUSES) {
    const fixture = canonicalViewFor(status);
    const folded = foldInvoice(fixture.claim, fixture.events);
    assert(isOk(folded) && folded.value.status === status, `P0 canonical history reaches ${status}`);
  }

  // BFS closure through the REAL fold: frontier = views, edges = canonical events.
  const seedFixture = canonicalViewFor("ISSUED");
  const seedFold = foldInvoice(seedFixture.claim, seedFixture.events);
  assert(isOk(seedFold), "P0 seed view folds");
  if (!isOk(seedFold)) return;

  const visited = new Set<InvoiceStatus>();
  const queue: Array<{ claim: InvoiceClaimFields; view: InvoiceFoldView }> = [{ claim: CLAIM, view: seedFold.value }];
  visited.add(seedFold.value.status);

  while (queue.length > 0) {
    const { claim, view } = queue.shift()!;
    for (const kind of INVOICE_EVENT_TYPES) {
      for (const candidate of canonicalVariants(kind, view, claim)) {
        let result: FoldResult<InvoiceFoldView>;
        try {
          result = applyEvent(claim, view, candidate);
        } catch (e) {
          failures.push(`P0 TOTALITY VIOLATION: applyEvent THREW on ${view.status} + ${kind}: ${String(e)}`);
          continue;
        }
        if (isOk(result)) {
          if (!(INVOICE_STATUSES as readonly string[]).includes(result.value.status)) {
            failures.push(`P0 PHANTOM STATE: ${view.status} + ${kind} produced undeclared status ${result.value.status}`);
          }
          if (!visited.has(result.value.status)) {
            visited.add(result.value.status);
            queue.push({ claim, view: result.value });
          }
        }
      }
    }
  }

  // The closure is EXACTLY the declared state set: no unreachable declared
  // state, no phantom state.
  for (const status of INVOICE_STATUSES) {
    assert(visited.has(status), `P0 ${status} is REACHABLE from ISSUED (no unreachable states)`);
  }
  assert(visited.size === INVOICE_STATUSES.length, `P0 closure size == 7 declared states (got ${visited.size})`);

  // Terminals are ABSORBING: every kind on a terminal view either errors or
  // leaves the status unchanged.
  for (const terminal of INVOICE_STATUSES.filter(isTerminal)) {
    const fixture = canonicalViewFor(terminal);
    const folded = foldInvoice(fixture.claim, fixture.events);
    if (!isOk(folded)) {
      failures.push(`P0 terminal fixture ${terminal} failed to fold`);
      continue;
    }
    for (const kind of INVOICE_EVENT_TYPES) {
      for (const candidate of canonicalVariants(kind, folded.value, fixture.claim)) {
        const result = applyEvent(fixture.claim, folded.value, candidate);
        assert(
          !isOk(result) || result.value.status === terminal,
          `P0 terminal ${terminal} absorbing under ${kind} (got ${isOk(result) ? result.value.status : "reject"})`,
        );
      }
    }
  }

  // No dead states: every non-terminal state enables at least one kind, and
  // the enablement table mentions only declared kinds.
  for (const status of INVOICE_STATUSES.filter((s) => !isTerminal(s))) {
    assert(ENABLED_KINDS[status].length > 0, `P0 non-terminal ${status} enables >= 1 kind`);
  }
  for (const status of INVOICE_STATUSES) {
    for (const kind of ENABLED_KINDS[status]) {
      assert((INVOICE_EVENT_TYPES as readonly string[]).includes(kind), `P0 enablement kind ${kind} (${status}) is declared`);
    }
  }
}

/* ================= P1: TOTALITY (7 states x 9 kinds, never throws) ======= */

function p1Totality(): void {
  let cells = 0;
  for (const status of INVOICE_STATUSES) {
    const fixture = canonicalViewFor(status);
    const folded = foldInvoice(fixture.claim, fixture.events);
    if (!isOk(folded)) {
      failures.push(`P1 fixture ${status} failed to fold`);
      continue;
    }
    for (const kind of INVOICE_EVENT_TYPES) {
      for (const candidate of canonicalVariants(kind, folded.value, fixture.claim)) {
        cells++;
        let result: FoldResult<InvoiceFoldView>;
        try {
          result = applyEvent(fixture.claim, folded.value, candidate);
        } catch (e) {
          failures.push(`P1 applyEvent THREW on ${status} + ${kind}: ${String(e)}`);
          continue;
        }
        assert(result.ok === true || typeof result.error.code === "string", `P1 ${status} + ${kind} yields ok or a TYPED FoldError`);
        // Payload-specific verdicts the matrix must agree with:
        if (kind === "DEFAULT" && (candidate.payload as Record<string, unknown>).declaredAfterGraceSeconds === 1) {
          assert(!isOk(result) && codeOf(result) === "INVOICE_STATE_INVALID", "P1 DEFAULT before dueAt + grace rejects with INVOICE_STATE_INVALID (the pure time check)");
        }
        if (kind === "ISSUE") {
          assert(!isOk(result), "P1 ISSUE is seq-1-only (re-issue rejected)");
        }
        if (kind === "RESOLVE" && BigInt(folded.value.openDisputedAmount) === 0n) {
          assert(!isOk(result), "P1 RESOLVE with no open dispute rejects");
        }
        if (kind === "PAYMENT" && isOk(result)) {
          assert(BigInt(result.value.paidToDate) > BigInt(folded.value.paidToDate), "P1 PAYMENT always counts money (principal only)");
        }
        if (!isTerminal(status) && kind === "VOID" && isOk(result)) {
          assert(result.value.status === "VOIDED", "P1 VOID from non-terminal -> VOIDED");
          assert(BigInt(folded.value.paidToDate) === 0n, "P1 VOID only lands when paidToDate == 0 (round-13 G-2 guard)");
        }
        if (!isTerminal(status) && kind === "VOID" && !isOk(result) && BigInt(folded.value.paidToDate) > 0n) {
          assert(codeOf(result) === "INVOICE_STATE_INVALID", "P1 VOID after money moved refuses with INVOICE_STATE_INVALID (round-13 G-2)");
        }
        if (!isTerminal(status) && kind === "ACK" && isOk(result)) {
          assert(result.value.status === "ACKNOWLEDGED", "P1 ACK from ISSUED -> ACKNOWLEDGED (the credit moment)");
        }
      }
    }
  }
  // At least one variant ran for every (state, kind) cell: the matrix is total.
  assert(cells >= 7 * 9, `P1 exhaustive matrix ran every cell (ran ${cells} cells over 63 minimum)`);
}

/* ============ P2: MODEL EQUIVALENCE (independent oracle, seeded) ========== */

/**
 * The mini-model: a SECOND implementation of the spec rules, written
 * independently of the fold (its own switch, its own bookkeeping). The
 * property: fold(model-valid history) == model, ALWAYS — and fold rejects
 * what the model rejects.
 */
class MiniModel {
  status: InvoiceStatus = "ISSUED";
  paid = 0n;
  credited = 0n;
  disputed = 0n;
  attempts = new Set<string>();
  nonces = new Set<string>();
  credits = new Set<string>();

  constructor(public claim: InvoiceClaimFields) {}

  get face(): bigint {
    return BigInt(this.claim.amount);
  }
  get outstanding(): bigint {
    const o = this.face - this.paid - this.credited;
    return o > 0n ? o : 0n;
  }
  get surplus(): bigint {
    const d = this.paid + this.credited - this.face;
    return d > 0n ? d : 0n;
  }
  terminal(): boolean {
    return isTerminal(this.status);
  }
  disputeOpen(): boolean {
    return this.disputed > 0n;
  }

  /** The kinds this model considers VALID right now (payload permitting). */
  enabledKinds(): InvoiceEventType[] {
    const live = !this.terminal();
    const out: InvoiceEventType[] = [];
    if (this.status === "ISSUED") out.push("ACK", "REJECT");
    if (live) {
      if (this.outstanding > 0n) out.push("DISPUTE", "CREDIT_NOTE", "DEFAULT");
      if (this.outstanding > 0n && this.paid === 0n) out.push("VOID"); // round-13 G-2: VOID refused once money moved
      out.push("PAYMENT");
    } else {
      out.push("PAYMENT"); // recorded on terminals too (absorbing)
    }
    if (this.disputeOpen()) out.push("RESOLVE");
    return out;
  }

  step(evt: FoldableEvent): { ok: true } | { ok: false; code: string } {
    const bad = (code: string) => ({ ok: false as const, code });
    if (evt.claimHash !== this.claim.claimHash) return bad("INVOICE_CLAIM_HASH_MISMATCH");
    const p = (evt.payload ?? {}) as Record<string, unknown>;
    const amt = (key: string): bigint | null => {
      const v = p[key];
      return typeof v === "string" && /^(0|[1-9][0-9]*)$/.test(v) ? BigInt(v) : null;
    };
    const live = !this.terminal();
    switch (evt.type) {
      case "ACK":
        if (this.status !== "ISSUED") return bad("INVOICE_STATE_INVALID");
        if (evt.role !== "DEBTOR") return bad("INVOICE_PARTY_MISMATCH");
        this.status = "ACKNOWLEDGED";
        return { ok: true };
      case "REJECT":
        if (this.status !== "ISSUED") return bad("INVOICE_STATE_INVALID");
        if (evt.role !== "DEBTOR") return bad("INVOICE_PARTY_MISMATCH");
        this.status = "REJECTED";
        return { ok: true };
      case "DISPUTE": {
        if (!live) return bad("INVOICE_STATE_INVALID");
        if (evt.role !== "DEBTOR") return bad("INVOICE_PARTY_MISMATCH");
        const a = amt("disputedAmount");
        if (a === null || a <= 0n) return bad("INVOICE_AMOUNT_INVALID");
        if (a > this.outstanding) return bad("INVOICE_STATE_INVALID");
        this.disputed = a; // SUPERSEDES, never sums
        return { ok: true };
      }
      case "CREDIT_NOTE": {
        if (!live) return bad("INVOICE_STATE_INVALID");
        if (evt.role !== "ISSUER") return bad("INVOICE_PARTY_MISMATCH");
        const id = p.creditId;
        const a = amt("amount");
        if (typeof id !== "string" || id === "") return bad("LEDGER_MALFORMED");
        if (this.credits.has(id)) return bad("INVOICE_STATE_INVALID");
        if (a === null || a <= 0n) return bad("INVOICE_AMOUNT_INVALID");
        if (a > this.outstanding) return bad("INVOICE_STATE_INVALID");
        this.credits.add(id);
        this.credited += a;
        if (this.outstanding === 0n) this.status = "SETTLED";
        return { ok: true };
      }
      case "RESOLVE": {
        if (evt.derived !== true) return bad("LEDGER_MALFORMED");
        if (!this.disputeOpen()) return bad("INVOICE_STATE_INVALID");
        const a = amt("coveredAmount");
        if (a === null || a !== this.disputed) return bad("INVOICE_STATE_INVALID");
        this.disputed = 0n;
        return { ok: true };
      }
      case "PAYMENT": {
        if (evt.role !== "DEBTOR") return bad("INVOICE_PARTY_MISMATCH");
        const id = p.attemptId;
        const n = p.nonce;
        const a = amt("amount");
        if (typeof id !== "string" || id === "" || typeof n !== "string" || n === "") return bad("LEDGER_MALFORMED");
        if (p.chainId !== this.claim.settleChainId) return bad("LEDGER_MALFORMED");
        if (this.attempts.has(id)) return bad("LEDGER_MALFORMED");
        if (this.nonces.has(n)) return bad("LEDGER_MALFORMED");
        if (a === null || a <= 0n) return bad("INVOICE_AMOUNT_INVALID");
        this.attempts.add(id);
        this.nonces.add(n);
        this.paid += a;
        if (!this.terminal()) this.status = this.outstanding === 0n ? "SETTLED" : "PARTIALLY_PAID";
        return { ok: true };
      }
      case "VOID":
        if (!live) return bad("INVOICE_STATE_INVALID");
        if (evt.role !== "ISSUER") return bad("INVOICE_PARTY_MISMATCH");
        if (this.paid > 0n) return bad("INVOICE_STATE_INVALID"); // round-13 G-2: a VOID after money moved strands debtor funds
        this.status = "VOIDED";
        return { ok: true };
      case "DEFAULT": {
        if (!live) return bad("INVOICE_STATE_INVALID");
        if (evt.role !== "ISSUER") return bad("INVOICE_PARTY_MISMATCH");
        if (this.outstanding <= 0n) return bad("INVOICE_STATE_INVALID");
        const start = this.claim.dueAt + this.claim.gracePeriodSeconds;
        if (evt.recordedAt < start) return bad("INVOICE_STATE_INVALID");
        const declared = p.declaredAfterGraceSeconds;
        if (declared !== evt.recordedAt - start) return bad("INVOICE_STATE_INVALID");
        this.status = "DEFAULTED";
        return { ok: true };
      }
      default:
        return bad("LEDGER_MALFORMED");
    }
  }

  expected(): Pick<InvoiceFoldView, "status" | "paidToDate" | "creditedToDate" | "openDisputedAmount" | "outstanding" | "surplus"> {
    return {
      status: this.status,
      paidToDate: this.paid.toString(),
      creditedToDate: this.credited.toString(),
      openDisputedAmount: this.disputed.toString(),
      outstanding: this.outstanding.toString(),
      surplus: this.surplus.toString(),
    };
  }
}

/** Generate one random VALID event given the model state (payload variants incl. overage). */
function generateEvent(model: MiniModel, seq: number, attemptSeq: number): FoldableEvent | null {
  const kinds = model.enabledKinds();
  if (kinds.length === 0) return null;
  const kind = pick(kinds);
  const outstanding = model.outstanding;
  // Face is 1e6 in this harness — Number() conversion is safe; keep the guard
  // anyway so the generator never lies about its own bounds.
  const randAmount = (): bigint => (outstanding > 0n ? BigInt(randInt(1, Math.min(Number(outstanding), 2 ** 53))) : 1n);
  switch (kind) {
    case "ACK":
      return mkAck(seq);
    case "REJECT":
      return mkReject(seq);
    case "DISPUTE":
      return mkDispute(seq, randAmount().toString());
    case "CREDIT_NOTE":
      return mkCredit(seq, `cr_${seq}_${randInt(0, 1e9)}`, randAmount().toString());
    case "PAYMENT": {
      const roll = rng();
      const amount = outstanding === 0n ? 1n : roll < 0.2 ? outstanding : roll < 0.3 ? outstanding + BigInt(randInt(1, 100)) : randAmount();
      return mkPayment(seq, attemptSeq, amount.toString());
    }
    case "RESOLVE":
      return mkResolve(seq, model.disputed.toString());
    case "VOID":
      return mkVoid(seq);
    case "DEFAULT": {
      const gap = randInt(1, 100000);
      return mkEvt({
        seq,
        type: "DEFAULT",
        actor: ISSUER,
        role: "ISSUER",
        payload: { declaredAfterGraceSeconds: gap },
        recordedAt: accrualStartOf(CLAIM) + gap,
      });
    }
    default:
      return null;
  }
}

function p2ModelEquivalence(): void {
  const HISTORIES = 600;
  let steps = 0;
  let negativeArms = 0;
  let settledCount = 0;
  let defaultedCount = 0;
  let disputedCount = 0;
  let overageCount = 0;
  let foldView: InvoiceFoldView;

  for (let h = 0; h < HISTORIES; h++) {
    const model = new MiniModel(CLAIM);
    const events: FoldableEvent[] = [mkIssue(1)];
    let attemptSeq = 1;

    const seedFold = foldInvoice(CLAIM, events);
    if (!isOk(seedFold)) {
      failures.push("P2 seed fold failed");
      break;
    }
    foldView = seedFold.value;

    const depth = randInt(1, 30);
    for (let d = 0; d < depth; d++) {
      const seq = events.length + 1;
      const evt = generateEvent(model, seq, attemptSeq);
      if (!evt) break;
      if (evt.type === "PAYMENT") attemptSeq++;

      const modelRes = model.step(evt);
      if (!modelRes.ok) {
        // The generator only emits model-valid events; reaching this means a
        // generator/oracle bug — fail loudly.
        failures.push(`P2 generator produced a model-INVALID event (${evt.type} at seq ${seq} in history ${h})`);
        break;
      }

      // The fold MUST accept what the model accepted (the core equivalence).
      let foldRes: FoldResult<InvoiceFoldView>;
      try {
        foldRes = applyEvent(CLAIM, foldView, evt);
      } catch (e) {
        failures.push(`P2 applyEvent THREW on model-valid event ${evt.type} seq ${seq} (history ${h}): ${String(e)}`);
        break;
      }
      if (!isOk(foldRes)) {
        failures.push(`P2 DIVERGENCE: fold rejected a model-valid ${evt.type} at seq ${seq} (history ${h}): ${foldRes.error.detail}`);
        break;
      }
      foldView = foldRes.value;
      steps++;
      events.push(evt);

      // Deep agreement after EVERY step.
      const expected = model.expected();
      const agree =
        foldView.status === expected.status &&
        foldView.paidToDate === expected.paidToDate &&
        foldView.creditedToDate === expected.creditedToDate &&
        foldView.openDisputedAmount === expected.openDisputedAmount &&
        foldView.outstanding === expected.outstanding &&
        foldView.surplus === expected.surplus;
      assert(agree, `P2 fold==model after ${evt.type}@${seq} (history ${h}): fold ${JSON.stringify({ s: foldView.status, p: foldView.paidToDate, c: foldView.creditedToDate, d: foldView.openDisputedAmount, o: foldView.outstanding, x: foldView.surplus })} vs model ${JSON.stringify(expected)}`);
      assert(foldView.seq === events.length, `P2 seq contiguity after ${evt.type}@${seq} (history ${h})`);

      // Money invariants on every reachable view.
      const paid = BigInt(foldView.paidToDate);
      const credited = BigInt(foldView.creditedToDate);
      const face = BigInt(foldView.faceAmount);
      const outstanding = BigInt(foldView.outstanding);
      const disputed = BigInt(foldView.openDisputedAmount);
      assert(outstanding === (face - paid - credited > 0n ? face - paid - credited : 0n), `P2 invariant outstanding == max(0, face - paid - credited) (history ${h})`);
      assert(BigInt(foldView.surplus) === (paid + credited > face ? paid + credited - face : 0n), `P2 invariant surplus == max(0, paid + credited - face) (history ${h})`);
      assert(disputed <= face, `P2 invariant disputed <= face (history ${h})`);
      assert(foldView.status === "SETTLED" ? outstanding === 0n : true, `P2 invariant SETTLED implies outstanding == 0 (history ${h})`);
      assert(foldView.status === "PARTIALLY_PAID" ? paid > 0n && outstanding > 0n : true, `P2 invariant PARTIALLY_PAID implies paid > 0 and outstanding > 0 (history ${h})`);
      if (foldView.status === "SETTLED") settledCount++;
      if (foldView.status === "DEFAULTED") defaultedCount++;
      if (disputed > 0n) disputedCount++;
      if (BigInt(foldView.surplus) > 0n) overageCount++;

      // NEGATIVE ARM: what the model rejects, the fold must reject (typed).
      const enabled = new Set(model.enabledKinds());
      for (const kind of INVOICE_EVENT_TYPES) {
        if (enabled.has(kind)) continue;
        if (kind === "ISSUE") continue; // structural, covered in P3
        const candidate = canonicalVariants(kind, foldView, CLAIM)[0];
        if (!candidate) continue;
        let negRes: FoldResult<InvoiceFoldView>;
        try {
          negRes = applyEvent(CLAIM, foldView, candidate);
        } catch (e) {
          failures.push(`P2 negative arm THREW on ${foldView.status} + ${kind}: ${String(e)}`);
          continue;
        }
        negativeArms++;
        assert(!isOk(negRes), `P2 negative agreement: ${kind} on ${foldView.status} must be rejected (history ${h})`);
      }
    }

    // Full-history replay through the pure entry point == the step-folded view.
    const replay = foldInvoice(CLAIM, events);
    assert(
      isOk(replay) &&
        replay.value.status === foldView.status &&
        replay.value.paidToDate === foldView.paidToDate &&
        replay.value.creditedToDate === foldView.creditedToDate &&
        replay.value.openDisputedAmount === foldView.openDisputedAmount &&
        replay.value.outstanding === foldView.outstanding,
      `P2 full replay == step fold (history ${h})`,
    );
  }

  assert(steps > 3000, `P2 exercised a meaningful step count (got ${steps})`);
  assert(negativeArms > 1000, `P2 exercised a meaningful negative-arm count (got ${negativeArms})`);
  assert(settledCount > 10, `P2 reached SETTLED in generated histories (got ${settledCount})`);
  assert(defaultedCount > 0, `P2 reached DEFAULTED in generated histories (got ${defaultedCount})`);
  assert(disputedCount > 10, `P2 exercised open-dispute views (got ${disputedCount})`);
  assert(overageCount > 0, `P2 exercised the overage/surplus path (got ${overageCount})`);
}

/* ================= P3: PURITY, DETERMINISM, STRUCTURAL INTEGRITY ========= */

function p3Purity(): void {
  // A rich history touching ISSUE/ACK/DISPUTE/RESOLVE/PAYMENT/CREDIT_NOTE —
  // partial payment, supersede, credit-covered dispute, full settlement.
  const valid: FoldableEvent[] = [
    mkIssue(1),
    mkAck(2),
    mkDispute(3, "100000"),
    mkResolve(4, "100000"),
    mkPayment(5, 1, "300000"),
    mkDispute(6, "100000"), // supersedes (one open dispute at a time — replace, never sum)
    mkCredit(7, "cr_1", "100000"), // covers the open dispute -> ledger appends the derived RESOLVE
    mkResolve(8, "100000"), // the derived event (provenance pinned)
    mkPayment(9, 2, "600000"), // settles in full
  ];
  const folded = foldInvoice(CLAIM, valid);
  assert(isOk(folded) && folded.value.status === "SETTLED", "P3 rich history folds to SETTLED");
  assert(isOk(folded) && folded.value.openDisputedAmount === "0", "P3 dispute flag closed after the derived RESOLVE");
  assert(isOk(folded) && folded.value.paidToDate === "900000" && folded.value.creditedToDate === "100000", "P3 principal-only precedence: paid 900000 + credited 100000 = face");

  // Determinism: double fold deep-equal.
  const again = foldInvoice(CLAIM, valid);
  assert(JSON.stringify(folded) === JSON.stringify(again), "P3 deterministic: fold(history) == fold(history)");

  // Purity: inputs are NOT mutated.
  const eventsSnapshot = JSON.stringify(valid);
  const claimSnapshot = JSON.stringify(CLAIM);
  foldInvoice(CLAIM, valid);
  assert(JSON.stringify(valid) === eventsSnapshot, "P3 pure: event inputs unmutated");
  assert(JSON.stringify(CLAIM) === claimSnapshot, "P3 pure: claim input unmutated");

  // Order invariance: shuffled arrival (by seq) folds identically.
  for (let trial = 0; trial < 20; trial++) {
    const shuffled = [...valid];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randInt(0, i);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const res = foldInvoice(CLAIM, shuffled);
    assert(isOk(res) && JSON.stringify(res.value) === JSON.stringify(folded.value), `P3 order-invariant (shuffle trial ${trial})`);
  }

  const mk = (es: FoldableEvent[]) => foldInvoice(CLAIM, es);
  const empty = mk([]);
  assert(!isOk(empty) && codeOf(empty) === "LEDGER_MALFORMED", "P3 empty ledger rejected");
  const gap = mk([mkIssue(1), mkAck(3)]);
  assert(!isOk(gap) && codeOf(gap) === "LEDGER_MALFORMED", "P3 seq gap rejected");
  const dup = mk([mkIssue(1), mkAck(2), mkVoid(2)]);
  assert(!isOk(dup), "P3 duplicate seq rejected");
  const noIssue = mk([mkAck(1)]);
  assert(!isOk(noIssue) && codeOf(noIssue) === "LEDGER_MALFORMED", "P3 ISSUE-not-first rejected");
  const unknownKind = mk([mkIssue(1), { ...mkAck(2), type: "NOTARIZE" as InvoiceEventType }]);
  assert(!isOk(unknownKind) && codeOf(unknownKind) === "LEDGER_MALFORMED", "P3 unknown kind rejected");
  const nonDerivedResolve = mk([mkIssue(1), mkAck(2), { ...mkResolve(3, "1"), derived: false }]);
  assert(!isOk(nonDerivedResolve) && codeOf(nonDerivedResolve) === "LEDGER_MALFORMED", "P3 non-derived RESOLVE rejected (never client-posted)");
  const hashDrift = mk([mkIssue(1), mkAck(2), { ...mkVoid(3), claimHash: `0x${"ff".repeat(32)}` }]);
  assert(!isOk(hashDrift) && codeOf(hashDrift) === "INVOICE_CLAIM_HASH_MISMATCH", "P3 claim-hash drift rejected");
  const wrongParty = mk([mkIssue(1), { ...mkAck(2), actor: ISSUER }]);
  assert(!isOk(wrongParty) && codeOf(wrongParty) === "INVOICE_PARTY_MISMATCH", "P3 role/actor mismatch rejected (countersignatures are role-bound)");
  const dupNonce = mk([mkIssue(1), mkAck(2), mkPayment(3, 1, "1", { nonce: "7000001" }), mkPayment(4, 2, "1", { nonce: "7000001" })]);
  assert(!isOk(dupNonce) && codeOf(dupNonce) === "LEDGER_MALFORMED", "P3 duplicate PAYMENT nonce rejected (R-2, zero exceptions)");
  const dupAttempt = mk([mkIssue(1), mkAck(2), mkPayment(3, 1, "1"), mkPayment(4, 2, "1", { attemptId: "at_1" })]);
  assert(!isOk(dupAttempt), "P3 duplicate attemptId rejected (one settlement receipt per attempt)");
  const crossChain = mk([mkIssue(1), mkPayment(2, 1, "1", { chainId: 999 })]);
  assert(!isOk(crossChain) && codeOf(crossChain) === "LEDGER_MALFORMED", "P3 cross-chain PAYMENT rejected (D-INV-1: settles on its own rail)");
  const zeroAmount = mk([mkIssue(1), mkAck(2), mkPayment(3, 1, "0")]);
  assert(!isOk(zeroAmount) && codeOf(zeroAmount) === "INVOICE_AMOUNT_INVALID", "P3 zero amount rejected (positive integers only)");
  const floatAmount = mk([mkIssue(1), mkAck(2), mkPayment(3, 1, "100.5")]);
  assert(!isOk(floatAmount) && codeOf(floatAmount) === "LEDGER_MALFORMED", "P3 non-integer amount rejected (floats never touch money)");
  const leadingZero = mk([mkIssue(1), mkAck(2), mkPayment(3, 1, "007")]);
  assert(!isOk(leadingZero) && codeOf(leadingZero) === "LEDGER_MALFORMED", "P3 non-canonical (leading-zero) amount rejected");
  const creditOver = mk([mkIssue(1), mkAck(2), mkCredit(3, "cr_x", (FACE + 1n).toString())]);
  assert(!isOk(creditOver) && codeOf(creditOver) === "INVOICE_STATE_INVALID", "P3 credit note above outstanding rejected (principal only)");
  const creditDup = mk([mkIssue(1), mkAck(2), mkCredit(3, "cr_x", "1"), mkCredit(4, "cr_x", "1")]);
  assert(!isOk(creditDup) && codeOf(creditDup) === "INVOICE_STATE_INVALID", "P3 creditId reuse rejected (unique per invoice)");
  const ackAfterAck = mk([mkIssue(1), mkAck(2), mkAck(3)]);
  assert(!isOk(ackAfterAck) && codeOf(ackAfterAck) === "INVOICE_STATE_INVALID", "P3 double ACK rejected");
  const disputeOver = mk([mkIssue(1), mkDispute(2, (FACE + 1n).toString())]);
  assert(!isOk(disputeOver), "P3 dispute above outstanding rejected");
  const voidFromSettled = mk([mkIssue(1), mkAck(2), mkPayment(3, 1, FACE.toString()), mkVoid(4)]);
  assert(!isOk(voidFromSettled) && codeOf(voidFromSettled) === "INVOICE_STATE_INVALID", "P3 VOID from terminal rejected");
  const supersede = mk([mkIssue(1), mkAck(2), mkDispute(3, "500000"), mkDispute(4, "100000")]);
  assert(isOk(supersede) && supersede.value.openDisputedAmount === "100000", "P3 SUPERSEDES never sums (the latest open dispute wins)");

  // Claim structural validation (the ISSUE gate's mechanical layer).
  assert(isOk(validateClaimStructure(CLAIM)), "P3 canonical claim valid");
  const badDue: InvoiceClaimFields = { ...CLAIM, dueAt: CLAIM.issuedAt };
  const badDueRes = validateClaimStructure(badDue);
  assert(!isOk(badDueRes) && badDueRes.error.code === "INVOICE_TERM_INVALID", "P3 dueAt <= issuedAt rejected (two-clocks: unix seconds, never a block number)");
  const badBps = validateClaimStructure({ ...CLAIM, lateFeeBpsPerDay: 10001 });
  assert(!isOk(badBps), "P3 lateFeeBpsPerDay > 10000 rejected (validation guard)");
  const sameParty = validateClaimStructure({ ...CLAIM, debtor: ISSUER });
  assert(!isOk(sameParty), "P3 issuer == debtor rejected");
}

/* ================= P4: THE LOCKED LATE-FEE FORMULA ======================= */

function p4LateFee(): void {
  const c = mkClaim("1000000"); // bps 7, grace 600
  const start = accrualStartOf(c);

  // Boundaries: accrual starts strictly AFTER dueAt + grace; whole-day flooring.
  assert(lateFeeAccrued(c, 1000000n, 0n, start) === 0n, "P4 fee 0 at exactly dueAt + grace (0 whole days elapsed)");
  assert(lateFeeAccrued(c, 1000000n, 0n, start + 86399) === 0n, "P4 fee 0 before the first whole day (floor)");
  assert(lateFeeAccrued(c, 1000000n, 0n, start + 86400) === 700n, "P4 fee = floor(face x bps / 10000) after 1 whole day");
  assert(lateFeeAccrued(c, 999999n, 0n, start + 86400) === 699n, "P4 floor: floor(999999 x 7 / 10000) = 699");
  assert(lateFeeAccrued(c, 999999n, 0n, start + 3 * 86400) === 2099n, "P4 3 days: floor(999999 x 7 x 3 / 10000) = 2099");
  assert(lateFeeAccrued(c, 600000n, 0n, start + 86400) === 420n, "P4 fee on the outstanding remainder (after a partial payment)");
  assert(lateFeeAccrued(c, 600000n, 150000n, start + 86400) === 315n, "P4 disputed carve-out: floor((outstanding - disputed) x bps / 10000)");
  assert(lateFeeAccrued(c, 600000n, 600000n, start + 86400) === 0n, "P4 fully-disputed remainder accrues nothing");
  assert(lateFeeAccrued(c, 600000n, 999999n, start + 86400) === 0n, "P4 undisputed base never goes negative");
  assert(lateFeeAccrued(mkClaim("1000000", 0), 1000000n, 0n, start + 5 * 86400) === 0n, "P4 bps = 0 accrues nothing");
  assert(lateFeeAccrued(mkClaim("1000000", 10000), 777n, 0n, start + 2 * 86400) === 1554n, "P4 bps ceiling 10000 (=100%/day): 777 x 2");
  assert(lateFeeAccrued(c, 1000000n, 0n, start - 1) === 0n, "P4 fee 0 before accrual start");
  assert(lateFeeAccrued(c, 1000000n, 0n, c.dueAt) === 0n, "P4 fee 0 at dueAt exactly (grace governs)");

  // Fees never consume payments: computing the receivable NEVER moves money.
  const events = [mkIssue(1), mkAck(2)];
  const rec0 = computeReceivable(c, events, start + 3 * 86400);
  const rec1 = computeReceivable(c, events, start + 5 * 86400);
  assert(isOk(rec0) && isOk(rec1), "P4 receivables compute");
  if (isOk(rec0) && isOk(rec1)) {
    assert(rec0.value.paidToDate === "0" && rec1.value.paidToDate === "0", "P4 fee computation leaves payments untouched");
    assert(rec0.value.outstanding === "1000000" && rec1.value.outstanding === "1000000", "P4 fee NEVER increases outstanding (non-compounding, never a balance)");
    assert(BigInt(rec1.value.lateFeeAccrued) > BigInt(rec0.value.lateFeeAccrued), "P4 fee grows only with whole days (read-time)");
    assert(rec0.value.lateFeeAccrued === "2100" && rec1.value.lateFeeAccrued === "3500", "P4 exact read-time amounts (3d = 2100, 5d = 3500 on 1_000_000 @ 7 bps)");
  }

  // Overdue truth table + the fee-on-terminal carve-out.
  const views = [
    computeReceivable(c, [mkIssue(1)], start + 2 * 86400),
    computeReceivable(c, [mkIssue(1), mkAck(2)], start + 2 * 86400),
    computeReceivable(c, [mkIssue(1), mkAck(2), mkPayment(3, 1, "400000")], start + 2 * 86400),
    computeReceivable(c, [mkIssue(1), mkAck(2), mkPayment(3, 1, FACE.toString())], start + 2 * 86400),
    computeReceivable(c, [mkIssue(1), mkReject(2)], start + 2 * 86400),
    computeReceivable(c, [mkIssue(1), mkAck(2), mkVoid(3)], start + 2 * 86400),
    computeReceivable(c, [mkIssue(1), mkAck(2), mkDefault(3)], start + 2 * 86400),
  ];
  assert(views.every((r) => isOk(r)), "P4 all truth-table fixtures fold");
  if (views.every((r) => isOk(r))) {
    const [issued, acked, partial, settled, rejected, voided, defaulted] = views.map((r) => (r as { ok: true; value: { status: InvoiceStatus; overdue: boolean; lateFeeAccrued: string } }).value);
    assert(issued.overdue && acked.overdue && partial.overdue, "P4 overdue TRUE for live states past due with outstanding > 0");
    assert(!settled.overdue && !rejected.overdue && !voided.overdue && !defaulted.overdue, "P4 overdue FALSE for every terminal state (overdue is an orthogonal flag, not a state)");
    assert(settled.lateFeeAccrued === "0", "P4 SETTLED accrues nothing (zero base)");
    assert(rejected.lateFeeAccrued === "0" && voided.lateFeeAccrued === "0", "P4 REJECTED/VOIDED accrue NOTHING (withdrawn/refused claims are not live debt)");
    // ROUND-13 (H) FREEZE: the fixture's DEFAULT was declared 3600s past the
    // accrual start (no whole day elapsed) — the frozen fee is 0 at any later
    // read; the clock does NOT keep growing.
    assert(defaulted.lateFeeAccrued === "0", "P4 DEFAULTED fee FROZEN at the DEFAULT declaration (3600s gap = 0 whole days; round-13 G-3 — no accrual growth after the terminal)");

    // The freeze EXACT: a DEFAULT declared after 3 whole days, read much later
    // — the fee equals the 3-day fee FOREVER (min(now, T_default) pins it).
    const c3 = mkClaim("1000000");
    const start3 = accrualStartOf(c3);
    const d3 = mkDefault(3, 3 * 86400, c3); // recordedAt = start + 3 days
    const frozen3 = computeReceivable(c3, [mkIssue(1), mkAck(2), d3], start3 + 10 * 86400);
    const frozen3Later = computeReceivable(c3, [mkIssue(1), mkAck(2), d3], start3 + 100 * 86400);
    assert(isOk(frozen3) && isOk(frozen3Later), "P4 freeze fixtures fold");
    if (isOk(frozen3) && isOk(frozen3Later)) {
      const fee3 = ((1000000n * 7n * 3n) / 10000n).toString(); // floor(1_000_000 x 7 x 3 / 10_000)
      assert(frozen3.value.lateFeeAccrued === fee3, `P4 DEFAULT freeze == the 3-day fee at declaration (${frozen3.value.lateFeeAccrued} == ${fee3})`);
      assert(frozen3Later.value.lateFeeAccrued === fee3, "P4 DEFAULT freeze HOLDS at any later read (two dashboards agree — round-13 G-3)");
    }

    // The freeze BASE stays live: a post-DEFAULT payment shrinks the fee (the
    // base is the undisputed remainder), the clock never grows back.
    const dPay = mkPayment(4, 11, "400000"); // debtR distinct attemptId/nonce, after DEFAULT
    const frozenAfterPay = computeReceivable(c3, [mkIssue(1), mkAck(2), d3, dPay], start3 + 10 * 86400);
    assert(isOk(frozenAfterPay), "P4 post-DEFAULT payment folds (absorbing terminal)");
    if (isOk(frozenAfterPay)) {
      const feeAfter = ((600000n * 7n * 3n) / 10000n).toString(); // base shrank to 600_000, clock stays at 3 days
      assert(frozenAfterPay.value.lateFeeAccrued === feeAfter, `P4 post-DEFAULT payment shrinks the FROZEN fee's base (${frozenAfterPay.value.lateFeeAccrued} == ${feeAfter})`);
    }
  }
}

/* =============== run ===================================================== */

function main(): void {
  evCounter = 0;
  p0NoUnreachableStates();
  p1Totality();
  p2ModelEquivalence();
  p3Purity();
  p4LateFee();

  if (failures.length > 0) {
    console.error(`\n✗ invoice:fold-property — ${failures.length} FAILED, ${passed} passed (seed ${SEED}):\n`);
    for (const f of failures.slice(0, 40)) console.error(`  ✗ ${f}`);
    if (failures.length > 40) console.error(`  … and ${failures.length - 40} more`);
    process.exit(1);
  }
  console.log(`✓ invoice:fold-property — ${passed}/${passed} property assertions PASS (seed ${SEED}, deterministic)`);
  console.log(`  P0 no-unreachable-states: closure over the REAL fold == exactly the 7 declared statuses; terminals absorbing`);
  console.log(`  P1 totality: 7 states x 9 kinds x payload variants — Result-only, never throws`);
  console.log(`  P2 model equivalence: independent mini-model oracle over seeded random histories + negative arms`);
  console.log(`  P3 purity: deterministic, input-immutant, order-invariant, structurally total`);
  console.log(`  P4 late fee: locked formula exact (floor, whole days, disputed carve-out, supersede, terminal carve-out)`);
}

main();
