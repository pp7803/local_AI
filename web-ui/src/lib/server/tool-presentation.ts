import type { ToolResult } from "./mcp-client";

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function records(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function safeText(value: unknown, maxLength = 180): string {
  if (typeof value !== "string") return "Chưa có dữ liệu";
  return value
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/<[^>]*>/gu, " ")
    .replace(/(?:https?:\/\/|www\.)\S+/giu, " ")
    .replace(/[\r\n`|\u0000-\u001f\u007f]/gu, " ")
    .replace(/[\\*_{}\[\]()#+!>~-]/gu, "\\$&")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, maxLength) || "Chưa có dữ liệu";
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function numberText(value: unknown, digits = 1): string {
  const number = numberValue(value);
  return number === null ? "Chưa có dữ liệu" : `${number.toLocaleString("vi-VN", { maximumFractionDigits: digits })}`;
}

function percentText(value: unknown): string {
  return numberValue(value) === null ? "Chưa có dữ liệu" : `${numberText(value)}%`;
}

function cpuText(value: unknown): string {
  return value === null ? "Chưa đo được" : percentText(value);
}

function bytesText(value: unknown): string {
  const bytes = numberValue(value);
  if (bytes === null || bytes < 0) return "Chưa có dữ liệu";
  const mib = bytes / (1024 ** 2);
  if (mib >= 1024) return `${numberText(bytes / (1024 ** 3), 2)} GiB (${numberText(mib, 1)} MiB)`;
  if (bytes > 0 && mib < 1) return `${numberText(bytes, 0)} bytes (${numberText(mib, 3)} MiB)`;
  return `${numberText(mib, 1)} MiB`;
}

function timestampText(value: unknown): string | null {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(value));
}

function table(headers: string[], rows: string[][]): string {
  if (!rows.length) return "Chưa có dữ liệu được trả về.";
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

function cell(value: unknown, fallback = "Chưa có dữ liệu"): string {
  return typeof value === "string" ? safeText(value) : fallback;
}

function formatSnapshot(data: RecordValue): string {
  const cpu = isRecord(data.cpu) ? data.cpu : {};
  const memory = isRecord(data.memory) ? data.memory : {};
  const disks = records(data.disks);
  const lines = [
    "**Bộ xử lý và bộ nhớ**",
    table(["Chỉ số", "Giá trị"], [
      ["Mức sử dụng CPU", cpuText(cpu.usagePercent)],
      ["Bộ xử lý logic", numberText(cpu.logicalCpus, 0)],
      ["Tổng bộ nhớ", bytesText(memory.totalBytes)],
      ["Đã dùng", bytesText(memory.usedBytes)],
      ["Còn trống", bytesText(memory.freeBytes)],
      ["Mức sử dụng bộ nhớ", percentText(memory.usagePercent)],
    ]),
    "**Ổ đĩa**",
    table(["Ổ đĩa", "Tổng dung lượng", "Còn trống"], disks.map((disk) => [
      cell(disk.mount), bytesText(disk.totalBytes), bytesText(disk.freeBytes),
    ])),
  ];
  return lines.join("\n\n");
}

function processCriterion(data: RecordValue, processes: RecordValue[], toolName: ToolResult["name"]): "cpu" | "memory" | null {
  if (data.criterion === "cpuPercent") return "cpu";
  if (data.criterion === "memoryBytes") return "memory";
  if (toolName === "get_top_processes") return null;
  if (processes.some((process) => numberValue(process.cpuPercent) !== null)) return "cpu";
  if (processes.some((process) => numberValue(process.memoryBytes) !== null)) return "memory";
  return null;
}

function formatProcesses(data: RecordValue, toolName: ToolResult["name"]): string {
  const processes = records(data.processes);
  if (!processes.length) return "Chưa có dữ liệu tiến trình được trả về.";
  const criterion = processCriterion(data, processes, toolName);
  const metric = (process: RecordValue) => numberValue(criterion === "cpu" ? process.cpuPercent : process.memoryBytes);
  const ordered = criterion
    ? processes.map((process, index) => ({ process, index })).sort((left, right) => {
      const a = metric(left.process);
      const b = metric(right.process);
      if (a === null) return b === null ? left.index - right.index : 1;
      if (b === null) return -1;
      return b - a || left.index - right.index;
    })
    : processes.map((process, index) => ({ process, index }));
  const highest = criterion ? ordered.find(({ process }) => metric(process) !== null)?.process : undefined;
  const rows = ordered.map(({ process }) => [
    process === highest ? "**Cao nhất trong danh sách**" : "",
    cell(process.name),
    numberText(process.pid, 0),
    bytesText(process.memoryBytes),
    cpuText(process.cpuPercent),
  ]);
  const criterionNote = criterion
    ? `Sắp xếp theo ${criterion === "cpu" ? "CPU" : "bộ nhớ"}; đánh dấu giá trị cao nhất trong danh sách trả về.`
    : "Không có tiêu chí xếp hạng đáng tin cậy trong dữ liệu trả về.";
  return `${criterionNote}\n\n${table(["Đánh dấu", "Tiến trình", "PID", "Bộ nhớ", "CPU"], rows)}`;
}

function formatHealth(data: RecordValue): string {
  const services = records(data.services);
  const names: Record<string, string> = { mcp: "MCP", llama: "Llama", web_ui: "Giao diện web" };
  const statuses: Record<string, string> = {
    healthy: "Hoạt động",
    unhealthy: "Có vấn đề",
    unreachable: "Không kết nối được",
    unknown: "Chưa xác định",
  };
  return table(["Dịch vụ", "Trạng thái", "HTTP"], services.map((service) => [
    names[String(service.service)] ?? cell(service.service),
    statuses[String(service.status)] ?? cell(service.status),
    numberValue(service.httpStatus) === null ? "Chưa có dữ liệu" : numberText(service.httpStatus, 0),
  ]));
}

function formatNetwork(data: RecordValue): string {
  const adapters = records(data.network_adapters);
  return [
    `Tên máy: ${cell(data.hostname)}`,
    table(["Giao diện", "Địa chỉ IP", "Loại địa chỉ", "Mặt nạ mạng"], adapters.map((adapter) => [
      cell(adapter.interface_name), cell(adapter.ip_address), cell(adapter.family), cell(adapter.netmask),
    ])),
    "Chỉ hiển thị thông tin giao diện mạng; không có phép kiểm tra kết nối Internet.",
  ].join("\n\n");
}

function formatFiles(data: RecordValue): string {
  const files = records(data.files);
  const rows = files.map((file) => [
    cell(file.name),
    cell(file.relativePath),
    file.type === "directory" ? "Thư mục" : file.type === "file" ? "Tệp" : cell(file.type),
    bytesText(file.sizeBytes),
    timestampText(file.modifiedAt) ?? "Chưa có dữ liệu",
  ]);
  const count = numberValue(data.totalFound);
  const summary = count === null ? "Số mục tìm thấy: chưa có dữ liệu." : `Số mục tìm thấy: ${numberText(count, 0)}.`;
  const scope = `Phạm vi: ${cell(data.root)} trên máy chạy MCP; tìm tối đa 3 cấp, không phải toàn bộ ổ đĩa.`;
  const truncated = data.truncated === true ? " Kết quả có thể đã bị giới hạn." : "";
  return `${scope}\n\n${summary}${truncated}\n\n${table(["Tên", "Vị trí tương đối", "Loại", "Dung lượng", "Sửa đổi"], rows)}`;
}

function formatHistory(data: RecordValue): string {
  const points = records(data.points);
  const metrics: Record<string, string> = {
    "cpu.percent": "CPU",
    "memory.percent": "Bộ nhớ",
    "disk.freePercent": "Dung lượng đĩa còn trống",
  };
  const metric = metrics[String(data.metric)] ?? "Chỉ số";
  const from = timestampText(data.from);
  const to = timestampText(data.to);
  const range = from && to ? `Khoảng thời gian: ${from} đến ${to}.` : "Khoảng thời gian: chưa có đủ dữ liệu.";
  const values = points.map((point) => numberValue(point.value)).filter((value): value is number => value !== null);
  if (!points.length) return `**${metric}**\n\n${range}\n\nChưa có mẫu lịch sử trong khoảng này.`;
  if (String(data.metric) === "disk.freePercent") {
    const groups = new Map<string, number[]>();
    for (const point of points) {
      const volume = cell(point.volume);
      const value = numberValue(point.value);
      if (value !== null) groups.set(volume, [...(groups.get(volume) ?? []), value]);
    }
    return `**${metric}**\n\n${range}\n\n${table(["Ổ đĩa", "Mẫu", "Thấp nhất", "Cao nhất"], [...groups].map(([volume, series]) => [
      volume, numberText(series.length, 0), percentText(Math.min(...series)), percentText(Math.max(...series)),
    ]))}`;
  }
  const latest = [...points].reverse().find((point) => numberValue(point.value) !== null);
  const latestAt = timestampText(latest?.timestamp);
  return [
    `**${metric}**`,
    range,
    `Số mẫu có số liệu: ${numberText(values.length, 0)}; thấp nhất: ${percentText(values.length ? Math.min(...values) : null)}; cao nhất: ${percentText(values.length ? Math.max(...values) : null)}.`,
    latest ? `Mẫu gần nhất: ${percentText(latest.value)}${latestAt ? ` lúc ${latestAt}` : ""}.` : "Không có mẫu hợp lệ để tóm tắt.",
  ].join("\n\n");
}

function evidenceSummary(value: unknown): string {
  if (!isRecord(value)) return "Chưa có bằng chứng định lượng.";
  const parts: string[] = [];
  if (numberValue(value.usagePercent) !== null) parts.push(`mức sử dụng ${percentText(value.usagePercent)}`);
  if (numberValue(value.freePercent) !== null) parts.push(`còn trống ${percentText(value.freePercent)}`);
  if (numberValue(value.freeBytes) !== null) parts.push(`còn trống ${bytesText(value.freeBytes)}`);
  if (numberValue(value.sampleIntervalMs) !== null) parts.push(`mẫu ${numberText(value.sampleIntervalMs, 0)} ms`);
  if (typeof value.service === "string") parts.push(`dịch vụ ${cell(value.service)}`);
  if (typeof value.status === "string") parts.push(`trạng thái ${cell(value.status)}`);
  if (numberValue(value.httpStatus) !== null) parts.push(`HTTP ${numberText(value.httpStatus, 0)}`);
  return parts.length ? parts.join("; ") : "Báo cáo có bằng chứng nhưng không có trường số liệu đã biết để tóm tắt.";
}

function formatReport(data: RecordValue): string {
  const findings = records(data.findings);
  const severity: Record<string, string> = { warning: "Cần lưu ý", info: "Thông tin" };
  const lines = [
    findings.length ? `Có ${numberText(findings.length, 0)} nhận định.` : "Không có nhận định nào được trả về.",
    table(["Mức độ", "Nhận định", "Bằng chứng", "Khuyến nghị", "Giới hạn"], findings.slice(0, 10).map((finding) => [
      severity[String(finding.severity)] ?? cell(finding.severity),
      cell(finding.title),
      evidenceSummary(finding.evidence),
      cell(finding.recommendation),
      cell(finding.limitations),
    ])),
  ];
  const limitations = Array.isArray(data.limitations)
    ? data.limitations.filter((item): item is string => typeof item === "string").slice(0, 5).map((item) => `- ${safeText(item)}`)
    : [];
  if (limitations.length) lines.push(`**Giới hạn chung**\n${limitations.join("\n")}`);
  if (findings.length > 10) lines.push("Chỉ hiển thị 10 nhận định đầu tiên.");
  return lines.join("\n\n");
}

function formatPort(data: RecordValue): string {
  const port = numberValue(data.port);
  const state = data.is_open === true
    ? "Có chấp nhận kết nối tại thời điểm kiểm tra."
    : data.is_open === false
      ? "Không chấp nhận kết nối tại thời điểm kiểm tra."
      : "Chưa có kết quả trạng thái cổng.";
  return `Cổng: ${port === null ? "Chưa có dữ liệu" : numberText(port, 0)}.\n\nĐịa chỉ được kiểm tra: ${cell(data.host)}.\n\n${state} Kết quả chỉ áp dụng cho lần kiểm tra tại máy local.`;
}

const titles: Record<ToolResult["name"], string> = {
  get_system_stats: "Tình trạng hệ thống",
  get_top_processes: "Tiến trình sử dụng tài nguyên",
  check_port_status: "Trạng thái cổng local",
  get_network_info: "Giao diện mạng",
  search_files: "Tệp tìm thấy",
  search_web: "Kết quả Google",
  get_system_snapshot: "Ảnh chụp hệ thống",
  get_local_service_health: "Tình trạng dịch vụ local",
  get_metric_history: "Lịch sử chỉ số",
  run_diagnostic_report: "Báo cáo kiểm tra",
};

function formatWebSearch(data: RecordValue): string {
  const items = records(data.results).slice(0, 5).flatMap((item) => {
    if (typeof item.url !== "string" || item.url.length > 2048 || typeof item.title !== "string" || !item.title.trim()) return [];
    try {
      const url = new URL(item.url);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return [];
      const target = url.href.replace(/[<>\\]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
      const snippet = typeof item.snippet === "string" && item.snippet.trim() ? ` — ${safeText(item.snippet, 360)}` : "";
      return [`- [${safeText(item.title, 200).replace(/\\+$/, "")}](<${target}>)${snippet}`];
    } catch {
      return [];
    }
  });
  return items.length ? items.join("\n") : "Không tìm thấy kết quả phù hợp.";
}

export function formatToolResult(result: ToolResult): string {
  const title = titles[result.name] ?? "Kết quả kiểm tra";
  const data = isRecord(result.data) ? result.data : {};
  const capturedAt = timestampText(data.capturedAt) ?? timestampText(result.capturedAt);
  const lines = [`### ${result.name === "search_web" && data.provider === "duckduckgo" ? "Kết quả DuckDuckGo (nguồn dự phòng)" : title}`];
  if (capturedAt) lines.push(`Thời điểm ghi nhận: ${capturedAt}.`);
  if (result.status === "error") {
    if (result.name === "search_web") {
      switch (result.error?.code) {
        case "NOT_FOUND":
        case "SEARCH_DISABLED":
          lines.push("Tra cứu Google chưa được bật. Hãy cấu hình `SEARXNG_URL` trên máy chạy MCP rồi khởi động lại MCP.");
          break;
        case "SEARCH_JSON_DISABLED":
          lines.push("SearXNG từ chối yêu cầu. Hãy kiểm tra `search.formats` trong `settings.yml` có `json`.");
          break;
        case "SEARCH_GOOGLE_UNAVAILABLE":
          lines.push("Google không phản hồi với SearXNG hoặc đang giới hạn truy vấn. Hãy thử lại sau.");
          break;
        case "SEARCH_ENGINES_UNAVAILABLE":
          lines.push("Google và DuckDuckGo đều không phản hồi. Hãy thử lại sau.");
          break;
        case "SEARCH_LIMIT":
          lines.push("SearXNG đang giới hạn yêu cầu. Hãy thử lại sau.");
          break;
        case "SEARCH_TIMEOUT":
        case "TIMEOUT":
          lines.push("Tra cứu Google quá thời gian chờ. Hãy thử lại.");
          break;
        default:
          lines.push("Không lấy được kết quả Google. Hãy kiểm tra kết nối MCP, dịch vụ SearXNG và Internet rồi thử lại.");
      }
      return lines.join("\n\n");
    }
    if (result.error?.code === "SEARCH_ROOT_UNAVAILABLE") {
      lines.push("Không truy cập được thư mục tìm kiếm trên máy chạy MCP. Trên Windows, hãy kiểm tra vị trí Downloads/Desktop/Documents và quyền đọc của tài khoản chạy MCP; thư mục có thể đã được chuyển sang ổ khác. Đây là lỗi tìm kiếm, không phải kết luận tệp hoặc thư mục không tồn tại.");
      return lines.join("\n\n");
    }
    lines.push("Chưa lấy được dữ liệu. Hãy kiểm tra dịch vụ local và thử lại.");
    return lines.join("\n\n");
  }

  let content: string;
  switch (result.name) {
    case "get_system_stats":
    case "get_system_snapshot":
      content = formatSnapshot(data);
      if (Array.isArray(data.processes)) content += `\n\n**Tiến trình**\n\n${formatProcesses(data, result.name)}`;
      break;
    case "get_top_processes":
      content = formatProcesses(data, result.name);
      break;
    case "check_port_status":
      content = formatPort(data);
      break;
    case "get_network_info":
      content = formatNetwork(data);
      break;
    case "search_files":
      content = formatFiles(data);
      break;
    case "search_web":
      content = formatWebSearch(data);
      break;
    case "get_local_service_health":
      content = formatHealth(data);
      break;
    case "get_metric_history":
      content = formatHistory(data);
      break;
    case "run_diagnostic_report":
      content = formatReport(data);
      break;
    default:
      content = "Không có mẫu trình bày cho loại dữ liệu này.";
  }
  lines.push(content);

  const hasWarnings = Array.isArray(result.warnings) && result.warnings.length > 0;
  if (result.status === "partial" || data.status === "partial" || hasWarnings) {
    lines.push("**Kết quả chưa đầy đủ**\nMột số dữ liệu có thể chưa được thu thập. Hãy thử kiểm tra lại để có kết quả đầy đủ hơn.");
  }
  return lines.join("\n\n");
}