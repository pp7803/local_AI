import "server-only";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { assertSameOrigin, newRequestId, readJsonBody } from "@/lib/server/request";
import { runSapExport } from "@/lib/server/sap-export";

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  try {
    assertSameOrigin(request);
    const body = await readJsonBody(request) as { confirmation?: unknown } | null;
    const confirmation = body?.confirmation;
    if (typeof confirmation !== "string" || !/^[a-f0-9-]{36}$/i.test(confirmation)) {
      throw new ApiError("Thiếu xác nhận hợp lệ.", "INVALID_ARGUMENT", 400);
    }
    const result = await runSapExport(confirmation, request.signal);
    return Response.json({ status: "ok", ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, requestId);
  }
}
