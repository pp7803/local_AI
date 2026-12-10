import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const callStreamableTool = vi.fn();
vi.mock("../src/lib/server/mcp-streamable", () => ({ callStreamableTool: (...args: unknown[]) => callStreamableTool(...args) }));

import { setMcpServersForTests } from "../src/lib/server/mcp-servers";
import { prepareSapExport, runSapExport } from "../src/lib/server/sap-export";
import { fixtureServer } from "./mcp-fixture";

const params = { storage_location: "1042", date_from: "2025-01-01", date_to: "2025-01-31" };
const text = (payload: unknown, isError = false) => ({ text: typeof payload === "string" ? payload : JSON.stringify(payload), isError });
const signal = () => new AbortController().signal;

beforeEach(() => callStreamableTool.mockReset());
afterEach(() => setMcpServersForTests(null));

describe("SAP export through an MCP server added by URL", () => {
  it("says what to do when no SAP MCP has been added, and starts nothing", async () => {
    setMcpServersForTests([]);
    const { confirmation } = prepareSapExport(params);
    await expect(runSapExport(confirmation, signal())).rejects.toMatchObject({ code: "SAP_MCP_NOT_CONFIGURED", status: 503 });
    expect(callStreamableTool).not.toHaveBeenCalled();
  });

  it("ignores a server that is disabled or does not offer the export tool", async () => {
    setMcpServersForTests([
      fixtureServer({ baseUrl: "http://127.0.0.1:3020/mcp", toolNames: ["sap_xuat_bao_cao"], enabled: false }),
      fixtureServer({ id: "00000000-0000-4000-8000-000000000002", baseUrl: "http://127.0.0.1:3030/mcp", toolNames: ["other"] }),
    ]);
    const { confirmation } = prepareSapExport(params);
    await expect(runSapExport(confirmation, signal())).rejects.toMatchObject({ code: "SAP_MCP_NOT_CONFIGURED" });
  });

  it("returns the link when the export finishes at once", async () => {
    setMcpServersForTests([fixtureServer({ baseUrl: "http://127.0.0.1:3020/mcp", toolNames: ["sap_xuat_bao_cao", "sap_trang_thai_job"] })]);
    callStreamableTool.mockResolvedValueOnce(text({
      job_id: "j1", bao_cao: "mb51", trang_thai: "done", so_dong: 120, kich_thuoc_byte: 4096,
      download_url: "https://sap.example.com/d/MB51_1042_20250101.xlsx?exp=1&sig=abc", link_expires_at: "2026-12-09T10:00:00Z",
    }));
    const { confirmation } = prepareSapExport(params);
    const result = await runSapExport(confirmation, signal());
    expect(result).toEqual({
      file: "MB51_1042_20250101.xlsx", rows: 120, bytes: 4096,
      download_url: "https://sap.example.com/d/MB51_1042_20250101.xlsx?exp=1&sig=abc", link_expires_at: "2026-12-09T10:00:00Z",
    });
    const [server, tool, args] = callStreamableTool.mock.calls[0];
    expect(server.baseUrl).toBe("http://127.0.0.1:3020/mcp");
    expect(tool).toBe("sap_xuat_bao_cao");
    expect(args).toEqual({ bao_cao: "mb51", tham_so: params });
  });

  it("polls the job status while the export is still running", async () => {
    setMcpServersForTests([fixtureServer({ baseUrl: "http://127.0.0.1:3020/mcp", toolNames: ["sap_xuat_bao_cao"] })]);
    callStreamableTool
      .mockResolvedValueOnce(text({ job_id: "j2", trang_thai: "running" }))
      .mockResolvedValueOnce(text({ job_id: "j2", trang_thai: "running" }))
      .mockResolvedValueOnce(text({ job_id: "j2", trang_thai: "done", so_dong: 5, kich_thuoc_byte: 10, download_url: "https://sap.example.com/d/MB51_x.xlsx?exp=1&sig=a" }));
    const { confirmation } = prepareSapExport(params);
    const result = await runSapExport(confirmation, signal());
    expect(result.file).toBe("MB51_x.xlsx");
    expect(callStreamableTool.mock.calls.map((call) => call[1])).toEqual(["sap_xuat_bao_cao", "sap_trang_thai_job", "sap_trang_thai_job"]);
    expect(callStreamableTool.mock.calls[1][2]).toEqual({ job_id: "j2" });
  });

  it("reports the error message from SAP and a rejected tool call", async () => {
    setMcpServersForTests([fixtureServer({ baseUrl: "http://127.0.0.1:3020/mcp", toolNames: ["sap_xuat_bao_cao"] })]);
    callStreamableTool.mockResolvedValueOnce(text({ job_id: "j3", trang_thai: "error", loi: "SAP không đăng nhập được" }));
    await expect(runSapExport(prepareSapExport(params).confirmation, signal())).rejects.toMatchObject({ code: "SAP_EXPORT_FAILED", message: "SAP không đăng nhập được" });
    callStreamableTool.mockResolvedValueOnce(text({ loi: "Bạn chưa được cấp quyền kho này", ma: "FORBIDDEN" }, true));
    await expect(runSapExport(prepareSapExport(params).confirmation, signal())).rejects.toMatchObject({ code: "SAP_EXPORT_FAILED", message: "Bạn chưa được cấp quyền kho này" });
  });

  it("drops a download link that is not a plain .xlsx file name", async () => {
    setMcpServersForTests([fixtureServer({ baseUrl: "http://127.0.0.1:3020/mcp", toolNames: ["sap_xuat_bao_cao"] })]);
    callStreamableTool.mockResolvedValueOnce(text({ job_id: "j4", trang_thai: "done", so_dong: 1, kich_thuoc_byte: 1, download_url: "javascript:alert(1)" }));
    const result = await runSapExport(prepareSapExport(params).confirmation, signal());
    expect(result.download_url).toBeNull();
  });

  it("consumes the confirmation so a replay is refused", async () => {
    setMcpServersForTests([fixtureServer({ baseUrl: "http://127.0.0.1:3020/mcp", toolNames: ["sap_xuat_bao_cao"] })]);
    callStreamableTool.mockResolvedValue(text({ job_id: "j5", trang_thai: "done", so_dong: 1, kich_thuoc_byte: 1 }));
    const { confirmation } = prepareSapExport(params);
    await runSapExport(confirmation, signal());
    await expect(runSapExport(confirmation, signal())).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });
  });
});
