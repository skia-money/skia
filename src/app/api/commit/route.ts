import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { ChainId, ZERO_ADDRESS } from "@/lib/wallet-types";
import { errorResponse, forbidden, authenticateRequest, sameAddress, unauthorized } from "@/lib/server/auth";
import { checkRateLimit } from "@/lib/server/rate-limit";
import { isChainId, resolveTokenRef } from "@/lib/server/quote-math";
import { newId } from "@/lib/server/ids";
import { resolveTokenAddress } from "@/lib/server/chain/tokens";
import { ChainError } from "@/lib/server/chain/errors";
import { loadReceivable, transitionAttempt } from "@/lib/server/invoice-ledger";
import { buildOrderTemplate, type OrderTemplate } from "@/lib/server/payment-intent";
import { BACKED_CHAIN } from "@/lib/server/chain/network";
import {
  computeCommitmentHash,
  expiryToUint256,
  normalizeCommitNonce,
  OrderCryptoError,
  relayerAddress,
} from "@/lib/server/order-crypto";

export const dynamic = "force-dynamic";

const COMMIT_RATE_LIMIT = 1000;
const COMMIT_WINDOW_MS = 60_000;

const schema = z.object({
  commitmentHash: z.string().min(1),
  commitNonce: z.string().min(1),
  signerWallet: z.string().min(1),
  signerToken: z.string().min(1),
  signerAmount: z.string().min(1),
  senderWallet: z.string().min(1),
  senderToken: z.string().min(1),
  senderAmount: z.string().min(1),
  commitmentExpiry: z.string().min(1),
  chainId: z.string().refine(isChainId, "Unsupported chainId").optional(),
  quoteId: z.string().min(1).optional(),
  // WORK-ORDER STEP 3 (additive): commit a payment ATTEMPT (invoice lane).
  // Absent -> the quote flow below is BYTE-IDENTICAL to pre-step-3 behavior.
  attemptId: z.string().min(1).optional(),
});

/**
 * POST /commit — MEV-safe commit phase. The authenticated agent is the TAKER
 * (senderWallet), OR — SV-6b, the zero-sender permissionless form — the agent
 * commits an order signed with senderWallet = 0x0 AS SIGNED (the maker
 * signature covers 0x0 and cannot be re-signed); the commitment then binds
 * commitId → authenticated bearer, and only that bearer may reveal.
 *
 * Pre-testnet item 1 hardening: the server now VERIFIES commitmentHash at
 * commit time (keccak256 over the full EVM-encoded preimage). A commit whose
 * hash does not match its own fields is rejected here instead of failing at
 * /reveal — fail-fast, and the commitment stored is cryptographically
 * consistent with the fields it claims.
 */
