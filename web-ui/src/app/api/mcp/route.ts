import "server-only";
import { acquireConcurrency } from "@/lib/server/concurrency";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { callReadOnlyTool, listReadOnlyTools } from "@/lib/server/mcp-client";
import { getMonitorServer, listMcpServers, toPublicMcpServers, type McpServer } from "@/lib/server/mcp-servers";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody } from "@/lib/server/request";

/** Summary of the server behind the built-in read-only tools (system monitor), without key or tokens. */
function summary(server: McpServer | null) {
  return { configured: server !== null, baseUrl: server?.baseUrl ?? null, hasKey: Boolean(server?.apiKey), updatedAt: server?.updatedAt ?? null };
}

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  let release: (() => void) | undefined;
  const scope = createAbortScope(request.signal, 7000);
  try {
    assertSameOrigin(request);
    const monitor = getMonitorServer();
    const connection = summary(monitor);
    // `servers` lets the chat page know whether any MCP (for example SAP) is connected, not only the monitor.
    const servers = toPublicMcpServers(listMcpServers()).map((item) => ({ id: item.id, name: item.name, enabled: item.enabled, oauth: item.oauth, toolNames: item.toolNames }));
    if (!monitor) {
      return Response.json({ status: "not_configured", connection, servers, tools: [], requestId }, { headers: { "Cache-Control": "no-store" } });
    }
    release = await acquireConcurrency(scope.signal);
    const tools = await listReadOnlyTools(scope.signal, monitor);
    return Response.json({ status: "connected", server: "system-monitor-mcp", connection, servers, tools, requestId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ApiError && ["MCP_UNAVAILABLE", "TIMEOUT", "UPSTREAM_ERROR"].includes(error.code)) {
      return Response.json({ status: "unavailable", code: error.code, message: error.message, connection: summary(getMonitorServer()), tools: [], requestId }, { headers: { "Cache-Control": "no-store" } });
    }
    return errorResponse(error, requestId);
  } finally {
    release?.();
    scope.dispose();
  }
}

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  let release: (() => void) | undefined;
  const scope = createAbortScope(request.signal, 12000);
  const started = Date.now();
  try {
    assertSameOrigin(request);
    const body = await readJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError("Nội dung yêu cầu MCP không hợp lệ.", "INVALID_REQUEST", 400);
    }
    const payload = body as Record<string, unknown>;
    if (typeof payload.name !== "string") throw new ApiError("Thiếu tên công cụ.", "INVALID_ARGUMENT", 400);
    release = await acquireConcurrency(scope.signal);
    const result = await callReadOnlyTool(payload.name, payload.arguments ?? {}, scope.signal);
    return Response.json({
      requestId,
      schemaVersion: 1,
      tool: result.name,
      status: result.status,
      capturedAt: result.capturedAt,
      durationMs: Date.now() - started,
      data: result.data,
      warnings: result.warnings ?? [],
      error: result.error ?? null,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    release?.();
    scope.dispose();
  }
}
