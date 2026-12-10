import "server-only";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { buildMcpServer, removeMcpServer, requireMcpServer, saveMcpServer, toPublicMcpServer, type McpServerInput } from "@/lib/server/mcp-servers";
import { parseServerId, probeMcpServer, refreshMcpServer } from "@/lib/server/mcp-service";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody } from "@/lib/server/request";

const noStore = { "Cache-Control": "no-store" };
type Context = { params: Promise<{ id: string }> };

/** Edits name, address, sign-in method, key, Instruction, Context or the enabled switch. */
export async function PUT(request: Request, context: Context): Promise<Response> {
  const requestId = newRequestId();
  const scope = createAbortScope(request.signal, 15000);
  try {
    assertSameOrigin(request);
    const id = parseServerId((await context.params).id);
    const previous = requireMcpServer(id);
    const body = await readJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError("Nội dung yêu cầu không hợp lệ.", "INVALID_REQUEST", 400);
    }
    const server = buildMcpServer(body as McpServerInput, previous);
    const targetChanged = server.baseUrl !== previous.baseUrl || server.authMode !== previous.authMode || server.apiKey !== previous.apiKey;
    // Retest only when the way of connecting changed; text edits and the on/off switch never touch the network.
    if (targetChanged && server.authMode !== "oauth") {
      const probe = await probeMcpServer(server, scope.signal);
      server.toolNames = probe.toolNames;
      server.serverInstructions = probe.serverInstructions;
    }
    return Response.json({ requestId, server: toPublicMcpServer(saveMcpServer(server)) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope.dispose();
  }
}

/** Reconnects and refreshes the tool list. */
export async function POST(request: Request, context: Context): Promise<Response> {
  const requestId = newRequestId();
  const scope = createAbortScope(request.signal, 15000);
  try {
    assertSameOrigin(request);
    const id = parseServerId((await context.params).id);
    const server = await refreshMcpServer(id, scope.signal);
    return Response.json({ requestId, status: "connected", server: toPublicMcpServer(server) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope.dispose();
  }
}

/** Forgets the server together with its key and OAuth tokens. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  const requestId = newRequestId();
  try {
    assertSameOrigin(request);
    const id = parseServerId((await context.params).id);
    if (!removeMcpServer(id)) throw new ApiError("Không tìm thấy máy chủ MCP này.", "MCP_SERVER_NOT_FOUND", 404);
    return Response.json({ requestId, removed: true }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
