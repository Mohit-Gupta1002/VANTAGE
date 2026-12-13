import { NextRequest, NextResponse } from "next/server";
import {
  executeVantageMcpTool,
  READONLY_MCP_TOOL_NAMES,
  STATE_CHANGING_MCP_TOOL_NAMES,
} from "@/lib/mcp/tools";
import {
  checkRateLimit,
  getClientIdentifier,
  resolveServerOperatorIdentity,
  verifyWorkstationAuthorization,
} from "@/lib/security/auth";

export async function GET(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.reason ?? "Authentication required for internal MCP registry." },
      { status: 401 }
    );
  }
  return NextResponse.json({
    server: "vantage-mcp",
    version: "0.3.0",
    readOnlyTools: READONLY_MCP_TOOL_NAMES,
    approvalGatedTools: STATE_CHANGING_MCP_TOOL_NAMES,
  });
}

export async function POST(request: NextRequest) {
  const auth = verifyWorkstationAuthorization(request);
  const identity = resolveServerOperatorIdentity(request, auth);
  if (!identity.ok) {
    return NextResponse.json({ error: identity.error }, { status: identity.status });
  }

  const rate = checkRateLimit(`mcp:${getClientIdentifier(request)}`, 90, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "MCP tool execution rate limit exceeded." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  const body = (await request.json().catch(() => null)) as {
    toolName?: string;
    args?: Record<string, unknown>;
    humanApproved?: boolean;
  } | null;

  if (!body?.toolName || typeof body.toolName !== "string") {
    return NextResponse.json({ error: "toolName string is required" }, { status: 400 });
  }

  const result = await executeVantageMcpTool(body.toolName, body.args ?? {}, {
    authorized: auth.authorized,
    humanApproved: Boolean(body.humanApproved),
    actor: auth.mode,
    userId: identity.userId,
    workspaceId: identity.workspaceId,
  });

  const statusCode =
    result.status === "blocked_unauthorized"
      ? 403
      : result.status === "blocked_approval"
      ? 409
      : result.status === "blocked_injection" || result.status === "validation_error"
      ? 400
      : result.status === "not_found"
      ? 404
      : 200;

  return NextResponse.json(result, { status: statusCode });
}
