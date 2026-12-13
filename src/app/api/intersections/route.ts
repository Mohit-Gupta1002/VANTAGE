import { NextRequest, NextResponse } from "next/server";
import { analyzeDomainIntersection } from "@/lib/research/intersections";
import { getIntelligenceStore } from "@/lib/storage";
import type { DomainType } from "@/types";

interface IntersectionRequestBody {
  domainA?: DomainType;
  domainB?: DomainType;
  geography?: string;
  timeHorizon?: string;
  riskTolerance?: string;
  capital?: string;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as IntersectionRequestBody | null;
    if (!body?.domainA || !body?.domainB) {
      return NextResponse.json(
        { error: "domainA and domainB are required" },
        { status: 400 }
      );
    }

    const store = getIntelligenceStore();
    const hypothesis = await analyzeDomainIntersection(body.domainA, body.domainB, {
      geography: body.geography,
      timeHorizon: body.timeHorizon,
      riskTolerance: body.riskTolerance,
      capital: body.capital,
      store,
    });

    return NextResponse.json({ hypothesis });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to compute intersection hypothesis: ${message}` },
      { status: 500 }
    );
  }
}
