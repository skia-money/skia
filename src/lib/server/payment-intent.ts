/**
 * src/lib/server/payment-intent.ts — THE PAYMENT-INTENT SERVICE (work order
 * step 3, operator go-ahead 2026-11-30: "step 3 — the payment-intent service
 * (fresh 10-minute Order templates on this ledger, nonce allocation, the
 * invoiceId <-> attempt <-> nonce <-> txHash <-> chainId mapping exposed over
 * the existing commit/reveal lanes)").
 *
 * Spec law: docs/mvp-spec-v0.4.7.yaml — POST /v1/invoices/{invoiceId}/payments
 * (operationId createPaymentIntent) + PaymentIntentRequest/Response +
 * OrderTemplate + PaymentAttemptStatus, LOCKED BEFORE CODE.
 *
 * THE SERVICE IN ONE PARAGRAPH: a payment intent = ONE PaymentAttempt row on
 * the step-2 event ledger (fresh nonce per attempt — R-2; per-invoice
 * idempotency key — R-1/Gemini sharp check 2; chainId inherited from the
 * claim's settleChainId — ACTIVE-CHAIN rule, Gemini sharp check 1) plus the
 * UNSIGNED SwapERC20 Order template that resolves the claim into a settleable
 * Order: signer = the DEBTOR (spec OrderTemplate: the debtor signs, fee payer
 * by the receipted protocol path), sender = the creditor (receives the FULL
 * signerAmount; the Phase-1 leg construction is the zero-value sender leg —
 * the exact leg bytes stay F1-battery territory per the spec), nonce = the
 * attempt's fresh nonce, expiry = mint + 600 (the 10-minute settlement-liveness
 * clock, DISTINCT from the claim's dueAt — two-clocks rule). The debtor's agent
 * signs the template and settles through the EXISTING /api/commit -> /api/reveal
 * lanes; the reveal's Swap event drives receiptAttempt (RECEIPTED + the PAYMENT
 * ledger event), completing the five-way mapping.
 *
 * AMOUNT LAW (round-13, B-4 — the spec sentence "exactly face" is superseded):
 * the template's signerAmount targets the attempt's amount — the CURRENT
 * OUTSTANDING at intent creation by default, or the client-pinned optional
 * `amount` (integer atomic units, > 0, <= outstanding at intent creation —
 * else 400 INVOICE_AMOUNT_INVALID). Partial intents EXIST: the pinned target
 * is stored on the attempt (intentAmount) and is immutable for the attempt's
 * life, so replays return the SAME template (R-1 same response). THE RACE IS
 * DISCLOSED: outstanding can shrink between intent and receipt (payments or
 * credits elsewhere) — the bind's stale-template guard refuses an order whose
 * signer leg exceeds the CURRENT outstanding; two concurrent full-outstanding
 * attempts can both receipt -> surplus, settled out-of-band (already
 * disclosed). THE DUST LEG IS RECEIPTED AND PINNED: SwapERC20 requires
 * sender.amount > 0 (INVALID_AMOUNT) — the zero-value sender leg is REFUTED
 * (receipted by the step-3 E2E and the F1 battery); the template carries
 * target + 1 atomic unit with a 1-unit return dust leg: debtor-cost = target
 * + fee, creditor-net = target, dust round-trips (the service self-heals the
 * creditor's dust allowance — settlement.ts).
 *
 * REPLAY LAW (R-1): a retried intent under the SAME key returns the SAME
 * attempt — the response re-derives the template against the CURRENT fold
 * (the nonce and the 10-minute clock are immutable: expiry is always
 * attempt.createdAt + 600; the amount tracks outstanding, never above it).
 * A terminal replay carries the terminal attempt (a key NEVER resurrects —
 * the next attempt mints a NEW key with the next attemptSeq and a fresh nonce,
 * so a failed/expired attempt never blocks a legitimate new payment attempt).
 *
 * THE 10-MINUTE LIVENESS SWEEPER: attempts stuck non-terminal past
 * createdAt + 600 flip EXPIRED (the schema's @@index([status, updatedAt]) is
 * this sweeper's scan). The sweep runs on intent creation, on list reads and
 * on demand; terminal rows are permanent (append-only ledger posture).
 */
