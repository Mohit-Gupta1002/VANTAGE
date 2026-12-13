import { NextRequest, NextResponse } from "next/server";
import { SEED_OPPORTUNITIES } from "@/lib/data/seed";
import { DEFAULT_USER_PROFILE } from "@/lib/data/profile";
import { calculateOpportunityScore, calculatePersonalFit } from "@/lib/scoring";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";
import type { UserProfile } from "@/types";

interface EvaluateRequestBody {
  customDimensions?: Partial<{
    evidenceQuality: number;
    problemStrength: number;
    timingMomentum: number;
    feasibility: number;
    valueCreation: number;
    strategicDifferentiation: number;
  }>;
  userProfile?: UserProfile;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = verifyWorkstationAuthorization(request);
    const store = getIntelligenceStore();
    const [storedOpp, storedProfile] = await Promise.all([
      store.getOpportunityById(id),
      auth.authorized ? store.getUserProfile() : Promise.resolve(null),
    ]);

    const opp = storedOpp ?? SEED_OPPORTUNITIES.find((o) => o.id === id);

    if (!opp) {
      return NextResponse.json(
        { error: `Opportunity with id '${id}' not found` },
        { status: 404 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as EvaluateRequestBody;
    const { customDimensions, userProfile } = body;
    const profile = userProfile || storedProfile || DEFAULT_USER_PROFILE;

    const updatedScores = customDimensions
      ? calculateOpportunityScore({
          evidenceQuality: customDimensions.evidenceQuality ?? opp.scores.evidenceQuality,
          problemStrength: customDimensions.problemStrength ?? opp.scores.problemStrength,
          timingMomentum: customDimensions.timingMomentum ?? opp.scores.timingMomentum,
          feasibility: customDimensions.feasibility ?? opp.scores.feasibility,
          valueCreation: customDimensions.valueCreation ?? opp.scores.valueCreation,
          strategicDifferentiation:
            customDimensions.strategicDifferentiation ?? opp.scores.strategicDifferentiation,
          sourceCount: opp.evidence.supportingSources.length,
        })
      : opp.scores;

    const personalFit = calculatePersonalFit({ ...opp, scores: updatedScores }, profile);

    return NextResponse.json({
      id: opp.id,
      scores: updatedScores,
      personalFit,
      evaluatedAt: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Evaluation failed: ${message}` },
      { status: 500 }
    );
  }
}
