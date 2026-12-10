"use client";

import React, { useState } from "react";
import { Loader2, Play } from "lucide-react";

export interface McpTool {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

const FIELD_LABELS: Record<string, string> = {
  limit: "Số ứng dụng",
  sort_by: "Sắp xếp theo",
  port: "Cổng",
  folder: "Thư mục",
  query: "Từ khóa",
  includeProcesses: "Kèm danh sách ứng dụng",
  processLimit: "Số ứng dụng tối đa",
  services: "Dịch vụ",
  metric: "Chỉ số",
  from: "Từ thời điểm",
  to: "Đến thời điểm",
  profile: "Loại kiểm tra",
};

const TOOL_LABELS: Record<string, string> = {
  get_system_stats: "Tình trạng máy",
  get_top_processes: "Ứng dụng dùng nhiều tài nguyên",
  check_port_status: "Kiểm tra cổng kết nối",
  get_network_info: "Thông tin mạng",
  search_files: "Tìm tệp",
  search_web: "Tra cứu Google",
  get_system_snapshot: "Tổng quan hệ thống",
  get_local_service_health: "Dịch vụ AI cục bộ",
  get_metric_history: "Lịch sử chỉ số",
  run_diagnostic_report: "Chẩn đoán máy",
};

const TOOL_DESCRIPTIONS: Record<string, string> = {
  get_system_stats: "Mức sử dụng CPU, RAM và ổ đĩa hiện tại.",
  get_top_processes: "Ứng dụng đang dùng nhiều CPU hoặc RAM nhất.",
  check_port_status: "Một cổng trên máy có đang mở hay không.",
  get_network_info: "Các kết nối mạng trên máy.",
  search_files: "Tìm theo tên tệp; không đọc nội dung tệp.",
  search_web: "Dùng SearXNG cục bộ để gửi từ khóa tới Google và lấy kết quả.",
  get_system_snapshot: "Số liệu hệ thống tại thời điểm hiện tại.",
  get_local_service_health: "Trạng thái llama-server, MCP và Web UI.",
  get_metric_history: "Lịch sử CPU, RAM hoặc ổ đĩa.",
  run_diagnostic_report: "Tổng hợp dấu hiệu máy chậm và gợi ý kiểm tra.",
};

const VALUE_LABELS: Record<string, string> = { cpu: "CPU", memory: "RAM", slow_pc: "Máy chậm", local_ai: "AI cục bộ", web_ui: "Web UI", llama: "llama-server", mcp: "MCP" };

export const toolLabel = (name: string) => TOOL_LABELS[name] ?? name;
export const toolDescription = (name: string) => TOOL_DESCRIPTIONS[name] ?? "Đọc thông tin hệ thống theo tùy chọn.";
const valueLabel = (value: unknown) => VALUE_LABELS[String(value)] ?? String(value);

const inputClass = "w-full min-h-9 rounded-lg border border-line bg-bg px-2.5 text-sm text-fg placeholder:text-fg-subtle disabled:opacity-50";

export function McpToolRunner({ tool, disabled, running, onRun }: {
  tool: McpTool;
  disabled: boolean;
  running: boolean;
  onRun(args: Record<string, unknown>): void;
}) {
  const schema = tool.inputSchema;
  const properties = schema?.type === "object" && schema.properties && typeof schema.properties === "object"
    ? schema.properties as Record<string, Record<string, unknown>>
    : null;
  const required = new Set(Array.isArray(schema?.required) ? schema.required.filter((key): key is string => typeof key === "string") : []);
  const [values, setValues] = useState<Record<string, unknown>>(() => Object.fromEntries(
    Object.entries(properties ?? {}).filter(([, property]) => Object.hasOwn(property, "default")).map(([key, property]) => [key, property.default]),
  ));
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => Object.fromEntries(
    Object.entries(properties ?? {}).map(([key, property]) => [key, required.has(key) || Object.hasOwn(property, "default")]),
  ));
  const [formError, setFormError] = useState<string | null>(null);

  const supported = Boolean(properties) && Object.values(properties ?? {}).every((property) =>
    ["string", "integer", "number", "boolean", "array", undefined].includes(property.type as string | undefined) &&
    (property.type !== "array" || Boolean(property.items && typeof property.items === "object" && Array.isArray((property.items as Record<string, unknown>).enum))),
  );

