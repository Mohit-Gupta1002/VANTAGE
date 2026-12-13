import { NextRequest, NextResponse } from "next/server";
import { getVantageCache } from "@/lib/cache/redisCache";
import {
  resolveServerOperatorIdentity,
  verifyWorkstationAuthorization,
} from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";

export async function GET(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  const identity = resolveServerOperatorIdentity(request, auth);
  if (!identity.ok) {
    return NextResponse.json({ error: identity.error }, { status: identity.status });
  }

  const { userId, workspaceId } = identity;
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
