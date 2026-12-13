import { NextRequest, NextResponse } from "next/server";
import {
  checkRateLimit,
  createSessionCookieValue,
  getClientIdentifier,
  getConfiguredAccessToken,
  SESSION_COOKIE_NAME,
  timingSafeMatch,
  verifyWorkstationAuthorization,
} from "@/lib/security/auth";

export async function GET(request: NextRequest) {
  const check = verifyWorkstationAuthorization(request);
  return NextResponse.json({
    authenticated: check.authorized,
    authRequired: check.authRequired,
    mode: check.mode,
  });
}

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(`auth:${getClientIdentifier(request)}`, 10, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many authentication attempts. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  const configuredToken = getConfiguredAccessToken();
  if (!configuredToken) {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: "Workstation authentication token is not configured on the server." },
        { status: 503 }
      );
    }
    const check = verifyWorkstationAuthorization(request);
    return NextResponse.json({
      authenticated: check.authorized,
      authRequired: false,
      mode: check.mode,
    });
  }

  const body = (await request.json().catch(() => null)) as { token?: string } | null;
  const candidate = body?.token?.trim() ?? "";

  if (!candidate || !timingSafeMatch(candidate, configuredToken)) {
    return NextResponse.json(
      { error: "Invalid workstation access token." },
      { status: 401 }
    );
  }

  const cookieValue = createSessionCookieValue();
  const response = NextResponse.json({
    authenticated: true,
    authRequired: true,
    mode: "session_cookie",
  });

  response.cookies.set(SESSION_COOKIE_NAME, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && request.nextUrl.protocol === "https:",
    path: "/",
    maxAge: 8 * 3600,
  });

  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ authenticated: false });
  response.cookies.delete(SESSION_COOKIE_NAME);
  return response;
}
