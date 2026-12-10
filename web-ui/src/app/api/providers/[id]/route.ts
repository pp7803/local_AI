import "server-only";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { probeEndpoint } from "@/lib/server/model-probe";
import { buildProvider, removeProvider, requireProvider, saveProvider, toPublicProvider, type ProviderInput } from "@/lib/server/model-store";
import { apiBaseUrl } from "@/lib/server/model-validation";
import { SERVER_ID_PATTERN } from "@/lib/server/mcp-service";
import { assertSameOrigin, createAbortScope, newRequestId, readJsonBody } from "@/lib/server/request";

const noStore = { "Cache-Control": "no-store" };
type Context = { params: Promise<{ id: string }> };

function parseId(value: string): string {
  if (!SERVER_ID_PATTERN.test(value)) throw new ApiError("Mã nhà cung cấp không hợp lệ.", "INVALID_ARGUMENT", 400);
  return value;
}

/** Edits a provider. A blank key keeps the saved one while the endpoint stays the same. */
export async function PUT(request: Request, context: Context): Promise<Response> {
  const requestId = newRequestId();
  const scope = createAbortScope(request.signal, 20000);
  try {
    assertSameOrigin(request);
    const previous = requireProvider(parseId((await context.params).id));
    const body = await readJsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ApiError("Nội dung yêu cầu không hợp lệ.", "INVALID_REQUEST", 400);
    }
    const provider = buildProvider(body as ProviderInput, previous);
    if (provider.endpoint !== previous.endpoint || provider.apiKey !== previous.apiKey) {
      const probe = await probeEndpoint({ apiBase: apiBaseUrl(provider.endpoint), apiKey: provider.apiKey }, scope.signal, 10000);
      if (!probe.reachable || probe.authFailed) {
        throw new ApiError(probe.problem ?? "Không kết nối được endpoint.", probe.authFailed ? "PROVIDER_AUTH_FAILED" : "PROVIDER_UNREACHABLE", 502);
      }
    }
    return Response.json({ requestId, provider: toPublicProvider(saveProvider(provider)) }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  } finally {
    scope.dispose();
  }
}

/** Forgets the provider together with its key. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  const requestId = newRequestId();
  try {
    assertSameOrigin(request);
    const id = parseId((await context.params).id);
    if (!removeProvider(id)) throw new ApiError("Không tìm thấy nhà cung cấp này.", "PROVIDER_NOT_FOUND", 404);
    return Response.json({ requestId, removed: true }, { headers: noStore });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
