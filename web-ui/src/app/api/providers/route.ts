import "server-only";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { probeEndpoint } from "@/lib/server/model-probe";
import { buildProvider, saveProvider, toPublicProvider, toPublicProviders, type ProviderInput } from "@/lib/server/model-store";
import { apiBaseUrl } from "@/lib/server/model-validation";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody } from "@/lib/server/request";

const noStore = { "Cache-Control": "no-store" };

/** All providers the user added, without keys. */
export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    assertSameOrigin(request);
    return Response.json({ requestId, providers: toPublicProviders() }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}

/** Adds a provider. The endpoint is probed first; an unreachable endpoint or a rejected key is not saved. */
export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const scope = createAbortScope(request.signal, 20000);
  try {
    assertSameOrigin(request);
    const body = await readJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError("Nội dung yêu cầu không hợp lệ.", "INVALID_REQUEST", 400);
    }
    const provider = buildProvider(body as ProviderInput);
    const probe = await probeEndpoint({ apiBase: apiBaseUrl(provider.endpoint), apiKey: provider.apiKey }, scope.signal, 10000);
    if (!probe.reachable || probe.authFailed) {
      throw new ApiError(probe.problem ?? "Không kết nối được endpoint.", probe.authFailed ? "PROVIDER_AUTH_FAILED" : "PROVIDER_UNREACHABLE", 502);
    }
    const saved = saveProvider(provider);
    return Response.json({ requestId, provider: toPublicProvider(saved) }, { status: 201, headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope.dispose();
  }
}
