import "server-only";
import { endpointUrl } from "@/lib/server/config";
import { assertMcpService, authHeaders } from "@/lib/server/mcp-client";
import { getMonitorServer } from "@/lib/server/mcp-servers";
import { ApiError } from "@/lib/server/errors";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody, readLimitedText } from "@/lib/server/request";

const resources: Record<string, { methods: string[]; query: string[]; body?: string[] }> = {
  "api/stats": { methods: ["GET"], query: [] },
  "api/logs": { methods: ["GET"], query: ["limit", "offset", "tool", "status", "search"] },
  "api/history": { methods: ["GET"], query: ["metric", "from", "to", "limit"] },
  "api/alerts": { methods: ["GET"], query: [] },
  "api/rules": { methods: ["GET", "POST"], query: [], body: ["rules"] },
  "api/metrics": { methods: ["GET", "POST"], query: [], body: ["enabled"] },
  "api/report": { methods: ["GET"], query: ["profile", "includeProcesses"] },
  "api/export": { methods: ["GET"], query: ["format", "profile"] },
  "api/clear": { methods: ["POST"], query: [] },
};

function failure(status: number, code: string, message: string, requestId: string): Response {
  return Response.json({ error: { code, message }, requestId }, { status, headers: { "Cache-Control": "no-store" } });
}

function validateQuery(url: URL, allowed: string[], requestId: string): Response | null {
  for (const [key, value] of url.searchParams) {
    if (!allowed.includes(key) || value.length > 256 || url.searchParams.getAll(key).length > 1) {
      return failure(400, "INVALID_ARGUMENT", "Dashboard query is not allowed or exceeds its limit.", requestId);
    }
  }
  return null;
}

async function proxy(request: Request, resource: string, method: "GET" | "POST"): Promise<Response> {
  const requestId = newRequestId();
  let scope: ReturnType<typeof createAbortScope> | undefined;
  try {
    assertSameOrigin(request);
    const connection = getMonitorServer();
    if (!connection) return failure(503, "MCP_NOT_CONFIGURED", "Chưa kết nối MCP. Mở trang Kết nối MCP và thêm máy chủ bằng địa chỉ (URL).", requestId);
    const rule = resources[resource];
    if (!rule) return failure(404, "NOT_FOUND", "Dashboard resource is not allowlisted.", requestId);
    if (!rule.methods.includes(method)) return failure(405, "METHOD_NOT_ALLOWED", "Method is not allowed for this dashboard resource.", requestId);
    const incomingUrl = new URL(request.url);
    const queryError = validateQuery(incomingUrl, rule.query, requestId);
    if (queryError) return queryError;

    let body: Record<string, unknown> | undefined;
    if (method === "POST") {
      const parsed = resource === "api/clear" ? {} : await readJsonBody(request);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return failure(400, "INVALID_ARGUMENT", "Dashboard body must be an object.", requestId);
      body = parsed as Record<string, unknown>;
      if (Object.keys(body).some((key) => !rule.body?.includes(key))) return failure(400, "INVALID_ARGUMENT", "Dashboard body contains unsupported fields.", requestId);
      if (resource === "api/rules" && (!Array.isArray(body.rules) || body.rules.length > 50)) return failure(400, "INVALID_ARGUMENT", "rules must contain at most 50 entries.", requestId);
      if (resource === "api/metrics" && typeof body.enabled !== "boolean") return failure(400, "INVALID_ARGUMENT", "enabled must be a boolean.", requestId);
    }

    await assertMcpService(request.signal, connection);
    const upstreamUrl = new URL(endpointUrl(connection.baseUrl, `/${resource}`));
    for (const key of rule.query) {
      for (const value of incomingUrl.searchParams.getAll(key)) upstreamUrl.searchParams.append(key, value);
    }
    scope = createAbortScope(request.signal, 10000);
    const upstream = await fetch(upstreamUrl, {
      method,
      headers: authHeaders(connection.apiKey, "web-ui-dashboard"),
      ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
      signal: scope.signal,
      redirect: "manual",
      cache: "no-store",
    });
    if (upstream.status >= 300 && upstream.status < 400) return failure(502, "UPSTREAM_REDIRECT", "MCP dashboard request was redirected.", requestId);
    const responseText = await readLimitedText(upstream, 512 * 1024);
    if (upstream.status === 404) return failure(502, "MCP_ENDPOINT_MISMATCH", "MCP does not provide this dashboard resource.", requestId);
    const isMarkdown = resource === "api/export" && incomingUrl.searchParams.get("format") === "markdown";
    if (isMarkdown) {
      return new Response(responseText, {
        status: upstream.status,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": 'attachment; filename="diagnostic-report.md"',
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    let data: unknown;
    try { data = responseText ? JSON.parse(responseText) : null; }
    catch { return failure(502, "MCP_ENDPOINT_MISMATCH", "MCP dashboard response was not valid JSON.", requestId); }
    return Response.json(data, { status: upstream.status, headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(resource === "api/export" && upstream.ok ? { "Content-Disposition": 'attachment; filename="diagnostic-report.json"' } : {}),
    } });
  } catch (error) {
    const apiError = error instanceof ApiError ? error : null;
    const status = apiError?.status ?? 502;
    const code = apiError?.code ?? "MCP_UNAVAILABLE";
    const message = apiError?.message ?? "MCP dashboard is unavailable.";
    return failure(status, code, message, requestId);
  } finally {
    scope?.dispose();
  }
}

type Context = { params: Promise<{ resource: string[] }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  const { resource } = await context.params;
  return proxy(request, resource.join("/"), "GET");
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const { resource } = await context.params;
  return proxy(request, resource.join("/"), "POST");
}