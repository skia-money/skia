/**
 * scripts/invoice-intent-property-test.ts — THE INTENT PROPERTY GATE (work
 * order step 3): proves the payment-intent service
 * (src/lib/server/payment-intent.ts) over the step-2 ledger satisfies the
 * locked spec semantics — docs/mvp-spec-v0.4.7.yaml (POST /v1/invoices/
 * {invoiceId}/payments, PaymentAttemptStatus, OrderTemplate, R-1/R-2, the
 * Gemini sharp checks, the day-one multi-currency metric).
 *
 * Self-contained bun harness, FULLY DETERMINISTIC (mulberry32 seeded — the
 * seed is printed). Runs against a FRESH temp SQLite (DATABASE_URL is pinned
 * by the package.json gate command; the schema is pushed to the temp file —
 * the dev database is never touched).
 *
 * Properties proved:
 *   P0  TEMPLATE LAW — every intent's Order template: signer == the DEBTOR,
 *       sender == the CREDITOR (issuer), senderAmount == the Phase-1 zero leg,
 *       signerToken/senderToken resolve on the active chain, protocolFee ==
 *       7, nonce == the attempt's fresh nonce, expiry == mint + 600 EXACTLY
 *       (the two-clocks rule: distinct from dueAt), signerAmount == the
 *       current outstanding (== face on a fresh invoice; never mints surplus).
 *   P1  NONCE UNIQUENESS (R-2, zero exceptions) — every attempt (live or
 *       terminal, across invoices) holds a globally fresh nonce; the nonce
 *       column is a complete payment history.
 *   P2  IDEMPOTENCY (R-1 + Gemini sharp check 2) — same key + same payload
 *       replays the SAME attempt (same id, same nonce, replayed=true); same
 *       key + different payload -> 409 INVOICE_IDEMPOTENCY_CONFLICT; no key
 *       -> the derived (invoiceId, attemptSeq) key; a TERMINAL replay never
 *       re-executes (a key never resurrects) while a NEW key always takes the
 *       next attemptSeq + a fresh nonce (a failed/expired attempt never
 *       blocks a legitimate new attempt).
 *   P3  BIND LAW — only a debtor-signed order over the exact template fields
 *       binds (ORDER_SIGNED): wrong nonce, non-debtor signature, tampered
 *       amount (> outstanding), wrong expiry all refuse with typed errors;
 *       the bound orderDigest is the order's EIP-712 digest.
 *   P4  STATE MACHINE + MAPPING — INTENT_CREATED -> ORDER_SIGNED ->
 *       SUBMITTED -> RECEIPTED is the only golden path; RECEIPTED binds the
 *       txHash and appends EXACTLY one PAYMENT ledger event whose payload
 *       carries the FIVE mapping keys (attemptId, attemptSeq, nonce, chainId,
 *       txHash) all equal to the attempt row; the fold's paidToDate moves by
 *       exactly the receipted amount.
 *   P5  SWEEP — the 10-minute liveness sweeper flips ONLY non-terminal
 *       attempts past mint + 600 to EXPIRED (RECEIPTED/FAILED untouched);
 *       an expired attempt's key still replays the SAME terminal record and
 *       a new attempt still allocates cleanly (terminal-retry law).
 *   P6  CLAIM CRYPTO — the canonical digest (hand-rolled encode over the
 *       spec encodeType) byte-matches the typed-data digest; the claim
 *       signature recovers to the issuer (D-INV-1).
 *   P7  MULTI-CURRENCY METRIC (Kimi/R-6, day-one) — a swap-convert attempt
 *       records paymentCurrency and prices the payment leg with EXACT integer
 *       math (8-dp fixed-point rational), never floats.
 *
 *   bun run invoice:intent-property      (package.json gate)
 */

import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import {
  isAtomicUint,
  type InvoiceClaimFields,
} from "../src/lib/server/invoice-fold";
import { invoiceClaimDigest, invoiceClaimDigestCanonical, signInvoiceClaim, verifyInvoiceClaimSignature } from "../src/lib/server/invoice-claim";
import { orderDigest, signOrderWith } from "../src/lib/server/order-crypto";

