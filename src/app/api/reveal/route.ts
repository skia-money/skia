import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import {
  AirSwapOrder,
  ChainId,
  RevealResponse,
  TOKEN_REFERENCE_RATE,
  TokenSymbol,
  ZERO_ADDRESS,
} from "@/lib/wallet-types";
import { errorResponse, forbidden, authenticateRequest, sameAddress, unauthorized } from "@/lib/server/auth";
import {
  computeCommitmentHash,
  OrderCryptoError,
  relayerAddress,
  verifyOrderSignature,
} from "@/lib/server/order-crypto";
import { fromBaseUnits, formatDecimal, resolveTokenRef } from "@/lib/server/quote-math";
import { recordVolumeAndRecomputeTierTx } from "@/lib/server/tier";
import { fakeTxHash, newId } from "@/lib/server/ids";
import { isChainBacked } from "@/lib/server/chain/network";
import { settleOnChain } from "@/lib/server/chain/settlement";
import { settleSmartWalletSwap } from "@/lib/server/chain/smart-account";
import { sponsoredOpRecorder } from "@/lib/server/smart-wallets";
import { explorerUrl, resolveTokenAddress, tokenDecimals } from "@/lib/server/chain/tokens";
import { ChainError } from "@/lib/server/chain/errors";
import { settleInvoiceSwap } from "@/lib/server/chain/settlement";
import { activeChainFacts, buildOrderTemplate } from "@/lib/server/payment-intent";
import { receiptAttempt, transitionAttempt, loadReceivable } from "@/lib/server/invoice-ledger";
import { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

const orderSchema = z.object({
  nonce: z.string().min(1),
  expiry: z.string().min(1),
  signerWallet: z.string().min(1),
  signerToken: z.string().min(1),
  signerAmount: z.string().min(1),
  protocolFee: z.string().min(1),
  senderWallet: z.string().min(1),
  senderToken: z.string().min(1),
  senderAmount: z.string().min(1),
  signature: z.string(),
  signatureType: z.number().int(),
});

const revealSchema = z.object({
  commitId: z.string().min(1),
  order: orderSchema,
  // WORK-ORDER STEP 3 (additive): reveal a payment ATTEMPT (invoice lane).
  // Absent -> the quote flow below is BYTE-IDENTICAL to pre-step-3 behavior.
  attemptId: z.string().min(1).optional(),
});

/**
 * SV-2 — transactional claim TTL. A settlement that crashed between the claim
 * (status "settling") and the finalize/flip leaves the row stuck; after this
 * window a retry may RECLAIM the claim (crash recovery). The window is well
 * beyond any real settlement (the on-chain path receipt-verifies before the
 * 200) while short enough that an agent retry loop recovers promptly.
 */
const REVEAL_CLAIM_TTL_MS = 180_000;

class SettlementError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

/**
 * POST /reveal — verify the commit/reveal pair and settle the swap.
 *
 * Once-only is a SERVER invariant (SV-2, landed 2026-11-18): exactly one
 * reveal wins a transactional CLAIM (guarded `updateMany` on status) before
 * any settlement executes; losers get ALREADY_REVEALED, a failed settlement
 * RELEASES the claim, and a crashed one is reclaimable after the TTL. The
 * expiry-flip race is folded into the same claim.
 *
 * SV-3 (landed 2026-11-18): the optional Idempotency-Key header is a
 * response-replay AID, never the correctness mechanism — same-key-same-body
 * replays are answered from the stored response; same-key-different-body/caller
 * → 400 IDEMPOTENCY_REUSED.
 *
 * SV-6b (landed 2026-11-18): the zero-sender permissionless form (order
 * signed with senderWallet = 0x0 as-signed) reveals only against the
 * commit-time commitId → bearer binding; the binding bearer's key settles via
 * swapAnySender() (entryPoint resolved from the STORED commit sender).
 *
 * Item-4 dual mode:
 *   - BACKED chain (arbitrum -> active settlement network): settlement is a
 *     REAL SwapERC20 transaction. The taker's server-custodial testnet key
 *     executes swap()/swapAnySender() against the deployed contract; the
 *     response carries the receipt-confirmed txHash. SQLite rows are updated
 *     as an exact-delta AUDIT TRAIL only — the chain is the source of truth.
 *   - Non-backed chains: the DB-settlement path (real crypto, DB movement,
 *     simulated txHash), clearly labeled onChain: false.
 */
export async function POST(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = revealSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "RevealRequest requires commitId and a full 11-field AirSwapOrder.", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }
  const { commitId, order: rawOrder } = parsed.data;

  // ------------------------------------------------------------------
  // WORK-ORDER STEP 3 — INVOICE REVEAL BRANCH (additive). attemptId routes
  // the reveal onto the payment-attempt lane: the commitment bound to the
  // attempt (commitment.quoteId == attemptId, set at commit), the revealed
  // order must be the DEBTOR-SIGNED template (the signature IS the payment's
  // signature), settlement runs creditor-executed swap() (settleInvoiceSwap),
  // and the Swap receipt drives receiptAttempt — RECEIPTED + the PAYMENT
  // ledger event, completing the invoiceId <-> attempt <-> nonce <-> txHash
  // <-> chainId mapping. The quote flow below is untouched when attemptId is
  // absent. Idempotency posture: the attempt's terminality IS the once-only
  // answer (a retry after receipt hits RECEIPTED 409 — one settlement receipt
  // per attempt; no SV-3 response store on this lane).
  // ------------------------------------------------------------------
  if (parsed.data.attemptId) {
    return revealInvoiceAttempt({
      bearer,
      commitId,
      attemptId: parsed.data.attemptId,
      rawOrder,
    });
  }

  // Sender-bound gate (body-only check, preserved ahead of the 404 lookup).
  const zeroSender = sameAddress(rawOrder.senderWallet, ZERO_ADDRESS);
  if (!zeroSender && !sameAddress(bearer, rawOrder.senderWallet)) {
    return forbidden("Authenticated agent must equal AirSwapOrder.senderWallet (the taker, msg.sender at settlement).");
  }

  const commitment = await db.commitment.findUnique({ where: { id: commitId } });
  if (!commitment) {
    return errorResponse(404, "COMMIT_NOT_FOUND", `No commitment found for commitId "${commitId}".`);
  }

  // SV-6b binding gate: a zero-sender commitment reveals only for the bearer
  // that committed it; a sender-bound commitment double-checks its binding.
  if (zeroSender) {
    if (!commitment.bearerAddress || !sameAddress(bearer, commitment.bearerAddress)) {
      return forbidden("Zero-sender commitment: only the authenticated bearer that committed this commitId may reveal it (commitId → bearer binding, SV-6b).");
    }
  } else if (commitment.bearerAddress && !sameAddress(bearer, commitment.bearerAddress)) {
    return forbidden("This commitment is bound to a different authenticated bearer (commitId → bearer binding, SV-6b).");
  }

  const chainId = commitment.chainId as ChainId;

  // Canonicalize the order to EVM forms (resolved token addresses) so hashing,
  // signature verification, and the audit row all agree.
  const signerRef = resolveTokenRef(rawOrder.signerToken, chainId);
  const senderRef = resolveTokenRef(rawOrder.senderToken, chainId);
  if (!signerRef || !senderRef) {
    return errorResponse(400, "UNSUPPORTED_TOKEN", "Order token addresses do not resolve to supported tokens on the commitment chain.");
  }
  const order: AirSwapOrder = {
    ...rawOrder,
    // Network-aware canonicalization: DEPLOYED mock addresses on the backed
    // chain (must match the commit-time preimage exactly), synthetic elsewhere.
    signerToken: resolveTokenAddress(chainId, signerRef.symbol),
    senderToken: resolveTokenAddress(chainId, senderRef.symbol),
  };

  // SV-3 idempotency lookup — BEFORE the once-only fast-fail, so a completed
  // commitment still replays its stored response for a same-key-same-body
  // retry ("answered from the stored response" must win over ALREADY_REVEALED).
  const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;
  let idem: { key: string; bodyHash: string } | null = null;
  if (idempotencyKey) {
    const bodyHash = createHash("sha256")
      .update(
        JSON.stringify({
          commitId,
          order: {
            nonce: order.nonce,
            expiry: order.expiry,
            signerWallet: order.signerWallet,
            signerToken: order.signerToken,
            signerAmount: order.signerAmount,
            protocolFee: order.protocolFee,
            senderWallet: order.senderWallet,
            senderToken: order.senderToken,
            senderAmount: order.senderAmount,
            signature: order.signature,
            signatureType: order.signatureType,
          },
        })
      )
      .digest("hex");
    const existing = await db.idempotencyKey.findUnique({ where: { key: idempotencyKey } });
    if (existing) {
      const sameBody = existing.bodyHash === bodyHash;
      const sameCaller = sameAddress(existing.bearerAddress, bearer);
      if (!sameBody || !sameCaller) {
        return errorResponse(400, "IDEMPOTENCY_REUSED", "This Idempotency-Key was already used for a DIFFERENT reveal (different body or caller). Same-key-same-body replays are answered from the stored response; use a fresh key for a different reveal.", {
          retryable: false,
        });
      }
      return NextResponse.json(JSON.parse(existing.responseBody), { status: existing.responseStatus });
    }
    idem = { key: idempotencyKey, bodyHash };
  }

  // Fast-fail on obviously-lost races. The AUTHORITATIVE gate is the
  // transactional claim below — this only short-circuits the cheap case, and
  // deliberately lets a stale "settling" claim through to the reclaim branch.
  // (Placed AFTER the SV-3 lookup so a keyed replay of a completed reveal
  // returns the stored response instead of this 400.)
  const claimReclaimable =
    commitment.status === "settling" &&
    commitment.settlingAt !== null &&
    commitment.settlingAt.getTime() < Date.now() - REVEAL_CLAIM_TTL_MS;
  if (commitment.status !== "committed" && !claimReclaimable) {
    return errorResponse(400, "ALREADY_REVEALED", `Commitment "${commitId}" is already ${commitment.status}. Each commitment can only be revealed once; if the original response was lost, look up the settled order via /wallets/{address}/orders instead of re-revealing.`);
  }

  // 1) Commitment binding: the revealed order fields must hash to the committed hash.
  let recomputed: string;
  try {
    recomputed = computeCommitmentHash({
      signerWallet: order.signerWallet,
      signerToken: order.signerToken,
      signerAmount: order.signerAmount,
      senderWallet: order.senderWallet,
      senderToken: order.senderToken,
      senderAmount: order.senderAmount,
      commitNonce: commitment.commitNonce,
      commitmentExpiry: commitment.commitmentExpiry.toISOString(),
    });
  } catch (err) {
    if (err instanceof OrderCryptoError) {
      return errorResponse(400, err.code, `Revealed order fields are not canonical EVM forms: ${err.message}`);
    }
    throw err;
  }
  if (recomputed.toLowerCase() !== commitment.commitmentHash.toLowerCase()) {
    return errorResponse(400, "HASH_MISMATCH", "The revealed order fields do not hash to the committed commitmentHash. The commit and reveal calls must carry identical signer/sender fields plus the same commitNonce and commitmentExpiry issued by POST /commitment-hash — a mismatch means the pair was tampered with or mixed up.");
  }

  // 2) Maker authenticity: only the relayer can be the signer of a settleable order.
  if (!sameAddress(order.signerWallet, relayerAddress())) {
    return errorResponse(400, "SIGNER_MISMATCH", "order.signerWallet must be the Skia relayer (maker). This order was not signed by the relayer and cannot settle here.");
  }

  // 3) Maker signature (EIP-712, SwapERC20 v4): the settled order must be the
  //    signed order. The signed sender comes from the STORED commitment
  //    (as-signed at commit — SV-6b): a zero-address sender is a permissionless
  //    order and settlement resolves to swapAnySender() from the binding bearer.
  if (order.signatureType !== 0) {
    return errorResponse(400, "UNSUPPORTED_SIGNATURE_TYPE", "Only signatureType 0 (EIP-712) is supported.");
  }
  const quote = commitment.quoteId ? await db.quote.findUnique({ where: { id: commitment.quoteId } }) : null;
  if (!quote) {
    return errorResponse(400, "ORDER_SIGNATURE_INVALID", "No signed quote is bound to this commitment; settlement requires a relayer-signed order. Request a quote (GET/POST /quote), commit, then reveal.");
  }
  const signedSenderWallet = commitment.senderWallet;
  if (!sameAddress(signedSenderWallet, ZERO_ADDRESS) && !sameAddress(order.senderWallet, signedSenderWallet)) {
    return errorResponse(400, "ORDER_SENDER_MISMATCH", "The signed order binds a different taker (senderWallet). This quote was issued for a specific sender; request a quote for your own address.");
  }
  const recovered = await verifyOrderSignature(order, chainId, { signedSenderWallet });
  if (!recovered) {
    return errorResponse(400, "ORDER_SIGNATURE_INVALID", "The order's maker signature is invalid for these fields (SwapERC20 v4 EIP-712). Reveal the order exactly as issued in quote.unsignedIntent.");
  }

  const soldDecimals = tokenDecimals(chainId, senderRef.symbol);
  const boughtDecimals = tokenDecimals(chainId, signerRef.symbol);
  const soldDecimal = fromBaseUnits(order.senderAmount, soldDecimals);
  const boughtDecimal = fromBaseUnits(order.signerAmount, boughtDecimals);

  const layer = (quote.layer ?? "edge") as "sovereign" | "edge";
  const backed = isChainBacked(chainId);

  // ------------------------------------------------------------------
  // SV-2 TRANSACTIONAL CLAIM — the once-only gate. Exactly one concurrent
  // reveal flips committed→settling (or reclaims a TTL-stale claim); the
  // deadline check is folded into the same guarded update, closing the
  // expiry-flip race. Losers read the post-claim state and get the honest
  // ALREADY_REVEALED / COMMIT_EXPIRED answer.
  // ------------------------------------------------------------------
  const claimTime = new Date();
  const claim = await db.commitment.updateMany({
    where: {
      id: commitment.id,
      OR: [
        { status: "committed", revealDeadline: { gt: claimTime } },
        {
          status: "settling",
          settlingAt: { lt: new Date(claimTime.getTime() - REVEAL_CLAIM_TTL_MS) },
        },
      ],
    },
    data: { status: "settling", settlingAt: claimTime },
  });
  if (claim.count === 0) {
    const fresh = await db.commitment.findUnique({ where: { id: commitment.id } });
    if (fresh && fresh.status === "committed") {
      // The claim failed only because the deadline passed — flip expired.
      await db.commitment.updateMany({
        where: { id: commitment.id, status: "committed" },
        data: { status: "expired" },
      });
      return errorResponse(410, "COMMIT_EXPIRED", "Reveal window has passed; the commitment expired. Request a fresh quote.");
    }
    return errorResponse(400, "ALREADY_REVEALED", `Commitment "${commitId}" is ${fresh?.status ?? "unavailable"} — exactly one reveal wins the transactional claim (SV-2). If the original response was lost, look up the settled order via /wallets/{address}/orders instead of re-revealing.`);
  }

  /** Release a held claim on settlement failure so the agent can retry. */
  const releaseClaim = async () => {
    await db.commitment
      .updateMany({
        where: { id: commitment.id, status: "settling", settlingAt: claimTime },
        data: { status: "committed", settlingAt: null },
      })
      .catch(() => {});
  };

  // The taker at settlement: for the zero-sender form, the BINDING BEARER's
  // key executes (swapAnySender: caller-becomes-taker); sender-bound settles
  // from the sender's own key as before. The Order row still records the
  // order AS SIGNED (hash fidelity — senderWallet 0x0 stays 0x0).
  const takerAddress = zeroSender ? bearer : order.senderWallet;

  // ------------------------------------------------------------------
  // ON-CHAIN settlement (backed chain): execute the REAL swap first —
  // the chain decides, SQLite follows.
  // ------------------------------------------------------------------
  let txHash = "";
  let blockNumber: number | undefined;
  let entryPoint: "swap" | "swapAnySender" | undefined;
  let explorer: string | null = null;

  if (backed) {
    const walletRow = await db.wallet.findUnique({ where: { address: takerAddress } });
    if (!walletRow || walletRow.custody !== "server-custodial" || !walletRow.privateKey) {
      await releaseClaim();
      return errorResponse(
        400,
        "SETTLEMENT_REQUIRES_CUSTODIAL_WALLET",
        `On-chain settlement on ${chainId} needs a server-custodial testnet wallet (a real key that can sign the settlement transaction). Create a new wallet in the app; legacy simulated wallets can still trade on the other chains.`,
        { retryable: false }
      );
    }
    try {
      if (walletRow.walletType === "smart") {
        // -----------------------------------------------------------------
        // Step 3 — ERC-4337 path: the SKIA ACCOUNT settles. ONE sponsored
        // UserOperation = [approve(senderToken), swap/swapAnySender] through
        // the canonical EntryPoint; msg.sender inside SwapERC20 is the
        // account. Gas is paid by SkiaPaymaster — the taker never holds gas.
        // -----------------------------------------------------------------
        if (!walletRow.accountSalt) {
          return errorResponse(500, "SMART_WALLET_CORRUPT", "Smart wallet row is missing its accountSalt.", { retryable: false });
        }
        const settled = await settleSmartWalletSwap({
          order,
          signedSenderWallet,
          ownerPrivateKey: walletRow.privateKey,
          accountSalt: BigInt(walletRow.accountSalt),
          recordSponsored: sponsoredOpRecorder(walletRow.id, "swap"),
        });
        txHash = settled.txHash;
        blockNumber = settled.blockNumber;
        entryPoint = settled.entryPoint;
        explorer = explorerUrl("tx", txHash);
        console.log(
          `[reveal] ON-CHAIN (4337) settlement ${settled.entryPoint} tx=${txHash} block=${blockNumber} userOpHash=${settled.userOpHash}`
        );
      } else {
        // Step-1 EOA path — UNTOUCHED (the sovereignty escape hatch).
        const settled = await settleOnChain({ order, signedSenderWallet, userPrivateKey: walletRow.privateKey });
        txHash = settled.txHash;
        blockNumber = settled.blockNumber;
        entryPoint = settled.entryPoint;
        explorer = explorerUrl("tx", txHash);
        console.log(`[reveal] ON-CHAIN settlement ${settled.entryPoint} tx=${txHash} block=${blockNumber}`);
      }
    } catch (err) {
      await releaseClaim();
      if (err instanceof ChainError) {
        return errorResponse(err.status, err.code, err.message, { retryable: err.retryable });
      }
      throw err;
    }
  }

  // ------------------------------------------------------------------
  // DB: audit trail (on-chain path) or authoritative settlement (legacy).
  // ------------------------------------------------------------------
  let orderId = "";
  if (!backed) {
    txHash = fakeTxHash();
  }
  try {
    orderId = await db.$transaction(async (tx) => {
      const wallet = await tx.wallet.findUnique({ where: { address: takerAddress } });
      if (!wallet) {
        throw new SettlementError(400, "INSUFFICIENT_BALANCE", "Sender wallet is not registered; cannot settle.");
      }

      if (backed) {
        // AUDIT ONLY: exact deltas from the settled order. The chain is the
        // source of truth; the next summary read reconciles via multicall.
        await auditDelta(tx, wallet.id, senderRef.chain, senderRef.symbol, soldDecimal, "sub");
        await auditDelta(tx, wallet.id, signerRef.chain, signerRef.symbol, boughtDecimal, "add");
      } else {
        // LEGACY path: DB IS the ledger for simulated chains.
        const sellRow = await tx.balance.findUnique({
          where: {
            walletId_chain_token: {
              walletId: wallet.id,
              chain: senderRef.chain,
              token: senderRef.symbol,
            },
          },
        });
        const sellBalance = parseFloat(sellRow?.amount ?? "0");
        const soldAmount = parseFloat(soldDecimal);
        if (!sellRow || sellBalance < soldAmount) {
          throw new SettlementError(
            400,
            "INSUFFICIENT_BALANCE",
            `Insufficient ${senderRef.symbol} balance on ${chainId}: have ${formatDecimal(sellBalance)}, need ${soldDecimal}.`
          );
        }
        await tx.balance.update({
          where: { id: sellRow.id },
          data: { amount: formatDecimal(sellBalance - soldAmount) },
        });

        const buyRow = await tx.balance.findUnique({
          where: {
            walletId_chain_token: {
              walletId: wallet.id,
              chain: signerRef.chain,
              token: signerRef.symbol,
            },
          },
        });
        const boughtAmount = parseFloat(boughtDecimal);
        if (buyRow) {
          await tx.balance.update({
            where: { id: buyRow.id },
            data: { amount: formatDecimal(parseFloat(buyRow.amount) + boughtAmount) },
          });
        } else {
          await tx.balance.create({
            data: {
              walletId: wallet.id,
              chain: signerRef.chain,
              token: signerRef.symbol,
              amount: formatDecimal(boughtAmount),
            },
          });
        }
      }

      const orderRowId = newId("ord");
      await tx.order.create({
        data: {
          id: orderRowId,
          commitId: commitment.id,
          quoteId: commitment.quoteId ?? null,
          chainId,
          nonce: order.nonce,
          expiry: order.expiry,
          signerWallet: order.signerWallet,
          signerToken: order.signerToken,
          signerAmount: order.signerAmount,
          protocolFee: order.protocolFee,
          senderWallet: order.senderWallet,
          senderToken: order.senderToken,
          senderAmount: order.senderAmount,
          signature: order.signature,
          signatureType: order.signatureType,
          txHash,
          onChain: backed,
          blockNumber: blockNumber ?? null,
          layer,
        },
      });

      // SV-2 finalize: guarded flip settling→revealed (the claim is ours).
      await tx.commitment.updateMany({
        where: { id: commitment.id, status: "settling" },
        data: { status: "revealed" },
      });

      const soldUsd =
        parseFloat(soldDecimal) * (TOKEN_REFERENCE_RATE[senderRef.symbol as TokenSymbol] ?? 1);
      await recordVolumeAndRecomputeTierTx(tx, takerAddress, soldUsd, "volume threshold crossed");

      return orderRowId;
    });
  } catch (err) {
    await releaseClaim();
    if (err instanceof SettlementError) {
      return errorResponse(err.status, err.code, err.message, { retryable: false });
    }
    throw err;
  }

  const revealResponse: RevealResponse = {
    orderId,
    txHash,
    status: "executed",
    order,
    settlement: {
      chainId,
      soldToken: senderRef.symbol,
      soldAmount: soldDecimal,
      boughtToken: signerRef.symbol,
      boughtAmount: boughtDecimal,
    },
    onChain: backed,
    ...(blockNumber !== undefined ? { blockNumber } : {}),
    explorerUrl: explorer,
    ...(entryPoint ? { entryPoint } : {}),
  };

  // SV-3: store the response replay (an AID — its failure never affects
  // correctness; the settlement already happened).
  if (idem) {
    await db.idempotencyKey
      .create({
        data: {
          key: idem.key,
          commitId: commitment.id,
          bearerAddress: bearer,
          bodyHash: idem.bodyHash,
          responseStatus: 200,
          responseBody: JSON.stringify(revealResponse),
          expiresAt: commitment.revealDeadline,
        },
      })
      .catch((err) =>
        console.error("[reveal] idempotency store failed (aid only, correctness unaffected):", err)
      );
  }

  return NextResponse.json(revealResponse);
}