import { db } from "@/lib/db";
import { ChainId, TOKEN_DECIMALS, TOKEN_REFERENCE_RATE, TokenSymbol, tokenAddress } from "@/lib/wallet-types";
import { BACKED_CHAIN, getNetwork } from "@/lib/server/chain/network";
import { LedgerError, loadReceivable, transitionAttempt, createPaymentAttempt } from "@/lib/server/invoice-ledger";
import { orderDigest as computeOrderDigest, verifyOrderSignature, type OrderCore } from "@/lib/server/order-crypto";
import { isAtomicUint, type ReceivableView } from "@/lib/server/invoice-fold";

/* ----------------------------------------------------------------- consts */

/** The 10-minute settlement-liveness clock (spec: expiry = now + 600). */
export const INTENT_WINDOW_SECONDS = 600;

/** The order-struct protocol fee (bps) — the receipted desk fee path. */
export const INVOICE_PROTOCOL_FEE_BPS = "7";

const INTENT_LIVE_STATUSES = ["INTENT_CREATED", "ORDER_SIGNED", "SUBMITTED"] as const;
const SUPPORTED_TEMPLATES = ["swap-direct", "swap-convert"] as const;
export type SupportedTemplate = (typeof SUPPORTED_TEMPLATES)[number];

/* ---------------------------------------------------------------- helpers */

/** Active-chain facts (Phase 1: ONE active settlement chain — no routing). */
export function activeChainFacts(): { chainId: ChainId; chainIdNumeric: number; swapErc20: `0x${string}` } {
  const net = getNetwork();
  return { chainId: BACKED_CHAIN, chainIdNumeric: net.chainIdNumeric, swapErc20: net.swapErc20 as `0x${string}` };
}

interface TokenFacts {
  address: string;
  decimals: number;
}

/**
 * Resolve a settlement-accepted currency symbol to a token on the ACTIVE
 * chain: the deployed registry token when present, else the deterministic
 * synthetic address (the app's canonical addressability fallback — the same
 * ADDRESS_INDEX behavior the lanes canonicalize with).
 */
export function resolveCurrencyToken(chainId: ChainId, symbol: string): TokenFacts {
  let tokens: Record<string, { symbol: string; address: string; decimals: number }> = {};
  try {
    tokens = getNetwork().tokens;
  } catch {
    // registry unavailable — synthetic fallback below
  }
  const upper = symbol.toUpperCase();
  const deployed = Object.values(tokens).find((t) => t.symbol.toUpperCase() === upper);
  if (deployed) return { address: deployed.address, decimals: deployed.decimals };
  if (!((Object.keys(TOKEN_REFERENCE_RATE) as string[]).includes(upper))) {
    throw new LedgerError(
      "INVOICE_CURRENCY_UNSUPPORTED",
      400,
      `currency "${symbol}" is not a settlement-accepted symbol on chain ${chainId} (registry-attested row required)`,
    );
  }
  return { address: tokenAddress(chainId, upper as TokenSymbol), decimals: syntheticDecimals(upper as TokenSymbol) };
}

function syntheticDecimals(symbol: TokenSymbol): number {
  return TOKEN_DECIMALS[symbol] ?? 6;
}

/**
 * swap-convert pricing — EXACT integer math, no floats touching money.
 * TOKEN_REFERENCE_RATE is a human-unit float; this converts it ONCE into an
 * 8-decimal fixed-point rational and does the rest in BigInt:
 *   pay = face_atomic * 10^payDecimals * num / (10^invDecimals * den)  (floor)
 * The desk's R-6 conversion book is an OPS item — the template carries the
 * realized rate for audit (conversionRate + source), the fold counts invoice
 * currency regardless.
 */
function convertAmount(args: {
  faceAtomic: bigint;
  invoiceDecimals: number;
  paymentDecimals: number;
  rate: number;
}): { payAtomic: bigint; rateNum: bigint; rateDen: bigint } {
  const rateStr = args.rate.toFixed(8); // 8-dp fixed point — deterministic, disclosed
  const [int, frac = ""] = rateStr.split(".");
  const digits = `${int}${frac}`.replace(/^0+/, "") || "0";
  const rateNum = BigInt(digits);
  const rateDen = BigInt(10 ** frac.length);
  const num = args.faceAtomic * BigInt(10 ** args.paymentDecimals) * rateNum;
  const den = BigInt(10 ** args.invoiceDecimals) * rateDen;
  return { payAtomic: num / den, rateNum, rateDen };
}

/* ---------------------------------------------------------------- shapes */

