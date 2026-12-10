import "server-only";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { oauthCallbackUrl } from "@/lib/server/mcp-oauth";
import { patchMcpServer, requireMcpServer, toPublicMcpServer } from "@/lib/server/mcp-servers";
import { parseServerId } from "@/lib/server/mcp-service";
import { beginStreamableOAuth } from "@/lib/server/mcp-streamable";
import { assertSameOrigin, createAbortScope, newRequestId } from "@/lib/server/request";

const noStore = { "Cache-Control": "no-store" };
type Context = { params: Promise<{ id: string }> };

/**
 * Starts OAuth sign-in. Returns `{ authorizationUrl }` for the browser to open, or the updated server when stored
 * tokens are still valid. The sign-in finishes at /api/mcp/oauth/callback.
 */
export async function POST(request: Request, context: Context): Promise<Response> {
  const requestId = newRequestId();
  const scope = createAbortScope(request.signal, 20000);
  try {
    assertSameOrigin(request);
    const id = parseServerId((await context.params).id);
    const server = requireMcpServer(id);
    if (server.authMode !== "oauth") throw new ApiError("Máy chủ này không dùng OAuth.", "INVALID_MCP_AUTH", 400);
    const result = await beginStreamableOAuth(server, { signal: scope.signal, callbackUrl: oauthCallbackUrl(request) });
    if (result.authorized) {
      const saved = patchMcpServer(id, (current) => ({
        ...current,
        toolNames: result.info.tools.map((tool) => tool.name),
        serverInstructions: result.info.instructions,
      }));
      return Response.json({ requestId, status: "authorized", server: toPublicMcpServer(saved) }, { headers: noStore });
    }
    return Response.json({ requestId, status: "redirect", authorizationUrl: result.authorizationUrl }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope.dispose();
  }
}

/** Signs out: drops the OAuth tokens and registration, keeping the server entry. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  const requestId = newRequestId();
  try {
    assertSameOrigin(request);
    const id = parseServerId((await context.params).id);
    requireMcpServer(id);
    const saved = patchMcpServer(id, (current) => ({ ...current, oauth: {}, toolNames: [], updatedAt: new Date().toISOString() }));
    return Response.json({ requestId, server: toPublicMcpServer(saved) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
