import "server-only";
import { requireMonitorServer } from "@/lib/server/mcp-servers";
import { assertMcpService, authHeaders } from "@/lib/server/mcp-client";
import { endpointUrl } from "@/lib/server/config";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { assertSameOrigin, newRequestId, readJsonBody, requestJson } from "@/lib/server/request";

export async function POST(request: Request) {
  const requestId = newRequestId();
  try {
    assertSameOrigin(request);
    const body = await readJsonBody(request) as { action?: unknown; confirmation?: unknown };
    if (!body || !["prepare", "confirm"].includes(String(body.action))) throw new ApiError("Yêu cầu không hợp lệ.", "INVALID_ARGUMENT", 400);
    if (body.action === "confirm" && (typeof body.confirmation !== "string" || !/^[a-f0-9-]{36}$/i.test(body.confirmation))) throw new ApiError("Thiếu xác nhận hợp lệ.", "INVALID_ARGUMENT", 400);
    const connection = requireMonitorServer();
    await assertMcpService(request.signal, connection);
    const { response, data } = await requestJson(endpointUrl(connection.baseUrl, "/call"), {
      method: "POST", headers: authHeaders(connection.apiKey),
      body: JSON.stringify({ name: body.action === "prepare" ? "prepare_edge_launch" : "confirm_edge_launch", arguments: body.action === "prepare" ? {} : { confirmation: body.confirmation } }),
    }, request.signal, 8000, 16384);
    return Response.json(data, { status: response.status, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error, requestId); }
}