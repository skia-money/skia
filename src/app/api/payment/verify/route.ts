import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { SUPPORTED_TOKENS } from "@/lib/wallet-types";
import { errorResponse, authenticateRequest, unauthorized } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

const verifySchema = z.object({
  paymentId: z.string().min(1),
});

/** POST /payment/verify — idempotent x402 payment confirmation (simulated instant settlement). */
export async function POST(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "paymentId is required.");
  }

  const payment = await db.payment.findUnique({ where: { id: parsed.data.paymentId } });
  if (!payment) {
    return errorResponse(404, "PAYMENT_NOT_FOUND", `No payment found for id "${parsed.data.paymentId}".`);
  }

  const settled =
    payment.status === "pending"
      ? await db.payment.update({
          where: { id: payment.id },
          data: { status: "confirmed", confirmedAt: new Date() },
        })
      : payment;

  return NextResponse.json({
    paymentId: settled.id,
    payer: settled.payer,
    amount: settled.amount,
    currency: { tokenAddress: settled.tokenAddress, symbol: settled.symbol },
    status: settled.status,
    timestamp: (settled.confirmedAt ?? settled.createdAt).toISOString(),
    validatedAgainstSupportedTokens: (SUPPORTED_TOKENS as readonly string[]).includes(settled.symbol),
  });
}