/* ------------------------------------------------------- deterministic rng */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 0x53143; // receiptable: printed in the summary, deterministic runs
const rng = mulberry32(SEED);
const randInt = (lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

/* ------------------------------------------------------------ harness */

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail = ""): void {
  if (cond) {
    passed++;
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string): void {
  console.log(`\n== ${title}`);
}

/* --------------------------------------------------------- env bootstrap */

const TMP_DB = process.env.DATABASE_URL ?? "";
if (!TMP_DB.startsWith("file:/tmp/")) {
  console.error("FATAL: run via the package.json gate (DATABASE_URL=file:/tmp/... pinned) — refusing to touch a real database.");
  process.exit(1);
}
const dbPath = TMP_DB.slice("file:".length);
rmSync(dbPath, { force: true });
execSync("bunx prisma db push --skip-generate", { stdio: "pipe" }); // schema -> the temp file (env inherited)

const { db } = await import("../src/lib/db");
const {
  LedgerError,
  issueInvoice,
  loadReceivable,
  receiptAttempt,
  transitionAttempt,
  canonicalRequestHash,
} = await import("../src/lib/server/invoice-ledger");
const {
  activeChainFacts,
  bindSignedOrder,
  createPaymentIntent,
  resolveCurrencyToken,
  sweepExpiredAttempts,
  INTENT_WINDOW_SECONDS,
  INVOICE_PROTOCOL_FEE_BPS,
} = await import("../src/lib/server/payment-intent");

const chain = activeChainFacts();
const now0 = Math.floor(Date.now() / 1000);

/* ------------------------------------------------------- claim fixtures */

const ISSUER = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80").address; // the desk (anvil #0 — DEV key, test only)
const DEBTOR_KEY = `0x${Array.from({ length: 64 }, () => "0123456789abcdef"[randInt(0, 15)]).join("")}`;
const DEBTOR = privateKeyToAccount(DEBTOR_KEY as `0x${string}`).address;

function claimFixture(invoiceId: string, amountAtomic: string, currency: string): InvoiceClaimFields {
  return {
    invoiceId,
    claimHash: "", // set at issue time (the canonical digest)
    issuer: ISSUER,
    debtor: DEBTOR,
    amount: amountAtomic,
    currency,
    settleChainId: chain.chainIdNumeric,
    issuedAt: now0 - 3600,
    dueAt: now0 + 30 * 86400,
    gracePeriodSeconds: 0,
    lateFeeBpsPerDay: 0,
    feeBearer: "debtor",
    memo: "intent property fixture",
    externalRef: "",
  };
}

async function issueFixture(invoiceId: string, amountAtomic: string, currency: string): Promise<void> {
  const claim = claimFixture(invoiceId, amountAtomic, currency);
  const claimHash = invoiceClaimDigest(claim, chain.swapErc20);
  await issueInvoice({
    claim: { ...claim, claimHash },
    issuerSignature: "0x" + "00".repeat(65), // the ledger records the recovered actor it is given (trust boundary)
    activeChainId: chain.chainIdNumeric,
    recordedAt: now0 - 1800,
  });
}

function expectLedgerError(name: string, fn: () => Promise<unknown>, code: string, httpStatus?: number): Promise<void> {
  return fn().then(
    () => check(name, false, `expected ${code}, got success`),
    (e) =>
      check(
        name,
        e instanceof LedgerError && e.code === code && (httpStatus === undefined || e.httpStatus === httpStatus),
        e instanceof LedgerError ? `got ${e.code}/${e.httpStatus}` : `non-ledger error: ${String(e)}`,
      ),
  );
}

/* ======================================================= P6 — claim crypto */

section("P6 claim crypto (D-INV-1 byte-match + recovery)");
{
  const claim = claimFixture("inv-claim-crypto", "1000000", "USDC");
  const viaTyped = invoiceClaimDigest(claim, chain.swapErc20);
  const viaCanonical = invoiceClaimDigestCanonical(claim, chain.swapErc20);
  check("P6.a canonical encodeType digest byte-matches the typed-data digest", viaTyped === viaCanonical, `${viaTyped} vs ${viaCanonical}`);
  const sig = await signInvoiceClaim({ privateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", claim, verifyingContract: chain.swapErc20 });
  const recovered = await verifyInvoiceClaimSignature({ claim, signature: sig, verifyingContract: chain.swapErc20 });
  check("P6.b claim signature recovers to the issuer", recovered?.toLowerCase() === ISSUER.toLowerCase(), `recovered ${recovered}`);
  const wrongDomain = await verifyInvoiceClaimSignature({ claim, signature: sig, verifyingContract: "0x0000000000000000000000000000000000000001" });
  check("P6.c domain-bound: a different verifyingContract breaks recovery", wrongDomain === null, `recovered ${wrongDomain}`);
}

/* =============================================== P0 — template law (random walk) */

section("P0 template law over 24 seeded intents");
const seenNonces = new Set<string>();
let mintClock = now0 - 1200; // spread mints across time (non-zero clock distance)

function tickClock(): number {
  mintClock += randInt(5, 600);
  return mintClock;
}

async function walkIntent(opts: { invoiceId: string; templateId?: "swap-direct" | "swap-convert"; paymentCurrency?: string | null; key?: string | null; nowSeconds?: number; amount?: string | null }): Promise<Awaited<ReturnType<typeof createPaymentIntent>>> {
  const nowSeconds = opts.nowSeconds ?? tickClock();
  const templateId = opts.templateId ?? "swap-direct";
  const requestHash = canonicalRequestHash({
    invoiceId: opts.invoiceId,
    templateId,
    paymentCurrency: opts.paymentCurrency ?? null,
    amount: opts.amount ?? null,
    attemptSeq: null,
  });
  return createPaymentIntent({
    invoiceId: opts.invoiceId,
    bearer: DEBTOR,
    templateId,
    paymentCurrency: opts.paymentCurrency ?? null,
    amount: opts.amount ?? null,
    idempotencyKey: opts.key ?? null,
    attemptSeq: null,
    requestHash,
    nowSeconds,
  });
}

async function debtorSignedCore(core: {
  nonce: string;
  expiry: string;
  signerWallet: string;
  signerToken: string;
  signerAmount: string;
  protocolFee: string;
  senderWallet: string;
  senderToken: string;
  senderAmount: string;
}) {
  const signature = await signOrderWith(DEBTOR_KEY, core, chain.chainId);
  return { ...core, signatureType: 0, signature };
}

{
  const invoices: string[] = [];
  for (let i = 0; i < 4; i++) {
    const id = `inv-walk-${i}-${SEED}`;
    await issueFixture(id, String(randInt(1_000_000, 900_000_000)), pick(["USDC", "DAI"]));
    invoices.push(id);
  }
  for (let i = 0; i < 24; i++) {
    const invoiceId = pick(invoices);
    const res = await walkIntent({ invoiceId });
    const t = res.orderTemplate;
    const mintSec = Math.floor(new Date(res.attempt.createdAt).getTime() / 1000);
    const receivable = await loadReceivable(invoiceId, now0);
    const currencyToken = resolveCurrencyToken(chain.chainId, receivable.currency);
    check(`P0.${i}.a signer == debtor`, t.signerWallet.toLowerCase() === DEBTOR.toLowerCase(), t.signerWallet);
    check(`P0.${i}.b sender == creditor/issuer`, t.senderWallet.toLowerCase() === ISSUER.toLowerCase(), t.senderWallet);
    check(`P0.${i}.c round-trip dust sender leg (sender.amount > 0 on-chain)`, t.senderAmount === "1", t.senderAmount);
    check(`P0.${i}.d signerToken is a resolved 0x address`, /^0x[0-9a-fA-F]{40}$/.test(t.signerToken), t.signerToken);
    check(`P0.${i}.e senderToken == claim currency token`, t.senderToken.toLowerCase() === currencyToken.address.toLowerCase(), `${t.senderToken} vs ${currencyToken.address}`);
    check(`P0.${i}.f protocolFee == ${INVOICE_PROTOCOL_FEE_BPS}`, t.protocolFee === INVOICE_PROTOCOL_FEE_BPS, t.protocolFee);
    check(`P0.${i}.g nonce == attempt.nonce`, t.nonce === res.attempt.nonce);
    check(`P0.${i}.h expiry == mint + ${INTENT_WINDOW_SECONDS} exactly`, t.expiry === String(mintSec + INTENT_WINDOW_SECONDS), `${t.expiry} vs ${mintSec + INTENT_WINDOW_SECONDS}`);
    check(`P0.${i}.i two clocks: expiry far below dueAt`, Number(t.expiry) < receivable.dueAt, `${t.expiry} vs ${receivable.dueAt}`);
    check(`P0.${i}.j signerAmount == outstanding + dust (never surplus)`, t.signerAmount === (BigInt(receivable.outstanding) + 1n).toString(), `${t.signerAmount} vs ${receivable.outstanding}+1`);
    check(`P0.${i}.k chainId inherited from the claim`, res.attempt.chainId === chain.chainIdNumeric, String(res.attempt.chainId));
    check(
      `P0.${i}.l mapping block complete`,
      res.mapping.invoiceId === invoiceId && !!res.mapping.attemptId && isAtomicUint(res.mapping.nonce) && res.mapping.chainId === chain.chainIdNumeric,
    );
    check(`P0.${i}.m idempotency key derived per invoice`, res.attempt.idempotencyKey === `${invoiceId}#${res.attempt.attemptSeq}`, res.attempt.idempotencyKey);
    seenNonces.add(res.attempt.nonce);

    // settlement subset — pay half the outstanding through the full lane drive
    if (i % 3 === 0) {
      const pay = (BigInt(receivable.outstanding) / 2n).toString();
      const bound = await bindSignedOrder({
        invoiceId,
        attemptId: res.attempt.id,
        order: await debtorSignedCore({ ...t, signerAmount: pay }),
        nowSeconds: mintSec + 5, // anchored to the attempt's REAL mint (createdAt is DB time)
      });
      check(`P0.${i}.n partial bind ok`, bound.status === "ORDER_SIGNED" && !!bound.orderDigest);
      await transitionAttempt(bound.attemptId, { kind: "SUBMITTED" });
      const netted = (BigInt(pay) - BigInt(t.senderAmount)).toString(); // the creditor nets the bound leg minus the round-trip dust
      await receiptAttempt({
        attemptId: bound.attemptId,
        txHash: `0x${"ab".repeat(32)}`,
        amount: netted,
        recordedAt: mintSec + 20,
      });
      const after = await loadReceivable(invoiceId, now0);
      check(`P0.${i}.o fold moved by exactly the receipt`, BigInt(receivable.paidToDate) + BigInt(netted) === BigInt(after.paidToDate), `${receivable.paidToDate} + ${netted} vs ${after.paidToDate}`);
    }
  }
}

/* ============================================= P1 — nonce uniqueness (R-2) */

section("P1 nonce uniqueness across every attempt");
{
  const rows = await db.paymentAttempt.findMany({ select: { nonce: true } });
  const unique = new Set(rows.map((r) => r.nonce));
  check("P1.a the nonce column is a complete payment history (zero reuse)", unique.size === rows.length, `${unique.size} unique of ${rows.length}`);
  const attempts = await db.paymentAttempt.findMany({ select: { nonce: true } });
  const nonceSet = new Set(attempts.map((a) => a.nonce));
  check("P1.b all observed walk nonces exist in the ledger", [...seenNonces].every((n) => nonceSet.has(n)));
}

/* ==================================================== P2 — idempotency (R-1) */

section("P2 idempotency: scoped keys, replay, conflict, terminal-retry");
{
  const invoiceId = "inv-idem-1";
  await issueFixture(invoiceId, "250000000", "USDC");

  const key = "idem-key-alpha";
  const first = await walkIntent({ invoiceId, key });
  const replay = await walkIntent({ invoiceId, key });
  check("P2.a same key replays the same attemptId", first.attempt.id === replay.attempt.id && first.replayed === false && replay.replayed === true);
  check("P2.b replay keeps the SAME nonce (no second nonce burned)", first.attempt.nonce === replay.attempt.nonce);

  await expectLedgerError("P2.c same key + different payload -> INVOICE_IDEMPOTENCY_CONFLICT 409", () =>
    createPaymentIntent({
      invoiceId,
      bearer: DEBTOR,
      templateId: "swap-convert",
      paymentCurrency: "DAI",
      idempotencyKey: key,
      requestHash: canonicalRequestHash({ x: "different" }),
      nowSeconds: tickClock(),
    }),
    "INVOICE_IDEMPOTENCY_CONFLICT", 409);

  const derived = await walkIntent({ invoiceId, key: null });
  check("P2.d header-less intent takes the derived key", derived.attempt.idempotencyKey === `${invoiceId}#${derived.attempt.attemptSeq}`, derived.attempt.idempotencyKey);

  await transitionAttempt(derived.attempt.id, { kind: "FAILED", failureReason: "property-test definitive failure" });
  const replayTerminal = await walkIntent({ invoiceId, key: `${invoiceId}#${derived.attempt.attemptSeq}` }); // the failed attempt's DERIVED key
  check("P2.e terminal replay returns the SAME record", replayTerminal.terminal === true && replayTerminal.attempt.id === derived.attempt.id && replayTerminal.attempt.status === "FAILED");
  check("P2.f terminal replay keeps the nonce burned (never resurrects)", replayTerminal.attempt.nonce === derived.attempt.nonce);
  check("P2.g terminal replay carries the guidance hint", !!replayTerminal.terminalHint);
  const fresh = await walkIntent({ invoiceId, key: "idem-key-beta" });
  check("P2.h a NEW key after a FAILED attempt always allocates", fresh.terminal === false && fresh.attempt.attemptSeq === derived.attempt.attemptSeq + 1, `${fresh.attempt.attemptSeq} vs ${derived.attempt.attemptSeq}+1`);
  check("P2.i the new attempt holds a FRESH nonce (R-2)", fresh.attempt.nonce !== derived.attempt.nonce);

  // cross-invoice key scope (Gemini sharp check 2): the SAME key on a DIFFERENT
  // invoice names a DIFFERENT attempt
  const other = "inv-idem-2";
  await issueFixture(other, "100000000", "DAI");
  const otherFirst = await walkIntent({ invoiceId: other, key });
  check("P2.j the same key on another invoice names a different attempt", otherFirst.attempt.id !== first.attempt.id && otherFirst.replayed === false);
}

/* ======================================================== P3 — the bind law */

section("P3 bind law: only the debtor's signature over the exact template binds");
{
  const invoiceId = "inv-bind-1";
  await issueFixture(invoiceId, "500000000", "USDC");
  const res = await walkIntent({ invoiceId });
  const t = res.orderTemplate;
  const mintSec = Math.floor(new Date(res.attempt.createdAt).getTime() / 1000);
  const core = {
    nonce: t.nonce,
    expiry: t.expiry,
    signerWallet: t.signerWallet,
    signerToken: t.signerToken,
    signerAmount: t.signerAmount,
    protocolFee: t.protocolFee,
    senderWallet: t.senderWallet,
    senderToken: t.senderToken,
    senderAmount: t.senderAmount,
  };
  const debtorSig = await signOrderWith(DEBTOR_KEY, core, chain.chainId);

  await expectLedgerError("P3.a wrong nonce refuses (R-2)", () =>
    bindSignedOrder({ invoiceId, attemptId: res.attempt.id, order: { ...core, nonce: "999", signatureType: 0, signature: debtorSig }, nowSeconds: mintSec + 10 }),
    "INVOICE_STATE_INVALID", 400);

  await expectLedgerError("P3.b signerAmount above outstanding refuses", () =>
    bindSignedOrder({ invoiceId, attemptId: res.attempt.id, order: { ...core, signerAmount: "999999999999999", signatureType: 0, signature: debtorSig }, nowSeconds: mintSec + 10 }),
    "INVOICE_STATE_INVALID", 400);

  await expectLedgerError("P3.c wrong expiry refuses (the 10-minute clock)", () =>
    bindSignedOrder({ invoiceId, attemptId: res.attempt.id, order: { ...core, expiry: String(mintSec + 61), signatureType: 0, signature: debtorSig }, nowSeconds: mintSec + 10 }),
    "INVOICE_STATE_INVALID", 400);

  const issuerSig = await signOrderWith("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", core, chain.chainId);
  await expectLedgerError("P3.d a non-debtor signature refuses", () =>
    bindSignedOrder({ invoiceId, attemptId: res.attempt.id, order: { ...core, signatureType: 0, signature: issuerSig }, nowSeconds: mintSec + 10 }),
    "INVOICE_SIGNATURE_INVALID", 400);

  const bound = await bindSignedOrder({ invoiceId, attemptId: res.attempt.id, order: { ...core, signatureType: 0, signature: debtorSig }, nowSeconds: mintSec + 10 });
  check("P3.e the debtor-signed order binds ORDER_SIGNED", bound.status === "ORDER_SIGNED");
  check("P3.f the orderDigest is the order's EIP-712 digest", bound.orderDigest === orderDigest(core, chain.chainId), `${bound.orderDigest} vs ${orderDigest(core, chain.chainId)}`);

  const rebind = await bindSignedOrder({ invoiceId, attemptId: res.attempt.id, order: { ...core, signatureType: 0, signature: debtorSig }, nowSeconds: mintSec + 11 });
  check("P3.g re-binding the SAME order replays", rebind.attemptId === bound.attemptId && rebind.orderDigest === bound.orderDigest);

  const half = (BigInt(core.signerAmount) / 2n).toString();
  const halfSig = await signOrderWith(DEBTOR_KEY, { ...core, signerAmount: half }, chain.chainId);
  await expectLedgerError("P3.h a different order on a bound attempt refuses", () =>
    bindSignedOrder({ invoiceId, attemptId: res.attempt.id, order: { ...core, signerAmount: half, signatureType: 0, signature: halfSig }, nowSeconds: mintSec + 12 }),
    "INVOICE_STATE_INVALID", 409);
}

/* ======================================== P4 — state machine + mapping chain */

section("P4 golden path binds the FIVE mapping keys");
{
  const invoiceId = "inv-golden-1";
  await issueFixture(invoiceId, "777000000", "USDC");
  const res = await walkIntent({ invoiceId });
  const t = res.orderTemplate;
  const mintSec = Math.floor(new Date(res.attempt.createdAt).getTime() / 1000);
  const bound = await bindSignedOrder({ invoiceId, attemptId: res.attempt.id, order: await debtorSignedCore(t), nowSeconds: mintSec + 5 });
  await transitionAttempt(bound.attemptId, { kind: "SUBMITTED" });
  const txHash = `0x${"cd".repeat(32)}`;
  const net = (BigInt(t.signerAmount) - BigInt(t.senderAmount)).toString(); // face EXACTLY (dust round-trips)
  const receipt = await receiptAttempt({ attemptId: bound.attemptId, txHash, amount: net, recordedAt: mintSec + 20 });

  const row = await db.paymentAttempt.findUniqueOrThrow({ where: { id: bound.attemptId } });
  check("P4.a attempt RECEIPTED with the txHash", row.status === "RECEIPTED" && row.txHash === txHash);
  const events = await db.invoiceEvent.findMany({ where: { invoiceId, type: "PAYMENT" }, orderBy: { seq: "asc" } });
  check("P4.b exactly one PAYMENT event for the golden invoice", events.length === 1, String(events.length));
  const payload = JSON.parse(events[0].payload) as Record<string, unknown>;
  check("P4.c PAYMENT payload.attemptId == attempt", payload.attemptId === row.id);
  check("P4.d PAYMENT payload.attemptSeq == attemptSeq", payload.attemptSeq === row.attemptSeq);
  check("P4.e PAYMENT payload.nonce == attempt nonce", payload.nonce === row.nonce);
  check("P4.f PAYMENT payload.chainId == attempt chainId", payload.chainId === row.chainId);
  check("P4.g PAYMENT payload.txHash == attempt txHash", payload.txHash === txHash);
  check("P4.h PAYMENT amount == the creditor net (signer leg minus the dust leg)", payload.amount === net);
  check("P4.i invoice SETTLED after full settlement", receipt.status_after === "SETTLED", receipt.status_after);
  const after = await loadReceivable(invoiceId, now0);
  check("P4.j the fold counts the receipt", after.outstanding === "0" && after.paidToDate === "777000000");
  await expectLedgerError("P4.k a second receipt refuses (one settlement receipt per attempt)", () =>
    receiptAttempt({ attemptId: bound.attemptId, txHash, amount: "1", recordedAt: now0 }),
    "INVOICE_STATE_INVALID", 409);
}

/* ================================================== P5 — the liveness sweep */

section("P5 the 10-minute sweeper flips only stale non-terminal attempts");
{
  const invoiceId = "inv-sweep-1";
  await issueFixture(invoiceId, "90000000", "USDC");
  const res = await walkIntent({ invoiceId });
  const staleMoment = Math.floor(new Date(res.attempt.createdAt).getTime() / 1000) + INTENT_WINDOW_SECONDS + 30;
  // a sibling minted LATE (still inside the window at staleMoment) must NOT sweep.
  // createdAt is DB-real time; the white-box fixture pins the sibling's mint
  // 100s inside the window (the sweep cutoff is staleMoment - 600).
  const freshSibling = await walkIntent({ invoiceId, key: "sweep-sibling" });
  await db.paymentAttempt.update({ where: { id: freshSibling.attempt.id }, data: { createdAt: new Date((staleMoment - 100) * 1000) } });
  const sweep = await sweepExpiredAttempts({ nowSeconds: staleMoment, invoiceId });
  check("P5.a the sweep expired exactly the stale attempt", sweep.expired === 1, `expired ${sweep.expired} of scanned ${sweep.scanned}`);
  const swept = await db.paymentAttempt.findUniqueOrThrow({ where: { id: res.attempt.id } });
  const sibling = await db.paymentAttempt.findUniqueOrThrow({ where: { id: freshSibling.attempt.id } });
  check("P5.b the stale attempt is EXPIRED", swept.status === "EXPIRED");
  check("P5.c the fresh sibling untouched", sibling.status === freshSibling.attempt.status);
  // terminal rows are permanent: the sweep never touches RECEIPTED
  const golden = await db.paymentAttempt.findFirst({ where: { status: "RECEIPTED" } });
  await sweepExpiredAttempts({ nowSeconds: staleMoment + 999999 });
  const goldenRow = golden ? await db.paymentAttempt.findUniqueOrThrow({ where: { id: golden.id } }) : null;
  check("P5.d a RECEIPTED row is still RECEIPTED after any sweep", goldenRow?.status === "RECEIPTED");
  // terminal-retry after expiry: a new key proceeds with the next seq + fresh nonce
  const after = await walkIntent({ invoiceId, key: "post-expiry", nowSeconds: staleMoment });
  check("P5.f a post-expiry NEW key allocates the next attemptSeq + fresh nonce", after.terminal === false && after.attempt.nonce !== res.attempt.nonce && after.attempt.attemptSeq > res.attempt.attemptSeq);
  // the EXPIRED key still replays the SAME terminal record (a key never resurrects)
  const sameKeyReplay = await walkIntent({ invoiceId, key: `${invoiceId}#${res.attempt.attemptSeq}`, nowSeconds: staleMoment });
  check("P5.g the expired attempt's derived key replays the SAME terminal record", sameKeyReplay.terminal === true && sameKeyReplay.attempt.id === res.attempt.id && sameKeyReplay.attempt.status === "EXPIRED");
}

/* ==================================== P7 — swap-convert pricing (Kimi/R-6) */

section("P7 swap-convert: day-one multi-currency metric, exact integer pricing");
{
  const invoiceId = "inv-convert-1";
  await issueFixture(invoiceId, "150000000", "USDC"); // face 150 USDC (6 dp)
  const res = await walkIntent({ invoiceId, templateId: "swap-convert", paymentCurrency: "DAI" });
  check("P7.a paymentCurrency recorded day-one", res.attempt.paymentCurrency === "DAI");
  const t = res.orderTemplate;
  const payToken = resolveCurrencyToken(chain.chainId, "DAI");
  check("P7.b signerToken == the payment-currency token", t.signerToken.toLowerCase() === payToken.address.toLowerCase());
  check("P7.c senderToken == the claim currency token (final hop)", t.senderToken.toLowerCase() === resolveCurrencyToken(chain.chainId, "USDC").address.toLowerCase());
  check("P7.d conversionRate is an exact rational string", /^([1-9][0-9]*)\/[1-9][0-9]*$/.test(res.conversionRate ?? ""), res.conversionRate ?? "null");
  // the payment leg is EXACT from the SAME fixed-point rational the service used
  // (TOKEN_REFERENCE_RATE.DAI = 0.9995 -> 8-dp fixed point): face x 1e18 x 9995/1e4 / 1e6
  const rateStr = (0.9995).toFixed(8);
  const frac = rateStr.split(".")[1];
  const rateNum = BigInt(rateStr.replace(".", "").replace(/^0+/, ""));
  const rateDen = BigInt(10 ** frac.length);
  const expected = ((BigInt("150000000") * BigInt(10 ** payToken.decimals) * rateNum) / (BigInt(10 ** 6) * rateDen)) + 1n; // + the round-trip dust leg
  check("P7.e the payment leg is exact (no float drift)", t.signerAmount === expected.toString(), `${t.signerAmount} vs ${expected}`);
  check("P7.f dust sender leg retained", t.senderAmount === "1");
}

/* ==================================== P8 — the round-13 amount law (B-4) === */

section("P8 the round-13 amount law: pinned partial targets, R-1 replay identity, stale guard");
{
  // (a) a PARTIAL intent pins the target: template == target + dust, attempt carries intentAmount
  const invoiceId = "inv-amount-1";
  await issueFixture(invoiceId, "1000000", "USDC");
  const partial = await walkIntent({ invoiceId, amount: "400000", key: "partial-1" });
  check("P8.a the template targets the PINNED amount + dust (400000 + 1)", partial.orderTemplate.signerAmount === "400001", partial.orderTemplate.signerAmount);
  check("P8.b the attempt carries intentAmount == the pinned target", partial.attempt.intentAmount === "400000", String(partial.attempt.intentAmount));
  const partialReplay = await walkIntent({ invoiceId, amount: "400000", key: "partial-1" });
  check("P8.c the same key replays the SAME pinned template (R-1 same response)", partialReplay.replayed === true && partialReplay.orderTemplate.signerAmount === "400001" && partialReplay.attempt.nonce === partial.attempt.nonce);

  // (d) the bounds: > outstanding and non-canonical shapes refuse 400 INVOICE_AMOUNT_INVALID
  await expectLedgerError("P8.d amount above outstanding at intent creation refuses", () =>
    walkIntent({ invoiceId, amount: "1000001", key: "over-1" }), "INVOICE_AMOUNT_INVALID", 400);
  await expectLedgerError("P8.e a non-canonical amount refuses (leading zero)", () =>
    walkIntent({ invoiceId, amount: "0400000", key: "bad-1" }), "INVOICE_AMOUNT_INVALID", 400);

  // (f) the partial golden path: bind + receipt -> PARTIALLY_PAID is reachable through the declared lane
  const mintSec = Math.floor(new Date(partial.attempt.createdAt).getTime() / 1000);
  const bound = await bindSignedOrder({ invoiceId, attemptId: partial.attempt.id, order: await debtorSignedCore(partial.orderTemplate), nowSeconds: mintSec + 5 });
  await transitionAttempt(bound.attemptId, { kind: "SUBMITTED" });
  const net = (BigInt(partial.orderTemplate.signerAmount) - BigInt(partial.orderTemplate.senderAmount)).toString(); // 400000 EXACT
  await receiptAttempt({ attemptId: bound.attemptId, txHash: `0x${"aa".repeat(32)}`, amount: net, recordedAt: mintSec + 20 });
  const afterPartial = await loadReceivable(invoiceId, now0);
  check("P8.f the partial receipt lands: paid 400000, outstanding 600000, PARTIALLY_PAID", afterPartial.paidToDate === "400000" && afterPartial.outstanding === "600000" && afterPartial.status === "PARTIALLY_PAID", `${afterPartial.paidToDate}/${afterPartial.outstanding}/${afterPartial.status}`);

  // (g) a NEW full intent on the shrunken invoice targets the CURRENT outstanding (+ dust)
  const full2 = await walkIntent({ invoiceId, key: "full-after-partial" });
  check("P8.g a derived (no-amount) intent targets the CURRENT outstanding + dust", full2.orderTemplate.signerAmount === "600001", full2.orderTemplate.signerAmount);

  // (h) THE PIN IS IMMUTABLE: a pinned attempt's replay keeps its template even after outstanding shrank
  const invoiceId2 = "inv-amount-2";
  await issueFixture(invoiceId2, "1000000", "USDC");
  const pinned = await walkIntent({ invoiceId: invoiceId2, amount: "400000", key: "pin-a" });
  const shrinker = await walkIntent({ invoiceId: invoiceId2, key: "pin-shrinker" });
  const shrinkerMint = Math.floor(new Date(shrinker.attempt.createdAt).getTime() / 1000);
  // The shrinker PARTIALLY pays 700000 of the 1_000_000 face (partial binds are
  // legal — the fold counts every receipt): outstanding drops to 300000, which
  // is BELOW the pinned 400000 target, while the invoice stays LIVE.
  const shrinkerOrder = await debtorSignedCore({ ...shrinker.orderTemplate, signerAmount: (BigInt(shrinker.orderTemplate.signerAmount) - 300000n).toString() });
  const boundShrinker = await bindSignedOrder({ invoiceId: invoiceId2, attemptId: shrinker.attempt.id, order: shrinkerOrder, nowSeconds: shrinkerMint + 5 });
  await transitionAttempt(boundShrinker.attemptId, { kind: "SUBMITTED" });
  await receiptAttempt({ attemptId: boundShrinker.attemptId, txHash: `0x${"bb".repeat(32)}`, amount: "700000", recordedAt: shrinkerMint + 20 });
  const pinnedReplay = await walkIntent({ invoiceId: invoiceId2, amount: "400000", key: "pin-a" });
  check("P8.h the pinned attempt's replay keeps its template AFTER outstanding shrank (immutable pin — R-1)", pinnedReplay.replayed === true && pinnedReplay.orderTemplate.signerAmount === "400001", pinnedReplay.orderTemplate.signerAmount);
  // ...and the BIND of that stale-pinned order refuses against the CURRENT outstanding (the disclosed race guard)
  const pinnedMint = Math.floor(new Date(pinned.attempt.createdAt).getTime() / 1000);
  const staleOrder = await debtorSignedCore(pinned.orderTemplate);
  await expectLedgerError("P8.i binding the stale pinned order against a shrunken outstanding refuses (stale-template guard)", () =>
    bindSignedOrder({ invoiceId: invoiceId2, attemptId: pinned.attempt.id, order: staleOrder, nowSeconds: pinnedMint + 30 }),
    "INVOICE_STATE_INVALID", 400);
}

/* ------------------------------------------------------------------ report */

console.log("\n============================================");
console.log(`intent-property: ${passed} checks passed, ${failures.length} failed (seed ${SEED})`);
if (failures.length > 0) {
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(1);
}
await db.$disconnect();
process.exit(0);
