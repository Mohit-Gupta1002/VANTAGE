import { NextRequest, NextResponse } from "next/server";
import { SEED_OPPORTUNITIES } from "@/lib/data/seed";
import { DEFAULT_USER_PROFILE } from "@/lib/data/profile";
import { calculatePersonalFit } from "@/lib/scoring";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";

export async function GET(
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

    const profile = storedProfile ?? DEFAULT_USER_PROFILE;
    const enriched = {
      ...opp,
      personalFit: calculatePersonalFit(opp, profile),
    };

    return NextResponse.json({ opportunity: enriched });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to fetch opportunity: ${message}` },
      { status: 500 }
    );
  }
}
