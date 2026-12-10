import "server-only";
import { errorResponse } from "@/lib/server/errors";
import { probeEndpoint } from "@/lib/server/model-probe";
import { resolveModel } from "@/lib/server/model-store";
import { newRequestId, assertSameOrigin, createAbortScope } from "@/lib/server/request";

/**
 * Whether the model chosen in the chat box can be reached. `provider` and `model` come from the query string; a missing or
 * stale choice falls back to the first provider.
 */
export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  let scope: ReturnType<typeof createAbortScope> | undefined;
  try {
    assertSameOrigin(request);
    const headers = { "Cache-Control": "no-store" };
    const params = new URL(request.url).searchParams;
    const resolved = resolveModel(params.get("provider"), params.get("model"));
    if (!resolved) {
      return Response.json({
        requestId,
        online: false,
        configured: false,
        model: null,
        provider: null,
        message: "Chưa thêm nhà cung cấp. Mở trang Mô hình để nhập OpenAI-compatible endpoint.",
      }, { headers });
    }
    scope = createAbortScope(request.signal, 8000);
    const probe = await probeEndpoint({ apiBase: resolved.apiBase, apiKey: resolved.apiKey, model: resolved.model }, scope.signal, 6000);
    // Reachable, key accepted, and when the API lists models the chosen one is there. APIs with no list are trusted once reachable.
    const online = probe.reachable && !probe.authFailed && probe.modelFound !== false;
    return Response.json({
      requestId,
      online,
      configured: true,
      model: resolved.model,
      provider: { id: resolved.providerId, name: resolved.providerName },
      message: online ? undefined : probe.problem ?? "Chưa kết nối được mô hình đã chọn.",
    }, { headers });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope?.dispose();
  }
}
