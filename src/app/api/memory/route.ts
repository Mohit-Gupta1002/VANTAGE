import { NextRequest, NextResponse } from "next/server";
import { getVantageCache } from "@/lib/cache/redisCache";
import { AgentMemoryStore } from "@/lib/memory/agentMemoryStore";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import type { MemoryTier } from "@/types";

function getUserScope(request: NextRequest): { userId: string; workspaceId: string } {
  const userId = request.headers.get("x-vantage-user")?.trim() || "workstation-owner";
  const workspaceId = request.headers.get("x-vantage-workspace")?.trim() || "default";
  return { userId, workspaceId };
}

export async function GET(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required for agent memory access." },
      { status: 401 }
    );
  }

  const { userId, workspaceId } = getUserScope(request);
  const { searchParams } = new URL(request.url);
  const tierParam = searchParams.get("tier") as MemoryTier | null;
  const onlyConfirmed = searchParams.get("confirmed") === "true";

  const memStore = new AgentMemoryStore();
  const memories = await memStore.listMemories({
    userId,
    workspaceId,
    tier: tierParam ?? undefined,
    onlyConfirmed,
    limit: 100,
  });

  return NextResponse.json({
    userId,
    workspaceId,
    memories,
    cacheStats: getVantageCache().getStats(),
  });
}

export async function POST(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to store memory." },
      { status: 401 }
    );
  }

  const { userId, workspaceId } = getUserScope(request);
  const body = (await request.json().catch(() => null)) as {
    tier?: MemoryTier;
    memoryKey?: string;
    content?: string;
    tags?: string[];
    provenance?: string;
    consentGranted?: boolean;
    confirmed?: boolean;
    retentionDays?: number;
  } | null;

  if (!body?.memoryKey?.trim() || !body?.content?.trim()) {
    return NextResponse.json({ error: "memoryKey and content are required." }, { status: 400 });
  }

  try {
    const memStore = new AgentMemoryStore();
    const entry = await memStore.upsertMemory({
      userId,
      workspaceId,
      tier: body.tier ?? "semantic",
      memoryKey: body.memoryKey.trim(),
      content: body.content.trim(),
      tags: body.tags ?? [],
      provenance: body.provenance ?? "user_preference_ui",
      consentGranted: Boolean(body.consentGranted),
      confirmed: Boolean(body.confirmed),
      retentionDays: body.retentionDays,
    });
    return NextResponse.json({ entry }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to persist memory." },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to edit memory." },
      { status: 401 }
    );
  }

  const { userId, workspaceId } = getUserScope(request);
  const body = (await request.json().catch(() => null)) as {
    id?: string;
    content?: string;
    confirmed?: boolean;
    tags?: string[];
  } | null;

  if (!body?.id) {
    return NextResponse.json({ error: "Memory id is required." }, { status: 400 });
  }

  const memStore = new AgentMemoryStore();
  const updated = await memStore.updateMemoryContent(body.id, userId, workspaceId, {
    content: body.content,
    confirmed: body.confirmed,
    tags: body.tags,
  });

  if (!updated) {
    return NextResponse.json({ error: "Memory entry not found for user/workspace." }, { status: 404 });
  }
  return NextResponse.json({ entry: updated });
}

export async function DELETE(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to delete memory." },
      { status: 401 }
    );
  }

  const { userId, workspaceId } = getUserScope(request);
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Query parameter id is required." }, { status: 400 });
  }

  const memStore = new AgentMemoryStore();
  const deleted = await memStore.deleteMemory(id, userId, workspaceId);
  if (!deleted) {
    return NextResponse.json({ error: "Memory entry not found for user/workspace." }, { status: 404 });
  }
  return NextResponse.json({ deleted: true, id });
}
