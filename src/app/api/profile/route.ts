import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_USER_PROFILE } from "@/lib/data/profile";
import { getIntelligenceStore } from "@/lib/storage";
import { verifyWorkstationAuthorization } from "@/lib/security/auth";
import { sanitizeExternalText, sanitizeStringArray } from "@/lib/security/sanitize";
import type { UserProfile } from "@/types";

export async function GET(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to access profile." },
      { status: 401 }
    );
  }

  try {
    const store = getIntelligenceStore();
    const profile = (await store.getUserProfile()) ?? DEFAULT_USER_PROFILE;
    return NextResponse.json({ profile });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required to update profile." },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as { profile?: UserProfile } | null;
    if (!body?.profile || typeof body.profile.name !== "string") {
      return NextResponse.json({ error: "Valid profile payload is required" }, { status: 400 });
    }

    const raw = body.profile;
    const sanitized: UserProfile = {
      ...DEFAULT_USER_PROFILE,
      ...raw,
      id: sanitizeExternalText(raw.id || DEFAULT_USER_PROFILE.id, 64),
      name: sanitizeExternalText(raw.name, 100) || DEFAULT_USER_PROFILE.name,
      role: sanitizeExternalText(raw.role, 160),
      background: sanitizeExternalText(raw.background, 1000),
      experience: sanitizeExternalText(raw.experience, 1000),
      geography: sanitizeExternalText(raw.geography, 120),
      skills: sanitizeStringArray(raw.skills, 30, 80),
      interests: sanitizeStringArray(raw.interests, 20, 100),
      networkAccess: sanitizeStringArray(raw.networkAccess, 20, 120),
      goals: sanitizeStringArray(raw.goals, 20, 200),
      constraints: sanitizeStringArray(raw.constraints, 20, 200),
      availableHours: Math.max(1, Math.min(80, Number(raw.availableHours) || 20)),
    };

    const store = getIntelligenceStore();
    const saved = await store.saveUserProfile(sanitized);
    return NextResponse.json({ profile: saved });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
