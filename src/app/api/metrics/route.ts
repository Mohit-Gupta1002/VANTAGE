import { NextRequest, NextResponse } from "next/server";
import {
  formatPrometheusMetrics,
  getTelemetrySnapshot,
} from "@/lib/observability/telemetry";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { getIntelligenceStore } from "@/lib/storage";

export async function GET(request: NextRequest) {
  if (process.env.NODE_ENV === "production") {
    const auth = verifyWorkstationAuthorization(request);
    if (!auth.authorized) {
      return NextResponse.json(
        { error: auth.reason ?? "Workstation authorization required for telemetry metrics." },
        { status: 401 }
      );
    }
  }

  const store = getIntelligenceStore();
  const snapshot = getTelemetrySnapshot(store);
  const { searchParams } = new URL(request.url);
  const wantsProm =
    searchParams.get("format") === "prometheus" ||
    (request.headers.get("accept") ?? "").includes("text/plain");

  if (wantsProm) {
    return new NextResponse(formatPrometheusMetrics(snapshot), {
      status: 200,
      headers: { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" },
    });
  }

  return NextResponse.json({ telemetry: snapshot });
}
