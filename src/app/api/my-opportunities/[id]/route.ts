import { NextRequest, NextResponse } from "next/server";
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

interface PatchSavedBody {
  status?: OpportunityStatus;
  notes?: string;
  nextAction?: string;
  targetDate?: string;
  progress?: number;
  newExperiment?: {
    date?: string;
    hypothesis?: string;
    result?: string;
    learning?: string;
  };
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to update saved records." },
      { status: 401 }
    );
  }

  try {
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as PatchSavedBody | null;
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const store = getIntelligenceStore();
    const records = await store.getSavedOpportunities();
    const current = records.find((r) => r.id === id || r.opportunityId === id);

    if (!current) {
      return NextResponse.json(
        { error: `User opportunity record '${id}' not found` },
        { status: 404 }
      );
    }

    const nextProgress =
      body.progress !== undefined && !Number.isNaN(Number(body.progress))
        ? Math.max(0, Math.min(100, Number(body.progress)))
        : current.progress;

    const updated: UserOpportunityRecord = {
      ...current,
      status:
        body.status && VALID_STATUSES.includes(body.status) ? body.status : current.status,
      notes: body.notes !== undefined ? sanitizeExternalText(body.notes, 2000) : current.notes,
      nextAction:
        body.nextAction !== undefined
          ? sanitizeExternalText(body.nextAction, 400)
          : current.nextAction,
      targetDate:
        body.targetDate !== undefined
          ? sanitizeExternalText(body.targetDate, 40)
          : current.targetDate,
      progress: nextProgress,
      experiments: body.newExperiment
        ? [
            ...current.experiments,
            {
              id: `exp-${Date.now()}`,
              date:
                sanitizeExternalText(body.newExperiment.date, 30) ||
                new Date().toISOString().split("T")[0],
              hypothesis: sanitizeExternalText(body.newExperiment.hypothesis, 400),
              result: sanitizeExternalText(body.newExperiment.result, 400),
              learning: sanitizeExternalText(body.newExperiment.learning, 400),
            },
          ]
        : current.experiments,
      updatedAt: new Date().toISOString(),
    };

    await store.upsertSavedOpportunity(updated);

    return NextResponse.json({
      message: "Updated successfully",
      record: updated,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to update record: ${message}` },
      { status: 500 }
    );
  }
}
