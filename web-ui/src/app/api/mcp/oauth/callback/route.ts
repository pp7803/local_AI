import "server-only";
import { ApiError } from "@/lib/server/errors";
import { oauthCallbackUrl } from "@/lib/server/mcp-oauth";
import { findMcpServerByOAuthState, patchMcpServer, requireMcpServer } from "@/lib/server/mcp-servers";
import { inspectStreamable, finishStreamableOAuth } from "@/lib/server/mcp-streamable";
import { assertSameOrigin, createAbortScope } from "@/lib/server/request";

/** Browser redirect target after the user signs in at the MCP server. Sends the user back to the MCP page. */
function backToMcpPage(request: Request, result: "ok" | "error", message?: string): Response {
  const lanOrigin = process.env.LOCAL_AI_LAN_ORIGIN;
  const base = lanOrigin ?? new URL(oauthCallbackUrl(request)).origin;
  const target = new URL("/mcp", base);
  target.searchParams.set("oauth", result);
  if (message) target.searchParams.set("message", message.slice(0, 160));
  return new Response(null, { status: 303, headers: { Location: target.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

export async function GET(request: Request): Promise<Response> {
  const scope = createAbortScope(request.signal, 20000);
  try {
    assertSameOrigin(request, undefined, { navigation: true });
    const params = new URL(request.url).searchParams;
    const remoteError = params.get("error");
    const state = params.get("state");
    const code = params.get("code");
    if (remoteError) return backToMcpPage(request, "error", "Máy chủ MCP từ chối đăng nhập.");
    if (!state || !code || state.length > 512 || code.length > 2048) {
      return backToMcpPage(request, "error", "Thiếu mã đăng nhập từ máy chủ MCP.");
    }
    const server = findMcpServerByOAuthState(state);
    if (!server) return backToMcpPage(request, "error", "Phiên đăng nhập đã hết hạn. Hãy bấm Đăng nhập lại.");
    // The one-time state is consumed before the exchange so a replayed link cannot be used twice.
    patchMcpServer(server.id, (current) => ({ ...current, oauth: { ...current.oauth, pending: undefined } }));
    await finishStreamableOAuth(server, code, oauthCallbackUrl(request));
    const info = await inspectStreamable(requireMcpServer(server.id), { signal: scope.signal });
    patchMcpServer(server.id, (current) => ({
      ...current,
      toolNames: info.tools.map((tool) => tool.name),
      serverInstructions: info.instructions,
      updatedAt: new Date().toISOString(),
    }));
    return backToMcpPage(request, "ok");
  } catch (error) {
    const message = error instanceof ApiError ? error.message : "Không hoàn tất được đăng nhập OAuth.";
    return backToMcpPage(request, "error", message);
  } finally {
    scope.dispose();
  }
}
