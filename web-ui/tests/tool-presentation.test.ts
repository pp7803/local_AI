import { describe, expect, it } from "vitest";
import { formatToolResult } from "../src/lib/server/tool-presentation";
import type { ToolResult } from "../src/lib/server/mcp-client";

function toolResult(name: ToolResult["name"], data: unknown, overrides: Partial<ToolResult> = {}): ToolResult {
  return { name, status: "success", capturedAt: "2026-11-13T10:00:00Z", data, ...overrides };
}

describe("formatToolResult", () => {
  it("converts memory byte counts to readable MiB and GiB", () => {
    const formatted = formatToolResult(toolResult("get_system_stats", {
      memory: { totalBytes: 2 * 1024 ** 3, usedBytes: 1536 * 1024 ** 2, freeBytes: 512 * 1024 ** 2, usagePercent: 75 },
      cpu: { usagePercent: null }, disks: [],
    }));
    expect(formatted).toContain("2 GiB (2.048 MiB)");
    expect(formatted).toContain("1,5 GiB (1.536 MiB)");
    expect(formatted).toContain("512 MiB");
    expect(formatted).toContain("Chưa đo được");
  });

  it("uses honest missing-field labels without filling absent values with zero", () => {
    const formatted = formatToolResult(toolResult("get_system_stats", {}));
    expect(formatted).toContain("Chưa có dữ liệu");
    expect(formatted).not.toContain("0 MiB");
    expect(formatted).not.toContain("0%");
  });

  it("sorts processes by the returned criterion and highlights the actual maximum", () => {
    const formatted = formatToolResult(toolResult("get_top_processes", {
      criterion: "memoryBytes",
      processes: [
        { name: "small", pid: 1, memoryBytes: 10, cpuPercent: 90 },
        { name: "large", pid: 2, memoryBytes: 20, cpuPercent: 1 },
      ],
    }));
    expect(formatted.indexOf("large")).toBeLessThan(formatted.indexOf("small"));
    expect(formatted).toContain("**Cao nhất trong danh sách** | large");
  });

  it("does not rank processes by CPU when CPU is the criterion but has no measurements", () => {
    const formatted = formatToolResult(toolResult("get_top_processes", {
      criterion: "cpuPercent",
      processes: [{ name: "sample", pid: 3, memoryBytes: 1024, cpuPercent: null }],
    }));
    expect(formatted).toContain("Chưa đo được");
    expect(formatted).not.toContain("**Cao nhất trong danh sách**");
  });

  it("states partial results and gives a useful next step", () => {
    const formatted = formatToolResult(toolResult("get_system_snapshot", {
      status: "partial", cpu: { usagePercent: null },
    }));
    expect(formatted).toContain("Kết quả chưa đầy đủ");
    expect(formatted).toContain("Hãy thử kiểm tra lại");
  });

  it("keeps errors actionable without exposing tool identifiers or raw error text", () => {
    const formatted = formatToolResult(toolResult("get_network_info", null, {
      status: "error", error: { code: "PRIVATE", message: "internal endpoint details" },
    }));
    expect(formatted).toContain("Hãy kiểm tra dịch vụ local và thử lại");
    expect(formatted).not.toContain("get_network_info");
    expect(formatted).not.toContain("internal endpoint details");
  });

  it("escapes untrusted Markdown, HTML, links, delimiters, and line breaks in table cells", () => {
    const formatted = formatToolResult(toolResult("get_top_processes", {
      criterion: "memoryBytes",
      processes: [{ name: "<img src=x onerror=alert(1)> [click](https://bad.invalid) | `\n# heading", pid: 1, memoryBytes: 1, cpuPercent: null }],
    }));
    expect(formatted).not.toContain("<img");
    expect(formatted).not.toContain("https://bad.invalid");
    expect(formatted).not.toContain("onerror=");
    expect(formatted).not.toContain("| `");
    expect(formatted).not.toContain("\n# heading");
    expect(formatted).toContain("click");
  });

  it("renders network adapters without implying Internet connectivity", () => {
    const formatted = formatToolResult(toolResult("get_network_info", {
      hostname: "workstation", network_adapters: [{ interface_name: "Ethernet", ip_address: "192.0.2.2", family: "IPv4", netmask: "255.255.255.0" }],
    }));
    expect(formatted).toContain("Ethernet");
    expect(formatted).toContain("không có phép kiểm tra kết nối Internet");
  });

  it("reports port status exactly as the local connection check returned it", () => {
    expect(formatToolResult(toolResult("check_port_status", { port: 3011, host: "127.0.0.1", is_open: true })))
      .toContain("Có chấp nhận kết nối tại thời điểm kiểm tra");
    expect(formatToolResult(toolResult("check_port_status", { port: 3011, host: "127.0.0.1", is_open: false })))
      .toContain("Không chấp nhận kết nối tại thời điểm kiểm tra");
  });

  it("formats file metadata and reports when results were truncated", () => {
    const formatted = formatToolResult(toolResult("search_files", {
      totalFound: 1, truncated: true,
      files: [{ name: "notes.txt", relativePath: "docs/notes.txt", type: "file", sizeBytes: 1024, modifiedAt: "2026-11-13T10:00:00Z" }],
    }));
    expect(formatted).toContain("notes.txt");
    expect(formatted).toContain("0,001 MiB");
    expect(formatted).toContain("Kết quả có thể đã bị giới hạn");
  });

  it("summarizes history values instead of exposing the raw points", () => {
    const formatted = formatToolResult(toolResult("get_metric_history", {
      metric: "cpu.percent", from: "2026-11-13T09:00:00Z", to: "2026-11-13T10:00:00Z",
      points: [{ timestamp: "2026-11-13T09:30:00Z", value: 10 }, { timestamp: "2026-11-13T10:00:00Z", value: 40 }],
    }));
    expect(formatted).toContain("thấp nhất: 10%");
    expect(formatted).toContain("cao nhất: 40%");
    expect(formatted).not.toContain('"points"');
  });

  it("summarizes report findings, evidence, and limitations without raw JSON", () => {
    const formatted = formatToolResult(toolResult("run_diagnostic_report", {
      findings: [{ severity: "warning", title: "High memory utilization", evidence: { usagePercent: 92 }, recommendation: "Review memory use", limitations: "No root cause confirmed" }],
      limitations: ["Findings describe observations, not confirmed root causes."],
    }));
    expect(formatted).toContain("Cần lưu ý");
    expect(formatted).toContain("92%");
    expect(formatted).toContain("Review memory use");
    expect(formatted).toContain("Giới hạn chung");
    expect(formatted).not.toContain('"findings"');
  });

  it("shows only valid timestamps in Vietnamese local time", () => {
    const valid = formatToolResult(toolResult("get_local_service_health", { services: [] }));
    const invalid = formatToolResult(toolResult("get_local_service_health", {}, { capturedAt: "not-a-date" }));
    expect(valid).toContain("13 thg 11, 2026");
    expect(invalid).not.toContain("not-a-date");
    expect(invalid).not.toContain("Thời điểm ghi nhận");
  });
});