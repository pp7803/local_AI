import "server-only";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { buildMcpServer, listMcpServers, saveMcpServer, toPublicMcpServer, toPublicMcpServers, type McpServerInput } from "@/lib/server/mcp-servers";
import { probeMcpServer } from "@/lib/server/mcp-service";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody } from "@/lib/server/request";

const noStore = { "Cache-Control": "no-store" };

/** All MCP servers the user added, without keys or tokens. */
export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    assertSameOrigin(request);
    return Response.json({ requestId, servers: toPublicMcpServers(listMcpServers()) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

/**
 * Adds a server by address. The address is checked first; for servers that need no sign-in or use a key, the
 * connection is tested before saving. OAuth servers are saved right away and signed in afterwards.
 */
export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const scope = createAbortScope(request.signal, 15000);
  try {
    assertSameOrigin(request);
    const body = await readJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError("Nội dung yêu cầu không hợp lệ.", "INVALID_REQUEST", 400);
    }
    const server = buildMcpServer(body as McpServerInput);
    if (server.authMode !== "oauth") {
      const probe = await probeMcpServer(server, scope.signal);
      server.toolNames = probe.toolNames;
      server.serverInstructions = probe.serverInstructions;
    }
    const saved = saveMcpServer(server);
    return Response.json({ requestId, server: toPublicMcpServer(saved) }, { status: 201, headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope.dispose();
  }
}
