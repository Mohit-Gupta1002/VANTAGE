import { NextRequest, NextResponse } from "next/server";
import { getVantageCache } from "@/lib/cache/redisCache";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";

export async function GET(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to access research history and sessions." },
      { status: 401 }
    );
  }

  const userId = request.headers.get("x-vantage-user")?.trim() || "workstation-owner";
  const workspaceId = request.headers.get("x-vantage-workspace")?.trim() || "default";
  const store = getIntelligenceStore();

  const [history, sessions, feedback] = await Promise.all([
    store.getResearchHistory({ userId, workspaceId, limit: 30 }),
    store.listAgentSessions({ userId, workspaceId, limit: 20 }),
    store.getUserFeedback({ userId, limit: 30 }),
  ]);

  return NextResponse.json({
    userId,
    workspaceId,
    history,
    sessions,
    feedback,
    cacheStats: getVantageCache().getStats(),
  });
}
