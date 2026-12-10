import "server-only";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { probeEndpoint } from "@/lib/server/model-probe";
import { getProvider } from "@/lib/server/model-store";
import { apiBaseUrl, normalizeApiKey, normalizeEndpoint } from "@/lib/server/model-validation";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody } from "@/lib/server/request";

/**
 * Tests an endpoint (and key) without saving and lists the models it offers. When editing, `id` lets a blank key reuse
 * the saved one so the browser never holds it.
 */
export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const scope = createAbortScope(request.signal, 20000);
  try {
    assertSameOrigin(request);
    const body = await readJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError("Nội dung yêu cầu không hợp lệ.", "INVALID_REQUEST", 400);
    }
    const input = body as Record<string, unknown>;
    const endpoint = normalizeEndpoint(input.endpoint);
    const previous = typeof input.id === "string" ? getProvider(input.id) : null;
    const apiKey = normalizeApiKey(input.apiKey) ?? (previous && previous.endpoint === endpoint ? previous.apiKey : null);
    const probe = await probeEndpoint({ apiBase: apiBaseUrl(endpoint), apiKey }, scope.signal, 10000);
    return Response.json({
      requestId,
      reachable: probe.reachable,
      authFailed: probe.authFailed,
      available: probe.available.slice(0, 500),
      problem: probe.problem,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope.dispose();
  }
}