/** Audit-trail helper: apply an exact delta to a DB balance row (create if absent). */
async function auditDelta(
  tx: Prisma.TransactionClient,
  walletId: string,
  chain: ChainId,
  token: TokenSymbol,
  decimalDelta: string,
  direction: "add" | "sub"
): Promise<void> {
  const row = await tx.balance.findUnique({
    where: { walletId_chain_token: { walletId, chain, token } },
  });
  const cur = parseFloat(row?.amount ?? "0");
  const next = Math.max(0, direction === "add" ? cur + parseFloat(decimalDelta) : cur - parseFloat(decimalDelta));
  const amount = formatDecimal(next);
  if (row) {
    await tx.balance.update({ where: { id: row.id }, data: { amount } });
  } else {
    await tx.balance.create({ data: { walletId, chain, token, amount } });
  }
}

/* ==========================================================================
 * WORK-ORDER STEP 3 — THE INVOICE REVEAL (the mapping's completion point).
 * ========================================================================== */

interface RevealInvoiceArgs {
  bearer: string;
  commitId: string;
  attemptId: string;
  rawOrder: z.infer<typeof orderSchema>;
}

async function revealInvoiceAttempt(args: RevealInvoiceArgs): Promise<NextResponse> {
  const { bearer, commitId, attemptId } = args;
  const nowSeconds = Math.floor(Date.now() / 1000);

  const attempt = await db.paymentAttempt.findUnique({ where: { id: attemptId }, include: { invoice: true } });
  if (!attempt) {
    return errorResponse(404, "INVOICE_NOT_FOUND", `unknown attemptId "${attemptId}".`);
  }
  if (!sameAddress(bearer, attempt.invoice.debtor)) {
    return errorResponse(403, "INVOICE_PARTY_MISMATCH", "the authenticated agent must be the invoice DEBTOR to reveal its payment attempt.");
  }
  const commitment = await db.commitment.findUnique({ where: { id: commitId } });
  if (!commitment) {
    return errorResponse(404, "COMMIT_NOT_FOUND", `No commitment found for commitId "${commitId}".`);
  }
  if (commitment.quoteId !== attemptId) {
    return errorResponse(400, "COMMIT_ATTEMPT_MISMATCH", `commitment "${commitId}" is not bound to attempt "${attemptId}" (the commit must carry the same attemptId).`);
  }

  // Attempt terminality — the once-only answer on this lane.
  if (attempt.status === "RECEIPTED") {
    return errorResponse(409, "INVOICE_STATE_INVALID", `attempt "${attemptId}" is already RECEIPTED — one settlement receipt per attempt (tx ${attempt.txHash ?? "n/a"}); read the mapping via GET /api/invoices/${attempt.invoiceId}/payments.`);
  }
  if (attempt.status === "FAILED" || attempt.status === "EXPIRED") {
    return errorResponse(409, "INVOICE_STATE_INVALID", `attempt "${attemptId}" is ${attempt.status} (terminal) — a key never resurrects; request a fresh intent (next attemptSeq + fresh nonce, R-2).`);
  }
  if (attempt.status === "INTENT_CREATED") {
    return errorResponse(409, "INVOICE_STATE_INVALID", `attempt "${attemptId}" is INTENT_CREATED — bind the signed Order, commit it, then reveal.`);
  }

  // The 10-minute liveness clock (recomputed from mint — createdAt is stored).
  const mintSec = Math.floor(attempt.createdAt.getTime() / 1000);
  const expiredHere = nowSeconds > mintSec + INTENT_WINDOW_SECONDS_ROUTE;
  if (expiredHere) {
    try {
      await transitionAttempt(attempt.id, { kind: "EXPIRED" });
    } catch {
      // lost a race — the authoritative answer is the error below
    }
    return errorResponse(410, "COMMIT_EXPIRED", `the 10-minute settlement window passed (${mintSec + INTENT_WINDOW_SECONDS_ROUTE}); the attempt flipped EXPIRED — a fresh intent takes the next attemptSeq and a fresh nonce (R-2).`);
  }

  // Invoice terminality.
  const receivable = await loadReceivable(attempt.invoiceId, nowSeconds);
  if (receivable.status === "REJECTED" || receivable.status === "VOIDED" || receivable.status === "DEFAULTED" || receivable.status === "SETTLED") {
    return errorResponse(409, "INVOICE_STATE_INVALID", `invoice is ${receivable.status} (terminal) — no settlement (payments on terminal claims are recorded out-of-band, not through the intent service).`);
  }

  // Canonicalize the order to EVM forms (the same canonicalization the quote
  // lane applies) so hashing, signature verification and settlement agree.
  const chainId = commitment.chainId as ChainId;
  const signerRef = resolveTokenRef(args.rawOrder.signerToken, chainId);
  const senderRef = resolveTokenRef(args.rawOrder.senderToken, chainId);
  if (!signerRef || !senderRef) {
    return errorResponse(400, "UNSUPPORTED_TOKEN", "Order token addresses do not resolve to supported tokens on the commitment chain.");
  }
  const order: AirSwapOrder = {
    ...args.rawOrder,
    signerToken: resolveTokenAddress(chainId, signerRef.symbol),
    senderToken: resolveTokenAddress(chainId, senderRef.symbol),
  };

  // Commit binding: the revealed fields must hash to the committed hash
  // (shared gate with the quote lane — fail-fast before any claim/settlement).
  let recomputed: string;
  try {
    recomputed = computeCommitmentHash({
      signerWallet: order.signerWallet,
      signerToken: order.signerToken,
      signerAmount: order.signerAmount,
      senderWallet: order.senderWallet,
      senderToken: order.senderToken,
      senderAmount: order.senderAmount,
      commitNonce: commitment.commitNonce,
      commitmentExpiry: commitment.commitmentExpiry.toISOString(),
    });
  } catch (err) {
    if (err instanceof OrderCryptoError) {
      return errorResponse(400, err.code, `Revealed order fields are not canonical EVM forms: ${err.message}`);
    }
    throw err;
  }
  if (recomputed.toLowerCase() !== commitment.commitmentHash.toLowerCase()) {
    return errorResponse(400, "HASH_MISMATCH", "The revealed order fields do not hash to the committed commitmentHash.");
  }

  // Template law (the reveal is the authoritative gate — signature-closed:
  // the commitment hash forces revealed == committed, the debtor signature
  // forces committed == signed).
  const chain = activeChainFacts();
  const { template } = buildOrderTemplate({ attempt, receivable, chainId: chain.chainId, nowSeconds });
  const lawErrors: string[] = [];
  if (order.nonce !== attempt.nonce) lawErrors.push(`nonce ${order.nonce} is not this attempt's fresh nonce ${attempt.nonce} (R-2)`);
  if (!sameAddress(order.signerWallet, attempt.invoice.debtor)) lawErrors.push("signerWallet must be the DEBTOR");
  if (!sameAddress(order.senderWallet, attempt.invoice.issuer)) lawErrors.push("senderWallet must be the creditor (issuer)");
  if (order.senderAmount !== template.senderAmount) lawErrors.push(`senderAmount must be the round-trip dust leg (${template.senderAmount})`);
  if (!sameAddress(order.signerToken, template.signerToken)) lawErrors.push("signerToken must resolve to the template's token");
  if (!sameAddress(order.senderToken, template.senderToken)) lawErrors.push("senderToken must resolve to the claim currency token");
  if (order.protocolFee !== template.protocolFee) lawErrors.push(`protocolFee must be ${template.protocolFee}`);
  if (order.expiry !== template.expiry) lawErrors.push(`expiry must be the 10-minute clock (${template.expiry})`);
  if (!/^(0|[1-9][0-9]*)$/.test(order.signerAmount) || BigInt(order.signerAmount) <= 0n) {
    lawErrors.push("signerAmount must be a positive integer in atomic units");
  } else if (BigInt(order.signerAmount) > BigInt(receivable.outstanding) + BigInt(template.senderAmount)) {
    lawErrors.push(`signerAmount ${order.signerAmount} exceeds the template bound (outstanding ${receivable.outstanding} + dust ${template.senderAmount}) — stale template, fresh intent required`);
  }
  if (order.signatureType !== 0) lawErrors.push("signatureType must be 0 (EIP-712)");
  if (lawErrors.length > 0) {
    return errorResponse(400, "INVOICE_STATE_INVALID", `the revealed order does not satisfy the template law: ${lawErrors.join("; ")}`);
  }

  // THE SIGNATURE IS THE PAYMENT'S SIGNATURE — recover to the debtor.
  const recovered = await verifyOrderSignature(order, chainId);
  if (!recovered || !sameAddress(recovered, attempt.invoice.debtor)) {
    return errorResponse(400, "ORDER_SIGNATURE_INVALID", "the order signature does not recover to the DEBTOR over these exact fields (SwapERC20 v4 EIP-712).");
  }

  // SV-2 TRANSACTIONAL CLAIM — the same once-only gate as the quote lane.
  const claimTime = new Date();
  const claim = await db.commitment.updateMany({
    where: {
      id: commitment.id,
      OR: [
        { status: "committed", revealDeadline: { gt: claimTime } },
        { status: "settling", settlingAt: { lt: new Date(claimTime.getTime() - REVEAL_CLAIM_TTL_MS) } },
      ],
    },
    data: { status: "settling", settlingAt: claimTime },
  });
  if (claim.count === 0) {
    const fresh = await db.commitment.findUnique({ where: { id: commitment.id } });
    if (fresh && fresh.status === "committed") {
      await db.commitment.updateMany({ where: { id: commitment.id, status: "committed" }, data: { status: "expired" } });
      return errorResponse(410, "COMMIT_EXPIRED", "Reveal window has passed; the commitment expired.");
    }
    return errorResponse(400, "ALREADY_REVEALED", `Commitment "${commitId}" is ${fresh?.status ?? "unavailable"} — exactly one reveal wins the transactional claim (SV-2).`);
  }
  const releaseClaim = async () => {
    await db.commitment
      .updateMany({ where: { id: commitment.id, status: "settling", settlingAt: claimTime }, data: { status: "committed", settlingAt: null } })
      .catch(() => {});
  };

  // Creditor-executed settlement: the desk's relayer key runs swap()
  // (msg.sender == sender.wallet == creditor); the debtor's exact allowance
  // is granted with the debtor's TESTNET CUSTODIAL key (disclosed posture).
  const debtorRow = await db.wallet.findUnique({ where: { address: attempt.invoice.debtor } });
  if (!debtorRow || debtorRow.custody !== "server-custodial" || !debtorRow.privateKey) {
    await releaseClaim();
    return errorResponse(400, "SETTLEMENT_REQUIRES_CUSTODIAL_WALLET", "Invoice settlement on the active chain needs the debtor's server-custodial TESTNET key for the allowance leg (external debtors settle by executing their own orders — Phase 2).", { retryable: false });
  }

  let settled: { txHash: string; blockNumber: number; entryPoint: "swap" | "swapAnySender" };
  try {
    settled = await settleInvoiceSwap({ order, debtorPrivateKey: debtorRow.privateKey });
  } catch (err) {
    await releaseClaim();
    if (err instanceof ChainError) {
      // Definitive failures mark the attempt FAILED (recorded, nothing
      // corrupted); retryable ones leave it SUBMITTED for a re-reveal.
      if (!err.retryable) {
        try {
          await transitionAttempt(attempt.id, { kind: "FAILED", failureReason: `${err.code}: ${err.message}` });
        } catch {
          // status raced — nothing corrupted
        }
      }
      return errorResponse(err.status, err.code, err.message, { retryable: err.retryable });
    }
    throw err;
  }

  // THE RECEIPT — the Swap event completes the attempt and appends the
  // PAYMENT ledger event (one receipt per attempt; fresh nonce never reused).
  // Creditor netted (invoice currency): the signer leg MINUS the round-trip
  // dust leg — for swap-direct that is exactly the outstanding at template
  // time; swap-convert nets the current outstanding (the desk's R-6 conversion
  // book reconciles the payment-currency leg to invoice currency).
  const feeAmount = (BigInt(order.signerAmount) * BigInt(order.protocolFee)) / 10000n;
  const netAmount =
    attempt.templateId === "swap-convert"
      ? receivable.outstanding
      : (BigInt(order.signerAmount) - BigInt(order.senderAmount)).toString();
  const receipt = await receiptAttempt({
    attemptId: attempt.id,
    txHash: settled.txHash,
    receiptRefs: [
      `txHash:${settled.txHash}`,
      `blockNumber:${settled.blockNumber}`,
      `entryPoint:${settled.entryPoint}`,
      `signerWallet:${order.signerWallet}`,
      `senderWallet:${order.senderWallet}`,
      `signerToken:${order.signerToken}`,
      `signerAmount:${order.signerAmount}`,
      `senderToken:${order.senderToken}`,
      `senderAmount:${order.senderAmount}`,
      `protocolFeeAmount:${feeAmount}`,
      `nonce:${order.nonce}`,
      `chainId:${chain.chainIdNumeric}`,
    ],
    amount: netAmount,
    recordedAt: nowSeconds,
  });

  // SV-2 finalize: the claim flips settled→revealed (mirrors the quote lane).
  await db.commitment.updateMany({ where: { id: commitment.id, status: "settling" }, data: { status: "revealed" } });

  const updatedAttempt = await db.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  return NextResponse.json({
    lane: "invoice",
    orderId: null,
    txHash: settled.txHash,
    status: "executed",
    onChain: true,
    blockNumber: settled.blockNumber,
    explorerUrl: explorerUrl("tx", settled.txHash),
    settlement: {
      chainId: chain.chainIdNumeric,
      debtor: order.signerWallet,
      creditor: order.senderWallet,
      paymentToken: order.signerToken,
      paymentAmount: order.signerAmount,
      dustReturnLeg: order.senderAmount,
      protocolFeeAmount: feeAmount.toString(),
      creditorNetAmount: netAmount,
    },
    // THE MAPPING — invoiceId <-> attempt <-> nonce <-> txHash <-> chainId.
    mapping: {
      invoiceId: updatedAttempt.invoiceId,
      attemptId: updatedAttempt.id,
      attemptSeq: updatedAttempt.attemptSeq,
      nonce: updatedAttempt.nonce,
      chainId: updatedAttempt.chainId,
      txHash: updatedAttempt.txHash,
      orderDigest: updatedAttempt.orderDigest,
      status: updatedAttempt.status,
    },
    paymentEventId: receipt.paymentEventId,
    derivedResolveEventId: receipt.derivedResolveEventId ?? null,
    invoiceStatusAfter: receipt.status_after,
  });
}

/** Local re-declare to avoid importing the service module at the top (the
 *  existing byte-identical flow keeps its original import block). */
const INTENT_WINDOW_SECONDS_ROUTE = 600;
