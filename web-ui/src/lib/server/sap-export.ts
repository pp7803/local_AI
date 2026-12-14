import "server-only";
import { randomUUID } from "node:crypto";
import { ApiError } from "./errors";
import { callStreamableTool } from "./mcp-streamable";
import { findServerWithTool } from "./mcp-servers";

/** Payload retained for the legacy confirmation endpoint, not used for chat routing. */
export interface SapExportParams {
  storage_location: string;
  date_from: string;
  date_to: string;
  plant?: string;
  material?: string;
  batch?: string;
  movement_type?: string;
}

/**
 * MB51 export through a SAP MCP server that the user added by URL (tools `sap_xuat_bao_cao` and
 * `sap_trang_thai_job`). Nothing here starts a local SAP process or reads another project's folder.
 */
const CONFIRM_TTL_MS = 5 * 60_000;
const MAX_PENDING = 20;
const EXPORT_TOOL = "sap_xuat_bao_cao";
const STATUS_TOOL = "sap_trang_thai_job";
const REPORT_ID = "mb51";
const TOTAL_BUDGET_MS = 4 * 60_000;
const CALL_TIMEOUT_MS = 70_000;
const MAX_POLLS = 12;

interface Pending {
  params: SapExportParams;
  expires: number;
}

// Giữ qua hot-reload của Next ở dev.
const store = ((globalThis as { __sapPending?: Map<string, Pending> }).__sapPending ??= new Map());
let running = false;

export interface SapExportResult {
  file: string;
  rows: number;
  bytes: number;
  download_url: string | null;
  link_expires_at: string;
}

function sweep(now: number): void {
  for (const [token, item] of store) if (item.expires <= now) store.delete(token);
}

export function prepareSapExport(params: SapExportParams, now = Date.now()): { confirmation: string; expiresAt: string } {
  sweep(now);
  while (store.size >= MAX_PENDING) store.delete(store.keys().next().value as string);
  const confirmation = randomUUID();
  store.set(confirmation, { params, expires: now + CONFIRM_TTL_MS });
  return { confirmation, expiresAt: new Date(now + CONFIRM_TTL_MS).toISOString() };
}

/** Dùng một lần: lấy và xóa token. */
export function takeSapExport(confirmation: string, now = Date.now()): SapExportParams {
  const item = store.get(confirmation);
  store.delete(confirmation);
  if (!item || item.expires <= now) {
    throw new ApiError("Xác nhận không còn hiệu lực. Hãy gửi lại yêu cầu xuất MB51.", "CONFIRMATION_EXPIRED", 410);
  }
  return item.params;
}

/** Parses the JSON the SAP MCP puts in its text result. */
function parsePayload(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function failureMessage(text: string, payload: Record<string, unknown> | null): string {
  if (payload && typeof payload.loi === "string") return payload.loi.slice(0, 240);
  return (text || "Xuất SAP thất bại.").slice(0, 240);
}

/** Only an https/http link whose path ends in a plain .xlsx name is accepted as a download. */
function fileNameFromLink(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const name = decodeURIComponent(parsed.pathname.split("/").pop() ?? "");
    return /^[A-Za-z0-9_-]{1,80}\.xlsx$/.test(name) ? name : null;
  } catch {
    return null;
  }
}

function toResult(payload: Record<string, unknown>): SapExportResult | null {
  if (payload.trang_thai !== "done") return null;
  const link = typeof payload.download_url === "string" ? payload.download_url : null;
  const file = link ? fileNameFromLink(link) : null;
  return {
    file: file ?? String(payload.job_id ?? REPORT_ID),
    rows: Number(payload.so_dong) || 0,
    bytes: Number(payload.kich_thuoc_byte) || 0,
    download_url: file ? link : null,
    link_expires_at: typeof payload.link_expires_at === "string" ? payload.link_expires_at : "",
  };
}

export async function runSapExport(confirmation: string, signal: AbortSignal): Promise<SapExportResult> {
  const params = takeSapExport(confirmation);
  const server = findServerWithTool(EXPORT_TOOL);
  if (!server) {
    throw new ApiError(
      "Chưa có máy chủ MCP SAP. Mở trang Kết nối MCP, thêm máy chủ SAP bằng địa chỉ (URL) và đăng nhập OAuth, rồi thử lại.",
      "SAP_MCP_NOT_CONFIGURED",
      503,
    );
  }
  if (running) throw new ApiError("Đang có một lần xuất SAP khác chạy. Thử lại sau.", "SAP_BUSY", 409);
  running = true;
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  try {
    let call = await callStreamableTool(server, EXPORT_TOOL, { bao_cao: REPORT_ID, tham_so: { ...params } }, signal, CALL_TIMEOUT_MS);
    for (let poll = 0; ; poll += 1) {
      const payload = parsePayload(call.text);
      if (call.isError || !payload) throw new ApiError(failureMessage(call.text, payload), "SAP_EXPORT_FAILED", 502);
      if (payload.trang_thai === "error") throw new ApiError(failureMessage("", { loi: payload.loi }), "SAP_EXPORT_FAILED", 502);
      if (payload.trang_thai === "cancelled") throw new ApiError("Yêu cầu xuất đã bị hủy.", "SAP_EXPORT_ABORTED", 499);
      const result = toResult(payload);
      if (result) return result;
      if (poll >= MAX_POLLS || Date.now() >= deadline) {
        throw new ApiError("SAP chưa xuất xong. Hỏi lại trạng thái job sau ít phút.", "SAP_EXPORT_TIMEOUT", 504);
      }
      const jobId = typeof payload.job_id === "string" ? payload.job_id : null;
      if (!jobId) throw new ApiError("MCP SAP không trả mã job hợp lệ.", "SAP_EXPORT_FAILED", 502);
      call = await callStreamableTool(server, STATUS_TOOL, { job_id: jobId }, signal, CALL_TIMEOUT_MS);
    }
  } finally {
    running = false;
  }
}