export interface OrderTemplate {
  signerWallet: string; // the DEBTOR — fee payer by the receipted protocol path
  signerToken: string; // swap-direct: claim currency token; swap-convert: payment-currency token
  signerAmount: string; // uint256 — the attempt's TARGET + 1 atomic-unit dust leg (target = pinned amount or outstanding at intent creation; never above outstanding at intent creation)
  senderWallet: string; // the creditor — receives the FULL signerAmount, returns the dust leg
  senderToken: string; // the claim currency token
  senderAmount: string; // "1" — the round-trip dust leg (SwapERC20 requires sender.amount > 0; the dust returns to the debtor so debtor-cost == target + fee and creditor-net == target, to the wei)
  protocolFee: string; // order-struct bps (feeAmount = signerAmount * bps / 10000, from the signer)
  nonce: string; // the attempt's FRESH nonce — never reused (R-2)
  expiry: string; // unix seconds — attempt.createdAt + 600 (the 10-minute clock)
}

export interface IntentMapping {
  invoiceId: string;
  attemptId: string;
  attemptSeq: number;
  nonce: string;
  chainId: number;
  status: string;
  txHash: string | null;
  orderDigest: string | null;
}

export interface PaymentIntentResult {
  attempt: {
    id: string;
    invoiceId: string;
    attemptSeq: number;
    idempotencyKey: string;
    status: string;
    templateId: string;
    paymentCurrency: string | null;
    intentAmount: string | null;
    nonce: string;
    chainId: number;
    createdAt: string;
    expiresAt: string;
  };
  orderTemplate: OrderTemplate;
  expiresAt: number; // unix seconds — the 10-minute settlement-liveness clock
  settleVia: "commit-reveal";
  mapping: IntentMapping;
  invoice: {
    currency: string;
    currencyToken: string;
    settleChainId: number;
    faceAmount: string;
    outstanding: string;
    status: string;
    overdue: boolean;
  };
  /** swap-convert only: the exact fixed-point rational the template priced (num/den, 8-dp source). */
  conversionRate: string | null;
  replayed: boolean;
  terminal: boolean; // the replayed attempt is terminal — a key never resurrects
  terminalHint: string | null; // guidance when terminal
}

/* ----------------------------------------------------------- template law */

interface AttemptRow {
  id: string;
  invoiceId: string;
  attemptSeq: number;
  idempotencyKey: string;
  status: string;
  templateId: string;
  paymentCurrency: string | null;
  intentAmount: string | null; // round-13 amount law (B-4): the pinned invoice-currency target; null = derived
  nonce: string;
  chainId: number;
  txHash: string | null;
  orderDigest: string | null;
  createdAt: Date;
}

function attemptRowToResult(a: AttemptRow): PaymentIntentResult["attempt"] {
  const mintSec = Math.floor(a.createdAt.getTime() / 1000);
  return {
    id: a.id,
    invoiceId: a.invoiceId,
    attemptSeq: a.attemptSeq,
    idempotencyKey: a.idempotencyKey,
    status: a.status,
    templateId: a.templateId,
    paymentCurrency: a.paymentCurrency,
    intentAmount: a.intentAmount,
    nonce: a.nonce,
    chainId: a.chainId,
    createdAt: a.createdAt.toISOString(),
    expiresAt: new Date((mintSec + INTENT_WINDOW_SECONDS) * 1000).toISOString(),
  };
}

/**
 * THE TEMPLATE LAW — deterministic from (attempt, receivable, active chain).
 * signer = debtor, sender = creditor(issuer), nonce = attempt.nonce,
 * expiry = mint + 600. Replays and binds share this one function so the two
 * can never drift.
 *
 * LEG CONSTRUCTION (receipted against the DEPLOYED SwapERC20 — the E2E found
 * what the spec deferred to the F1 battery): the contract requires
 * sender.amount > 0 ("INVALID_AMOUNT"), so the zero-value sender leg is
 * REFUTED. The receipted economics are preserved EXACTLY by a 1-atomic-unit
 * dust leg that round-trips: the debtor pays TARGET + 1 (plus the fee) and
 * receives the 1 unit back — debtor-cost = target + fee, creditor-net =
 * target, treasury-net = fee, dust = 1 atomic unit, to the wei. TARGET = the
 * attempt's pinned intentAmount (round-13 B-4) or the current outstanding
 * (derived attempts — tracks, disclosed).
 */
export const SENDER_LEG_DUST_ATOMIC = 1n;