export async function POST(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  const rl = checkRateLimit(`commit:${bearer.toLowerCase()}`, COMMIT_RATE_LIMIT, COMMIT_WINDOW_MS);
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Commit rate limit exceeded.", {
      retryable: true,
      headers: { "Retry-After": String(rl.retryAfter) },
    });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "CommitRequest requires all 9 fields: commitmentHash, commitNonce, signerWallet, signerToken, signerAmount, senderWallet, senderToken, senderAmount, commitmentExpiry.", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }
  const data = parsed.data;

  // ------------------------------------------------------------------
  // WORK-ORDER STEP 3 — INVOICE LANE (additive). attemptId binds this commit
  // to a payment attempt on the event ledger: the committed fields must equal
  // the attempt's OrderTemplate (the debtor-signed template, bound at
  // ORDER_SIGNED), the bearer must be the invoice DEBTOR, and the attempt must
  // be ORDER_SIGNED. The existing quote flow below stays byte-identical when
  // attemptId is absent. Binding storage: the Commitment.quoteId column (a
  // free string, no FK) carries the attemptId — additive-only, zero schema
  // surgery; the reveal reads the same binding back.
  // ------------------------------------------------------------------
  interface InvoiceAttemptContext {
    attemptId: string;
    invoiceId: string;
    debtor: string;
    issuer: string;
    nonce: string;
    chainIdNumeric: number;
    template: OrderTemplate;
    attemptSeq: number;
  }
  let invoiceCtx: InvoiceAttemptContext | null = null;
  if (data.attemptId) {
    const attempt = await db.paymentAttempt.findUnique({ where: { id: data.attemptId }, include: { invoice: true } });
    if (!attempt) {
      return errorResponse(404, "INVOICE_NOT_FOUND", `unknown attemptId "${data.attemptId}" — request a payment intent first (POST /api/invoices/{invoiceId}/payments).`);
    }
    if (!sameAddress(bearer, attempt.invoice.debtor)) {
      return errorResponse(403, "INVOICE_PARTY_MISMATCH", "the authenticated agent must be the invoice DEBTOR to commit its payment attempt.");
    }
    if (attempt.status === "INTENT_CREATED") {
      return errorResponse(409, "INVOICE_STATE_INVALID", "attempt is INTENT_CREATED — the signed Order must be bound first (POST .../payments/.../order or the custodial demo .../sign), then committed.");
    }
    if (attempt.status !== "ORDER_SIGNED") {
      return errorResponse(409, "INVOICE_STATE_INVALID", `attempt is ${attempt.status} (terminal) — a key never resurrects; request a fresh intent (next attemptSeq + fresh nonce, R-2).`);
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    const receivable = await loadReceivable(attempt.invoiceId, nowSeconds);
    if (receivable.status === "REJECTED" || receivable.status === "VOIDED" || receivable.status === "DEFAULTED" || receivable.status === "SETTLED") {
      return errorResponse(409, "INVOICE_STATE_INVALID", `invoice is ${receivable.status} (terminal) — no settlement.`);
    }
    const { template } = buildOrderTemplate({ attempt, receivable, chainId: BACKED_CHAIN, nowSeconds });
    invoiceCtx = {
      attemptId: attempt.id,
      invoiceId: attempt.invoiceId,
      debtor: attempt.invoice.debtor,
      issuer: attempt.invoice.issuer,
      nonce: attempt.nonce,
      chainIdNumeric: attempt.chainId,
      template,
      attemptSeq: attempt.attemptSeq,
    };
  }

  // SV-6b sender rule: sender-bound commits must present their own address;
  // the zero-sender permissionless form (senderWallet 0x0, as signed) is
  // EXEMPT from the sender match — the commitment binds commitId → bearer.
  const zeroSender = sameAddress(data.senderWallet, ZERO_ADDRESS);
  if (!invoiceCtx && !zeroSender && !sameAddress(bearer, data.senderWallet)) {
    return forbidden(
      "Authenticated agent must equal CommitRequest.senderWallet (the taker), or commit the zero-sender permissionless form (senderWallet = 0x0000000000000000000000000000000000000000, signed as 0x0 — the commitment then binds to your bearer). signerWallet is the maker/relayer."
    );
  }

  const parsedExpiry = new Date(data.commitmentExpiry);
  if (Number.isNaN(parsedExpiry.getTime()) && !/^\d+$/.test(data.commitmentExpiry)) {
    return errorResponse(400, "INVALID_EXPIRY", "commitmentExpiry must be a valid ISO date-time string (or unix seconds).");
  }
  // Literal spec reading: revealDeadline = commitmentExpiry (fallback now+120s only when unparseable).
  // A past expiry stays stored so the paired /reveal deterministically returns 410 COMMIT_EXPIRED.
  const revealDeadline = Number.isNaN(parsedExpiry.getTime())
    ? new Date(Number(expiryToUint256(data.commitmentExpiry)) * 1000)
    : parsedExpiry;

  try {
    const senderRef = resolveTokenRef(data.senderToken, data.chainId as ChainId | undefined);
    const signerRef = resolveTokenRef(data.signerToken, data.chainId as ChainId | undefined);
    if (!senderRef || !signerRef) {
      return errorResponse(400, "UNSUPPORTED_TOKEN", "signerToken/senderToken do not resolve to supported tokens.");
    }
    const chainId = (data.chainId ?? senderRef.chain) as ChainId;

    // Canonical EVM forms for hashing: resolved token addresses (DEPLOYED
    // mock contracts on the backed chain), exact amounts.
    const canonical = {
      signerWallet: data.signerWallet,
      signerToken: resolveTokenAddress(chainId, signerRef.symbol),
      signerAmount: data.signerAmount,
      senderWallet: data.senderWallet,
      senderToken: resolveTokenAddress(chainId, senderRef.symbol),
      senderAmount: data.senderAmount,
      commitNonce: data.commitNonce,
      commitmentExpiry: data.commitmentExpiry,
    };

    // MAKER check: only the relayer can be the signer of a settleable order.
    // INVOICE LANE (step 3): the DEBTOR signs payment Orders — the signer must
    // be the debtor, the sender the creditor (issuer), and the fields must
    // satisfy the template law (the reveal cross-verifies cryptographically:
    // the commitment hash forces revealed fields == committed fields, the
    // debtor signature forces committed fields == signed fields).
    if (invoiceCtx) {
      const lawErrors: string[] = [];
      if (!sameAddress(canonical.signerWallet, invoiceCtx.debtor)) lawErrors.push("signerWallet must be the invoice DEBTOR (the debtor signs payment Orders)");
      if (!sameAddress(canonical.senderWallet, invoiceCtx.issuer)) lawErrors.push("senderWallet must be the creditor (the issuer receives the signer leg)");
      if (!sameAddress(canonical.signerToken, invoiceCtx.template.signerToken)) lawErrors.push("signerToken must resolve to the template's token");
      if (!sameAddress(canonical.senderToken, invoiceCtx.template.senderToken)) lawErrors.push("senderToken must resolve to the claim currency token");
      if (canonical.senderAmount !== invoiceCtx.template.senderAmount) lawErrors.push("senderAmount must be the Phase-1 zero-value sender leg (\"0\")");
      if (!/^(0|[1-9][0-9]*)$/.test(canonical.signerAmount) || BigInt(canonical.signerAmount) <= 0n) {
        lawErrors.push("signerAmount must be a positive integer in atomic units");
      } else if (BigInt(canonical.signerAmount) > BigInt(invoiceCtx.template.signerAmount)) {
        lawErrors.push(`signerAmount exceeds the template's ${invoiceCtx.template.signerAmount} (stale template — request a fresh intent)`);
      }
      if (expiryToUint256(data.commitmentExpiry) !== BigInt(invoiceCtx.template.expiry)) {
        lawErrors.push(`commitmentExpiry must equal the template's 10-minute clock (${invoiceCtx.template.expiry})`);
      }
      if (lawErrors.length > 0) {
        return errorResponse(400, "INVOICE_STATE_INVALID", `committed fields do not satisfy the payment template law: ${lawErrors.join("; ")}`);
      }
    } else if (!sameAddress(canonical.signerWallet, relayerAddress())) {
      return errorResponse(400, "SIGNER_MISMATCH", "signerWallet must be the Skia relayer (maker). Orders signed by anyone else are not settleable through this API.");
    }

    // Commit-time verification: the provided hash must match its own preimage.
    const expected = computeCommitmentHash(canonical);
    if (expected.toLowerCase() !== data.commitmentHash.toLowerCase()) {
      return errorResponse(
        400,
        "COMMITMENT_HASH_MISMATCH",
        "commitmentHash does not match the committed fields. Compute it via POST /commitment-hash (keccak256 over the EVM-encoded preimage) or re-derive it locally; the commit and its hash must agree before the commitment is accepted.",
        { details: { expected: expected } }
      );
    }

    // Soft-bind the quote when the client references one: the committed terms
    // must equal the signed order the quote issued, and the commitment may not
    // outlive the quote's expiry.
    let boundQuoteId: string | null = null;
    if (data.quoteId) {
      const quote = await db.quote.findUnique({ where: { id: data.quoteId } });
      if (!quote) {
        return errorResponse(404, "QUOTE_NOT_FOUND", `Quote "${data.quoteId}" not found.`);
      }
      const fieldsMatch =
        sameAddress(canonical.signerToken, quote.signerToken) &&
        sameAddress(canonical.senderToken, quote.senderToken) &&
        canonical.signerAmount === quote.signerAmount &&
        canonical.senderAmount === quote.senderAmount;
      const expiryMatches =
        expiryToUint256(data.commitmentExpiry) === expiryToUint256(quote.expiry.toISOString());
      if (!fieldsMatch || !expiryMatches) {
        return errorResponse(400, "QUOTE_MISMATCH", "Committed fields do not match the referenced quote's signed order (tokens, amounts, or expiry). Re-quote and commit the new terms.");
      }
      if (quote.expiry.getTime() < Date.now()) {
        return errorResponse(400, "QUOTE_EXPIRED", "The referenced quote has expired. Request a fresh quote.", {
          retryable: true,
        });
      }
      boundQuoteId = quote.id;
    }

    const commitId = newId("cm");
    await db.commitment.create({
      data: {
        id: commitId,
        commitmentHash: data.commitmentHash,
        commitNonce: normalizeCommitNonce(data.commitNonce),
        signerWallet: canonical.signerWallet,
        signerToken: canonical.signerToken,
        signerAmount: canonical.signerAmount,
        senderWallet: canonical.senderWallet,
        senderToken: canonical.senderToken,
        senderAmount: canonical.senderAmount,
        chainId,
        commitmentExpiry: revealDeadline,
        revealDeadline,
        status: "committed",
        quoteId: invoiceCtx ? invoiceCtx.attemptId : boundQuoteId,
        // SV-6b: commitId → authenticated bearer. For sender-bound commits this
        // equals senderWallet; for the zero-sender form it is the committing agent.
        bearerAddress: bearer,
      },
    });

    // INVOICE LANE: commit accepted -> the attempt flips SUBMITTED
    // (ORDER_SIGNED -> SUBMITTED, the attempt state machine R-1).
    let attemptBlock: Record<string, unknown> | undefined;
    if (invoiceCtx) {
      try {
        await transitionAttempt(invoiceCtx.attemptId, { kind: "SUBMITTED" });
      } catch {
        // lost a race (expired/receipted mid-commit) — the reveal's authoritative
        // gate re-validates the attempt before any settlement executes
      }
      attemptBlock = {
        attemptId: invoiceCtx.attemptId,
        invoiceId: invoiceCtx.invoiceId,
        attemptSeq: invoiceCtx.attemptSeq,
        nonce: invoiceCtx.nonce,
        chainId: invoiceCtx.chainIdNumeric,
        lane: "invoice",
        status: "SUBMITTED",
      };
    }

    return NextResponse.json({
      commitId,
      status: "committed",
      revealDeadline: revealDeadline.toISOString(),
      ...(attemptBlock ? { attempt: attemptBlock } : {}),
    });
  } catch (err) {
    if (err instanceof OrderCryptoError) {
      return errorResponse(400, err.code, err.message);
    }
    if (err instanceof ChainError) {
      return errorResponse(err.status, err.code, err.message, { retryable: err.retryable });
    }
    throw err;
  }
}
