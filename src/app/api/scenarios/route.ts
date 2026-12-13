import { NextRequest, NextResponse } from "next/server";
import { getScenariosForTopic } from "@/lib/research";
import type { DomainType } from "@/types";

interface ScenariosRequestBody {
  topic?: string;
  domain?: DomainType;
  timeframe?: string;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as ScenariosRequestBody;
    const { topic, domain, timeframe } = body;

    let scenarios = getScenariosForTopic(topic, domain);

    if (timeframe && timeframe !== "All") {
      scenarios = scenarios.filter((s) => s.timeframe === timeframe);
    }

    return NextResponse.json({
      isDemo: true,
      note: "Exploratory scenario matrices represent structured strategic models, not verified live forecasts.",
      total: scenarios.length,
      scenarios,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to generate scenarios: ${message}` },
      { status: 500 }
    );
  }
}
