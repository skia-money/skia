import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest) {
  return NextResponse.json(
    {
      code: "NOT_IMPLEMENTED",
      message: "Rebate feature is feature-flagged off; planned for v1.8.0",
      retryable: false,
    },
    { status: 501 }
  );
}