export function buildOrderTemplate(args: {
  attempt: AttemptRow;
  receivable: ReceivableView;
  chainId: ChainId;
  nowSeconds: number;
}): { template: OrderTemplate; conversionRate: string | null } {
  const { attempt, receivable, chainId } = args;
  const currencyToken = resolveCurrencyToken(chainId, receivable.currency);
  const invoiceDecimals = currencyToken.decimals;

  // ROUND-13 AMOUNT LAW (B-4): the template targets the attempt's PINNED
  // amount when one was set at intent creation (immutable for the attempt's
  // life — replays return the same template, R-1); derived attempts track the
  // current outstanding (the disclosed pre-round-13 behavior).
  const target = attempt.intentAmount != null && attempt.intentAmount.length > 0
    ? BigInt(attempt.intentAmount)
    : BigInt(receivable.outstanding);

  let signerToken = currencyToken.address;
  let signerAmount = target;
  let conversionRate: string | null = null;

  if (attempt.templateId === "swap-convert") {
    if (!attempt.paymentCurrency) {
      throw new LedgerError("INVOICE_TERM_INVALID", 400, "swap-convert attempt is missing paymentCurrency (corrupt attempt row)");
    }
    const payToken = resolveCurrencyToken(chainId, attempt.paymentCurrency);
    const rate = TOKEN_REFERENCE_RATE[attempt.paymentCurrency.toUpperCase() as TokenSymbol] ?? 1;
    const { payAtomic, rateNum, rateDen } = convertAmount({
      faceAtomic: target, // the PINNED (or derived) invoice-currency target — not necessarily face
      invoiceDecimals,
      paymentDecimals: payToken.decimals,
      rate,
    });
    if (payAtomic <= 0n) {
      throw new LedgerError("INVOICE_AMOUNT_INVALID", 400, "conversion produced a non-positive payment amount");
    }
    signerToken = payToken.address;
    // +1 atomic unit of the PAYMENT currency — the round-trip dust leg (the
    // contract requires sender.amount > 0; the dust returns to the debtor).
    signerAmount = payAtomic + SENDER_LEG_DUST_ATOMIC;
    conversionRate = `${rateNum}/${rateDen}`; // exact rational, 8-dp fixed point source
  } else {
    // swap-direct: the debtor pays target + 1 atomic unit of the claim
    // currency and receives the 1 unit back — creditor-net == target
    // EXACTLY, debtor-cost == target + fee. The stale-template guard at bind
    // keeps the leg within the CURRENT outstanding (the disclosed race).
    signerAmount = signerAmount + SENDER_LEG_DUST_ATOMIC;
  }

  const mintSec = Math.floor(attempt.createdAt.getTime() / 1000);
  return {
    template: {
      signerWallet: receivable.debtor,
      signerToken,
      signerAmount: signerAmount.toString(),
      senderWallet: receivable.issuer,
      senderToken: currencyToken.address,
      senderAmount: SENDER_LEG_DUST_ATOMIC.toString(), // the round-trip dust leg (sender.amount > 0 on-chain)
      protocolFee: INVOICE_PROTOCOL_FEE_BPS,
      nonce: attempt.nonce,
      expiry: String(mintSec + INTENT_WINDOW_SECONDS),
    },
    conversionRate,
  };
}

/* --------------------------------------------------------- intent creation */

export interface CreateIntentInput {
  invoiceId: string;
  bearer: string; // authenticated agent — MUST be the debtor (403 otherwise)
  templateId: SupportedTemplate;
  paymentCurrency?: string | null;
  amount?: string | null; // round-13 B-4: optional PARTIAL target (invoice-currency atomic units, > 0, <= outstanding at intent creation); null = full outstanding
  idempotencyKey?: string | null;
  attemptSeq?: number | null; // client-pinned — NAMES the derived key when no header key
  requestHash: string;
  nowSeconds: number;
}

