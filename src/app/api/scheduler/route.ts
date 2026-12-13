import { NextRequest, NextResponse } from "next/server";
import {
  getProactiveIntelligenceBriefing,
  runScheduledMonitoringTick,
  updateMonitoringConfig,
  updateNotificationState,
} from "@/lib/scheduler/worker";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import type { MonitoringTopicKey } from "@/types";

export async function GET() {
  try {
    const snapshot = await getProactiveIntelligenceBriefing();
    return NextResponse.json(snapshot);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load proactive briefing." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to manage monitoring schedule or trigger jobs." },
      { status: 401 }
    );
  }

  const body = (await request.json().catch(() => null)) as {
    action?: "run_now" | "update_config";
    enabled?: boolean;
    intervalMinutes?: number;
    topics?: Partial<Record<MonitoringTopicKey, boolean>>;
    deadlineAlertWindowDays?: number;
    externalAlertsOptIn?: boolean;
    externalChannel?: "none" | "webhook" | "email_digest";
    externalTargetUrl?: string;
    externalMaxPerDay?: number;
  } | null;

  if (body?.action === "update_config" || body?.enabled !== undefined || body?.topics !== undefined) {
    const updatedConfig = await updateMonitoringConfig({
      enabled: body?.enabled,
      intervalMinutes: body?.intervalMinutes,
      topics: body?.topics as Record<MonitoringTopicKey, boolean> | undefined,
      deadlineAlertWindowDays: body?.deadlineAlertWindowDays,
      externalAlertsOptIn: body?.externalAlertsOptIn,
      externalChannel: body?.externalChannel,
      externalTargetUrl: body?.externalTargetUrl,
      externalMaxPerDay: body?.externalMaxPerDay,
    });
    const snapshot = await getProactiveIntelligenceBriefing();
    return NextResponse.json({ ...snapshot, config: updatedConfig });
  }

  const result = await runScheduledMonitoringTick({
    trigger: "manual_api",
    forceRun: true,
  });
  return NextResponse.json(result);
}

export async function PATCH(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to update notifications." },
      { status: 401 }
    );
  }

  const body = (await request.json().catch(() => null)) as {
    notificationId?: string;
    read?: boolean;
    dismissed?: boolean;
  } | null;

  if (!body?.notificationId) {
    return NextResponse.json({ error: "notificationId is required." }, { status: 400 });
  }

  await updateNotificationState(body.notificationId, {
    read: body.read,
    dismissed: body.dismissed,
  });
  const snapshot = await getProactiveIntelligenceBriefing();
  return NextResponse.json(snapshot);
}
