import "server-only";
import { getServerConfig, endpointUrl } from "@/lib/server/config";
import { errorResponse } from "@/lib/server/errors";
import { newRequestId, assertSameOrigin, createAbortScope, readLimitedText } from "@/lib/server/request";

async function checkEndpoint(url: string, signal: AbortSignal): Promise<{ ok: boolean; data: unknown }> {
  const scope = createAbortScope(signal, 2500);
  try {
    const response = await fetch(url, { signal: scope.signal, redirect: "manual", cache: "no-store" });
    if (response.status >= 300 && response.status < 400) return { ok: false, data: null };
    const text = await readLimitedText(response, 32 * 1024);
    let data: unknown = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = null; }
    }
    return { ok: response.ok, data };
  } catch {
    return { ok: false, data: null };
  } finally {
    scope.dispose();
  }
}

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  let scope: ReturnType<typeof createAbortScope> | undefined;
  try {
    assertSameOrigin(request, process.env.LOCAL_AI_LAN_ORIGIN);
    const config = getServerConfig();
    scope = createAbortScope(request.signal, 4000);
    const [health, models] = await Promise.all([
      checkEndpoint(endpointUrl(config.llamaBaseUrl, "/health"), scope.signal),
      checkEndpoint(endpointUrl(config.llamaBaseUrl, "/v1/models"), scope.signal),
    ]);
    const modelData = models.data && typeof models.data === "object" ? models.data as { data?: unknown } : {};
    const firstModel = Array.isArray(modelData.data) ? modelData.data[0] : null;
    const reportedId = firstModel && typeof firstModel === "object" ? (firstModel as { id?: unknown }).id : null;
    const model = typeof reportedId === "string" && reportedId.trim() ? reportedId.trim().split(/[\\/]/).pop() : null;
    const online = health.ok && models.ok && model !== null;
    return Response.json({
      requestId,
      online,
      health: health.ok ? "healthy" : "unavailable",
      modelStatus: models.ok && model ? "loaded" : "unknown",
      model,
      contextTokens: config.contextTokens,
      contextSource: process.env.LLAMA_CONTEXT_SIZE ? "LLAMA_CONTEXT_SIZE" : "server-default",
      message: online ? undefined : "Chưa xác nhận được health và model đang nạp từ llama-server.",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope?.dispose();
  }
}