export async function createPaymentIntent(input: CreateIntentInput): Promise<PaymentIntentResult> {
  if (input.templateId === "swap-sponsored") {
    // RESERVED Phase 2 — behind the public-bundler receipt gate (ERC-7562).
    // Spec-exact wire: 501 PHASE_GATED (the /api route comment and the /v1
    // response contract both pin 501 — found live by the step-4 E2E, which
    // observed the pre-empting 400 INVALID_PARAM and refuted it).
    throw new LedgerError("PHASE_GATED", 501, "templateId swap-sponsored is Phase 2 (public-bundler receipt gate); Phase 1 answers 501");
  }
  if (!(SUPPORTED_TEMPLATES as readonly string[]).includes(input.templateId)) {
    throw new LedgerError("INVALID_PARAM", 400, `templateId must be one of: ${SUPPORTED_TEMPLATES.join(" | ")} (swap-sponsored is Phase 2, 501)`);
  }

  const chain = activeChainFacts();
  const receivable = await loadReceivable(input.invoiceId, input.nowSeconds); // 404 when unknown
  if (input.bearer.toLowerCase() !== receivable.debtor.toLowerCase()) {
    throw new LedgerError(
      "INVOICE_PARTY_MISMATCH",
      403,
      "the authenticated agent must be the invoice DEBTOR — only the debtor creates payment intents (role-bound signatures, confirmed vote #1)",
    );
  }
  if (receivable.status === "REJECTED" || receivable.status === "VOIDED" || receivable.status === "DEFAULTED" || receivable.status === "SETTLED") {
    throw new LedgerError("INVOICE_STATE_INVALID", 409, `invoice is ${receivable.status} (terminal) — no payment intents`);
  }

  // ACTIVE-CHAIN belt-and-suspenders: ISSUE already gated this (the ledger
  // refuses foreign-chain claims), the intent service refuses to template one.
  if (receivable.settleChainId !== chain.chainIdNumeric) {
    throw new LedgerError("INVOICE_CHAIN_NOT_ACTIVE", 400, `claim settleChainId ${receivable.settleChainId} is not the active settlement chain (${chain.chainIdNumeric})`);
  }

  // ROUND-13 AMOUNT LAW (B-4): the optional amount pins a PARTIAL target —
  // canonical integer atomic units, > 0. The <= outstanding bound is enforced
  // on the CREATION branch inside the ledger (createPaymentAttempt) — a same-
  // key REPLAY must never re-validate against the current outstanding (R-1:
  // the same key returns the SAME attempt, whatever the fold did since).
  let intentAmount: string | null = null;
  if (input.amount != null && input.amount.length > 0) {
    if (!isAtomicUint(input.amount)) {
      throw new LedgerError("INVOICE_AMOUNT_INVALID", 400, `amount must be a canonical integer in atomic units (no floats, no leading zeros), got "${input.amount}"`);
    }
    if (BigInt(input.amount) <= 0n) {
      throw new LedgerError("INVOICE_AMOUNT_INVALID", 400, "amount must be a positive integer (atomic units)");
    }
    intentAmount = BigInt(input.amount).toString();
  }

  // TERMINAL-RETRY KEY LAW (Gemini sharp check 2): the key namespace is scoped
  // PER INVOICE. Header key wins; a client-pinned attemptSeq NAMES the derived
  // key when no header is sent; nothing -> the ledger's (invoiceId, nextSeq).
  const key = input.idempotencyKey && input.idempotencyKey.length > 0
    ? input.idempotencyKey
    : input.attemptSeq != null
      ? `${input.invoiceId}#${input.attemptSeq}`
      : null;

  const created = await createPaymentAttempt({
    invoiceId: input.invoiceId,
    templateId: input.templateId,
    paymentCurrency: input.templateId === "swap-convert" ? input.paymentCurrency ?? null : null,
    intentAmount,
    idempotencyKey: key,
    requestHash: input.requestHash,
  });
  const attemptRow = await db.paymentAttempt.findUniqueOrThrow({ where: { id: created.attempt.id } });

  const { template, conversionRate } = buildOrderTemplate({
    attempt: attemptRow,
    receivable,
    chainId: chain.chainId,
    nowSeconds: input.nowSeconds,
  });

  const mintSec = Math.floor(attemptRow.createdAt.getTime() / 1000);
  const expiresAt = mintSec + INTENT_WINDOW_SECONDS;

  return {
    attempt: attemptRowToResult(attemptRow),
    orderTemplate: template,
    expiresAt,
    settleVia: "commit-reveal",
    mapping: {
      invoiceId: attemptRow.invoiceId,
      attemptId: attemptRow.id,
      attemptSeq: attemptRow.attemptSeq,
      nonce: attemptRow.nonce,
      chainId: attemptRow.chainId,
      status: attemptRow.status,
      txHash: attemptRow.txHash,
      orderDigest: attemptRow.orderDigest,
    },
    invoice: {
      currency: receivable.currency,
      currencyToken: resolveCurrencyToken(chain.chainId, receivable.currency).address,
      settleChainId: receivable.settleChainId,
      faceAmount: receivable.faceAmount,
      outstanding: receivable.outstanding,
      status: receivable.status,
      overdue: receivable.overdue,
    },
    replayed: created.replayed,
    terminal: created.terminal,
    conversionRate,
    terminalHint: created.terminal
      ? "this Idempotency-Key names a TERMINAL attempt — it replays the same record and NEVER re-executes (a key never resurrects); mint a NEW key (or omit the header for the derived (invoiceId, attemptSeq) key) for the next attempt, which allocates the next attemptSeq and a FRESH nonce (R-2)"
      : null,
  };
}

