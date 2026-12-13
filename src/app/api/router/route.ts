import { NextRequest, NextResponse } from "next/server";
import { selectHybridModelRoute } from "@/lib/models/hybridRouter";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import type { ModelTaskComplexity } from "@/types";

export async function POST(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  const body = (await request.json().catch(() => null)) as {
    taskType?: ModelTaskComplexity;
    privacySensitive?: boolean;
    maxLatencyMs?: number;
    maxCostUsd?: number;
    enableCloud?: boolean;
    browserNanoAvailable?: boolean;
  } | null;

  const decision = selectHybridModelRoute({
    taskType: body?.taskType ?? "local_classification",
    privacySensitive: Boolean(body?.privacySensitive),
    maxLatencyMs: body?.maxLatencyMs,
    maxCostUsd: body?.maxCostUsd,
    callerAuthorized: auth.authorized,
    enableCloud: body?.enableCloud ?? true,
    browserNanoAvailable: Boolean(body?.browserNanoAvailable),
  });

  return NextResponse.json({ decision });
}
