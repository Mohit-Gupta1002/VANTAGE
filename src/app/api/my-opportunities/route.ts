import { NextRequest, NextResponse } from "next/server";
import { SAVED_OPPORTUNITIES_STORE } from "@/lib/data/savedStore";
import { SEED_OPPORTUNITIES } from "@/lib/data/seed";
import { getIntelligenceStore } from "@/lib/storage";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { sanitizeExternalText } from "@/lib/security/sanitize";
import type { OpportunityStatus, UserOpportunityRecord } from "@/types";

const VALID_STATUSES: OpportunityStatus[] = [
  "discovered",
  "investigating",
  "validating",
  "executing",
  "archived",
];

interface SaveOpportunityBody {
  opportunityId?: string;
  status?: OpportunityStatus;
  notes?: string;
  nextAction?: string;
  targetDate?: string;
}

export async function GET(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to view saved opportunities." },
      { status: 401 }
    );
  }

  try {
    const store = getIntelligenceStore();
    let records = await store.getSavedOpportunities();

    if (records.length === 0) {
      for (const seedRec of SAVED_OPPORTUNITIES_STORE) {
        await store.upsertSavedOpportunity(seedRec);
      }
      records = await store.getSavedOpportunities();
    }

    const persistedOpps = await store.getOpportunities({ includeExpired: true });
    const oppById = new Map(
      [...SEED_OPPORTUNITIES, ...persistedOpps].map((o) => [o.id, o])
    );

    const enriched = records.map((record) => ({
      ...record,
      opportunity: oppById.get(record.opportunityId) ?? null,
    }));

    return NextResponse.json({
      total: enriched.length,
      myOpportunities: enriched,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to load saved opportunities: ${message}` },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to save opportunities." },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as SaveOpportunityBody | null;
    const opportunityId = sanitizeExternalText(body?.opportunityId, 120);

    if (!opportunityId) {
      return NextResponse.json(
        { error: "opportunityId is required" },
        { status: 400 }
      );
    }

    const status: OpportunityStatus =
      body?.status && VALID_STATUSES.includes(body.status) ? body.status : "discovered";
    const notes = sanitizeExternalText(body?.notes ?? "", 2000);
    const nextAction = sanitizeExternalText(body?.nextAction ?? "", 400);
    const targetDate = sanitizeExternalText(body?.targetDate ?? "", 40);

    const store = getIntelligenceStore();
    const existingRecords = await store.getSavedOpportunities();
    const existing = existingRecords.find((r) => r.opportunityId === opportunityId);
    const now = new Date().toISOString();

    if (existing) {
      const updated: UserOpportunityRecord = {
        ...existing,
        status: body?.status ? status : existing.status,
        notes: body?.notes !== undefined ? notes : existing.notes,
        nextAction: nextAction || existing.nextAction,
        targetDate: targetDate || existing.targetDate,
        updatedAt: now,
      };
      await store.upsertSavedOpportunity(updated);
      return NextResponse.json({
        message: "Updated saved opportunity",
        record: updated,
      });
    }

    const newRecord: UserOpportunityRecord = {
      id: `user-opp-${Date.now()}`,
      opportunityId,
      status,
      notes,
      nextAction: nextAction || "Verify eligibility criteria and run initial validation check.",
      targetDate: targetDate || new Date(Date.now() + 14 * 86_400_000).toISOString().split("T")[0],
      progress: 0,
      experiments: [],
      createdAt: now,
      updatedAt: now,
    };

    await store.upsertSavedOpportunity(newRecord);

    return NextResponse.json(
      {
        message: "Opportunity saved to tracker",
        record: newRecord,
      },
      { status: 201 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to save opportunity: ${message}` },
      { status: 500 }
    );
  }
}