/* ------------------------------------------------------------ bind (ORDER_SIGNED) */

export interface BindOrderInput {
  invoiceId: string;
  attemptId: string;
  order: OrderCore & { signature: string; signatureType: number };
  nowSeconds: number;
}

export interface BindOrderResult {
  attemptId: string;
  status: "ORDER_SIGNED";
  orderDigest: string;
  mapping: IntentMapping;
}

/**
 * ORDER_SIGNED — the debtor's agent posts the SIGNED order (the signature IS
 * the payment's signature: no new EIP-712 type). Verification is the append
 * boundary here: the signature MUST recover to the debtor over the exact
 * template fields, the nonce MUST be this attempt's fresh nonce, the expiry
 * MUST be mint + 600 (recomputable — createdAt is stored), and the signer
 * amount MUST be within the CURRENT outstanding (the stale-template guard:
 * outstanding only shrinks, so a template minted before a settlement/credit
 * can never bind — the debtor requests a fresh intent instead of overpaying).
 */
export async function bindSignedOrder(input: BindOrderInput): Promise<BindOrderResult> {
  const { order } = input;
  const attempt = await db.paymentAttempt.findUnique({ where: { id: input.attemptId } });
  if (!attempt || attempt.invoiceId !== input.invoiceId) {
    throw new LedgerError("INVOICE_NOT_FOUND", 404, `unknown attemptId ${input.attemptId} on invoice ${input.invoiceId}`);
  }

  const chain = activeChainFacts();
  const receivable = await loadReceivable(input.invoiceId, input.nowSeconds);
  if (receivable.status === "REJECTED" || receivable.status === "VOIDED" || receivable.status === "DEFAULTED" || receivable.status === "SETTLED") {
    throw new LedgerError("INVOICE_STATE_INVALID", 409, `invoice is ${receivable.status} (terminal) — payment Orders bind only to live claims`);
  }

  const mintSec = Math.floor(attempt.createdAt.getTime() / 1000);
  if (input.nowSeconds > mintSec + INTENT_WINDOW_SECONDS) {
    // The 10-minute window passed unburned — flip EXPIRED (the sweeper may not
    // have reached this row yet) and refuse.
    try {
      await transitionAttempt(attempt.id, { kind: "EXPIRED" });
    } catch {
      // lost a race with a receipt/failed transition — the status read below re-derives
    }
    throw new LedgerError("INVOICE_STATE_INVALID", 409, `the 10-minute settlement window passed at ${mintSec + INTENT_WINDOW_SECONDS} (minted ${mintSec}) — request a fresh intent (a new key takes the next attemptSeq and a fresh nonce, R-2) — the round-13 two-tier convention: fold/machine violations answer 409`);
  }

  if (attempt.status === "ORDER_SIGNED") {
    // Idempotent re-bind of the SAME order (a network retry of the bind call).
    const digest = computeOrderDigest(orderToCore(order), chain.chainId);
    if (attempt.orderDigest === digest) {
      return {
        attemptId: attempt.id,
        status: "ORDER_SIGNED",
        orderDigest: digest,
        mapping: mappingFor(attempt),
      };
    }
    throw new LedgerError("INVOICE_STATE_INVALID", 409, `attempt ${attempt.id} is ORDER_SIGNED with a different orderDigest — one signed Order per attempt (request a fresh intent for different terms)`);
  }
  if (attempt.status !== "INTENT_CREATED") {
    throw new LedgerError("INVOICE_STATE_INVALID", 409, `attempt ${attempt.id} is ${attempt.status} — only INTENT_CREATED binds a signed order`);
  }

  // Template field law (the bind is the last gate before the lanes).
  const { template } = buildOrderTemplate({ attempt, receivable, chainId: chain.chainId, nowSeconds: input.nowSeconds });
  const lawErrors: string[] = [];
  if (order.nonce !== attempt.nonce) lawErrors.push(`nonce ${order.nonce} is not this attempt's fresh nonce ${attempt.nonce} (R-2)`);
  if (order.signerWallet.toLowerCase() !== receivable.debtor.toLowerCase()) lawErrors.push("signerWallet must be the DEBTOR (the debtor signs the payment Order)");
  if (order.senderWallet.toLowerCase() !== receivable.issuer.toLowerCase()) lawErrors.push("senderWallet must be the creditor (the issuer receives the signer leg)");
  if (order.senderAmount !== template.senderAmount) lawErrors.push(`senderAmount must be the round-trip dust leg (${template.senderAmount})`);
  if (order.signerToken.toLowerCase() !== template.signerToken.toLowerCase()) lawErrors.push(`signerToken must resolve to ${template.signerToken}`);
  if (order.senderToken.toLowerCase() !== template.senderToken.toLowerCase()) lawErrors.push(`senderToken must resolve to ${template.senderToken}`);
  if (order.protocolFee !== template.protocolFee) lawErrors.push(`protocolFee must be ${template.protocolFee} (bps, order struct)`);
  if (order.expiry !== template.expiry) lawErrors.push(`expiry must be mint + ${INTENT_WINDOW_SECONDS}s = ${template.expiry} (the 10-minute clock; two-clocks rule — DISTINCT from the claim's dueAt)`);
  const amount = /^0$|^[1-9][0-9]*$/.test(order.signerAmount) ? BigInt(order.signerAmount) : null;
  if (amount === null || amount <= 0n) {
    lawErrors.push("signerAmount must be a positive integer in atomic units");
  } else if (amount > BigInt(receivable.outstanding) + SENDER_LEG_DUST_ATOMIC) {
    lawErrors.push(`signerAmount ${order.signerAmount} exceeds the template bound ${BigInt(receivable.outstanding) + SENDER_LEG_DUST_ATOMIC} (stale template — request a fresh intent)`);
  }
  if (order.signatureType !== 0) lawErrors.push("signatureType must be 0 (EIP-712)");
  if (!/^0x[a-fA-F0-9]{130}$/.test(order.signature)) lawErrors.push("signature must be 65-byte r||s||v");
  if (lawErrors.length > 0) {
    throw new LedgerError("INVOICE_STATE_INVALID", 400, `the signed order does not satisfy the template law: ${lawErrors.join("; ")}`);
  }

  // THE SIGNATURE IS THE PAYMENT'S SIGNATURE — recover to the debtor.
  // (the FULL order — verifyOrderSignature reads order.signature)
  const recovered = await verifyOrderSignature(order, chain.chainId);
  if (!recovered || recovered.toLowerCase() !== receivable.debtor.toLowerCase()) {
    throw new LedgerError("INVOICE_SIGNATURE_INVALID", 400, "the order signature does not recover to the DEBTOR over these exact fields (SwapERC20 v4 EIP-712; the debtor's Order signature IS the payment's signature)");
  }

  const digest = computeOrderDigest(orderToCore(order), chain.chainId);
  await transitionAttempt(attempt.id, { kind: "ORDER_SIGNED", orderDigest: digest });
  const updated = await db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  return { attemptId: updated.id, status: "ORDER_SIGNED", orderDigest: digest, mapping: mappingFor(updated) };
}

