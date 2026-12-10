import "server-only";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function errorResponse(error: unknown, requestId: string): Response {
  const apiError = error instanceof ApiError
    ? error
    : new ApiError("Đã xảy ra lỗi nội bộ.", "INTERNAL_ERROR", 500);
  return Response.json(
    { error: { code: apiError.code, message: apiError.message }, requestId },
    { status: apiError.status, headers: { "Cache-Control": "no-store" } },
  );
}

export function errorCode(error: unknown): string {
  return error instanceof ApiError ? error.code : "UPSTREAM_ERROR";
}

export function safeErrorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : "Không thể kết nối dịch vụ local.";
}