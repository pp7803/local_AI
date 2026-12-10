import "server-only";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { buildMcpServer, getMcpServer, type McpServerInput } from "@/lib/server/mcp-servers";
import { probeMcpServer } from "@/lib/server/mcp-service";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody } from "@/lib/server/request";

const noStore = { "Cache-Control": "no-store" };

/**
 * Tests an address and key without saving anything. `id` reuses the saved key of that server so the browser never
 * has to hold it. OAuth servers cannot be tested before signing in.
 */
export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const scope = createAbortScope(request.signal, 12000);
  try {
    assertSameOrigin(request);
    const body = await readJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError("Nội dung yêu cầu không hợp lệ.", "INVALID_REQUEST", 400);
    }
    const input = body as Record<string, unknown>;
    const previous = typeof input.id === "string" ? getMcpServer(input.id) ?? undefined : undefined;
    const server = buildMcpServer(input as unknown as McpServerInput, previous);
    if (server.authMode === "oauth") {
      throw new ApiError("Máy chủ dùng OAuth: hãy lưu rồi bấm Đăng nhập để kết nối.", "MCP_AUTH_REQUIRED", 400);
    }
    const probe = await probeMcpServer(server, scope.signal);
    return Response.json({
      requestId,
      status: "connected",
      protocol: server.protocol,
      toolCount: probe.toolNames.length,
      toolNames: probe.toolNames,
      serverInstructions: probe.serverInstructions,
    }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope.dispose();
  }
}