function mappingFor(a: {
  id: string;
  invoiceId: string;
  attemptSeq: number;
  nonce: string;
  chainId: number;
  status: string;
  txHash: string | null;
  orderDigest: string | null;
}): IntentMapping {
  return {
    invoiceId: a.invoiceId,
    attemptId: a.id,
    attemptSeq: a.attemptSeq,
    nonce: a.nonce,
    chainId: a.chainId,
    status: a.status,
    txHash: a.txHash,
    orderDigest: a.orderDigest,
  };
}

/* ---------------------------------------------------------- the sweeper */

export interface SweepResult {
  nowSeconds: number;
  windowSeconds: number;
  scanned: number;
  expired: number;
  skipped: number; // lost races (receipted/failed mid-sweep) — honest counts
}

/**
 * THE 10-MINUTE LIVENESS SWEEPER: non-terminal attempts past createdAt + 600
 * flip EXPIRED. Sub-scoped to one invoice when invoiceId is given (cheap on
 * the access path); otherwise scans the active index (status, updatedAt).
 * terminal rows are permanent — the sweep NEVER touches RECEIPTED/FAILED.
 */
export async function sweepExpiredAttempts(args: { nowSeconds: number; invoiceId?: string }): Promise<SweepResult> {
  const cutoff = new Date((args.nowSeconds - INTENT_WINDOW_SECONDS) * 1000);
  const stale = await db.paymentAttempt.findMany({
    where: {
      status: { in: [...INTENT_LIVE_STATUSES] },
      createdAt: { lt: cutoff },
      ...(args.invoiceId ? { invoiceId: args.invoiceId } : {}),
    },
    select: { id: true },
  });
  let expired = 0;
  let skipped = 0;
  for (const row of stale) {
    try {
      await transitionAttempt(row.id, { kind: "EXPIRED" });
      expired++;
    } catch {
      skipped++; // receipted/failed mid-sweep (the state machine re-validates) — nothing corrupted
    }
  }
  return { nowSeconds: args.nowSeconds, windowSeconds: INTENT_WINDOW_SECONDS, scanned: stale.length, expired, skipped };
}