  const run = () => {
    if (!properties) return;
    const args: Record<string, unknown> = {};
    for (const [key, property] of Object.entries(properties)) {
      if (!enabled[key]) continue;
      const value = values[key];
      if (property.type === "integer" || property.type === "number") {
        if (value === undefined || value === "") {
          if (required.has(key)) return setFormError(`Hãy nhập ${FIELD_LABELS[key]?.toLowerCase() ?? key}.`);
          continue;
        }
        args[key] = Number(value);
      } else if (value !== undefined && value !== "") {
        args[key] = value;
      } else if (required.has(key)) {
        return setFormError(`Hãy chọn ${FIELD_LABELS[key]?.toLowerCase() ?? key}.`);
      }
    }
    setFormError(null);
    onRun(args);
  };

  if (!supported) return <p className="text-xs text-warning">Chức năng này cần dữ liệu đầu vào chưa được hỗ trợ.</p>;

  const fields = Object.entries(properties ?? {}).map(([key, property]) => {
    const id = `${tool.name}-${key}`;
    const fieldEnabled = enabled[key] ?? false;
    const value = values[key];
    const setValue = (next: unknown) => setValues((current) => ({ ...current, [key]: next }));
    const enumValues = Array.isArray(property.enum) ? property.enum : null;
    const itemEnum = property.type === "array" && property.items && typeof property.items === "object"
      ? (property.items as Record<string, unknown>).enum as unknown[] | undefined
      : undefined;
    let control: React.ReactNode;

    if (property.type === "boolean") {
      control = <input id={id} type="checkbox" checked={Boolean(value)} disabled={!fieldEnabled} onChange={(event) => setValue(event.target.checked)} className="h-4 w-4 accent-primary" />;
    } else if (itemEnum) {
      const selected = Array.isArray(value) ? value.map(String) : [];
      control = <div id={id} className="flex flex-wrap gap-1.5">
        {itemEnum.map((option) => {
          const on = selected.includes(String(option));
          return <button key={String(option)} type="button" disabled={!fieldEnabled} aria-pressed={on}
            onClick={() => setValue(on ? selected.filter((item) => item !== String(option)) : [...selected, String(option)])}
            className={`min-h-8 cursor-pointer rounded-full border px-3 text-xs transition-colors disabled:opacity-50 ${on ? "border-primary bg-primary-soft text-primary-soft-fg" : "border-line text-fg-muted hover:bg-surface-2"}`}>
            {valueLabel(option)}
          </button>;
        })}
      </div>;
    } else if (enumValues) {
      control = <select id={id} value={value === undefined ? "" : String(value)} disabled={!fieldEnabled} onChange={(event) => setValue(event.target.value)} className={inputClass}>
        {!required.has(key) && <option value="">Không chọn</option>}
        {required.has(key) && value === undefined && <option value="">Chọn…</option>}
        {enumValues.map((option) => <option key={String(option)} value={String(option)}>{valueLabel(option)}</option>)}
      </select>;
    } else if (property.type === "integer" || property.type === "number") {
      control = <input id={id} type="number" inputMode="numeric" min={typeof property.minimum === "number" ? property.minimum : undefined} max={typeof property.maximum === "number" ? property.maximum : undefined}
        step={property.type === "integer" ? 1 : "any"} value={value === undefined ? "" : String(value)} disabled={!fieldEnabled}
        onChange={(event) => setValue(event.target.value === "" ? "" : Number(event.target.value))} className={inputClass} />;
    } else {
      control = <input id={id} type="text" maxLength={typeof property.maxLength === "number" ? property.maxLength : undefined}
        value={typeof value === "string" ? value : ""} disabled={!fieldEnabled} onChange={(event) => setValue(event.target.value)} className={inputClass} />;
    }

    return <div key={key} className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-fg-muted">
          {FIELD_LABELS[key] ?? key}{required.has(key) && <span className="text-danger" aria-hidden="true"> *</span>}
        </label>
        {!required.has(key) && (
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-fg-subtle">
            <input type="checkbox" checked={fieldEnabled} onChange={(event) => setEnabled((current) => ({ ...current, [key]: event.target.checked }))} className="h-3.5 w-3.5 accent-primary" />
            Dùng
          </label>
        )}
      </div>
      {control}
    </div>;
  });

  return <div className="space-y-3">
    {fields.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{fields}</div>}
    {formError && <p role="alert" className="text-xs text-danger">{formError}</p>}
    <button type="button" onClick={run} disabled={disabled || running}
      className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">
      {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
      {running ? "Đang đọc…" : "Chạy"}
    </button>
  </div>;
}
