import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { errorResponse, authenticateRequest, unauthorized } from "@/lib/server/auth";
import { newId } from "@/lib/server/ids";

export const dynamic = "force-dynamic";

const schema = z.object({
  callbackUrl: z.string().url().refine((u) => u.startsWith("https://"), "callbackUrl must be an https URL"),
  events: z.array(z.string().min(1)).min(1),
  secretHint: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(400, "INVALID_PARAM", "callbackUrl (https) and a non-empty events array are required.", {
      details: { issues: parsed.error.issues.map((i) => i.message) },
    });
  }

  const created = await db.webhookSubscription.create({
    data: {
      id: newId("wh"),
      agentId: bearer,
      callbackUrl: parsed.data.callbackUrl,
      events: JSON.stringify(parsed.data.events),
      secretHint: parsed.data.secretHint ?? null,
    },
  });

  return NextResponse.json(
    {
      subscriptionId: created.id,
      createdAt: created.createdAt.toISOString(),
      events: parsed.data.events,
      callbackUrl: created.callbackUrl,
    },
    { status: 201 }
  );
}

export async function GET(req: NextRequest) {
  const bearer = authenticateRequest(req)?.address ?? null;
  if (!bearer) return unauthorized();

  const subs = await db.webhookSubscription.findMany({
    where: { agentId: bearer },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({
    subscriptions: subs.map((s) => ({
      subscriptionId: s.id,
      createdAt: s.createdAt.toISOString(),
      events: safeParseArray(s.events),
      callbackUrl: s.callbackUrl,
    })),
  });
}

function safeParseArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}