/* ------------------------------------------------------------- read path */

export interface AttemptView extends IntentMapping {
  templateId: string;
  paymentCurrency: string | null;
  intentAmount: string | null; // round-13 B-4: the pinned invoice-currency target; null = derived (tracks outstanding)
  idempotencyKey: string;
  createdAt: string;
  expiresAt: string;
  receiptRefs: string[];
  failureReason: string | null;
}

export async function listPaymentAttempts(invoiceId: string, nowSeconds: number): Promise<{ attempts: AttemptView[]; sweep: SweepResult }> {
  const sweep = await sweepExpiredAttempts({ nowSeconds, invoiceId });
  const rows = await db.paymentAttempt.findMany({
    where: { invoiceId },
    orderBy: { attemptSeq: "asc" },
  });
  return { attempts: rows.map(attemptToView), sweep };
}

export async function getPaymentAttempt(attemptId: string, nowSeconds: number): Promise<AttemptView> {
  await sweepExpiredAttempts({ nowSeconds });
  const row = await db.paymentAttempt.findUnique({ where: { id: attemptId } });
  if (!row) throw new LedgerError("INVOICE_NOT_FOUND", 404, `unknown attemptId ${attemptId}`);
  return attemptToView(row);
}

function attemptToView(a: {
  id: string;
  invoiceId: string;
  attemptSeq: number;
  idempotencyKey: string;
  status: string;
  templateId: string;
  paymentCurrency: string | null;
  intentAmount: string | null;
  nonce: string;
  chainId: number;
  txHash: string | null;
  orderDigest: string | null;
  receiptRefs: string;
  failureReason: string | null;
  createdAt: Date;
}): AttemptView {
  const mintSec = Math.floor(a.createdAt.getTime() / 1000);
  let receiptRefs: string[] = [];
  try {
    const parsed = JSON.parse(a.receiptRefs || "[]");
    if (Array.isArray(parsed)) receiptRefs = parsed.map(String);
  } catch {
    // corrupt refs stay empty — the row's other fields still speak
  }
  return {
    invoiceId: a.invoiceId,
    attemptId: a.id,
    attemptSeq: a.attemptSeq,
    nonce: a.nonce,
    chainId: a.chainId,
    status: a.status,
    txHash: a.txHash,
    orderDigest: a.orderDigest,
    templateId: a.templateId,
    paymentCurrency: a.paymentCurrency,
    intentAmount: a.intentAmount,
    idempotencyKey: a.idempotencyKey,
    createdAt: a.createdAt.toISOString(),
    expiresAt: new Date((mintSec + INTENT_WINDOW_SECONDS) * 1000).toISOString(),
    receiptRefs,
    failureReason: a.failureReason,
  };
}

/* ------------------------------------------------------------------ misc */

function orderToCore(order: OrderCore & { signature: string; signatureType: number }): OrderCore {
  return {
    nonce: order.nonce,
    expiry: order.expiry,
    signerWallet: order.signerWallet,
    signerToken: order.signerToken,
    signerAmount: order.signerAmount,
    protocolFee: order.protocolFee,
    senderWallet: order.senderWallet,
    senderToken: order.senderToken,
    senderAmount: order.senderAmount,
  };
}
