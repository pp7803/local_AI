"use client";

import React, { Suspense, useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  LayoutDashboard,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { ThemeSwitcher } from "@/lib/ui/theme";
import { McpToolRunner, toolDescription, toolLabel, type McpTool } from "@/lib/ui/mcp-tools";

type AuthMode = "none" | "key" | "oauth";

interface McpServerView {
  id: string;
  name: string;
  baseUrl: string;
  protocol: "legacy" | "streamable";
  authMode: AuthMode;
  hasKey: boolean;
  enabled: boolean;
  instruction: string;
  context: string;
  toolNames: string[];
  serverInstructions: string | null;
  oauth: "not_required" | "needs_login" | "authorized";
}

interface FormState {
  id: string | null;
  name: string;
  baseUrl: string;
  authMode: AuthMode;
  apiKey: string;
  keepKey: boolean;
  instruction: string;
  context: string;
}

type Notice = { kind: "success" | "error" | "info"; text: string } | null;

const EXAMPLE_URL = "http://127.0.0.1:3020/mcp";
const MAX_INSTRUCTION = 1000;
const MAX_CONTEXT = 2000;
const EMPTY_FORM: FormState = { id: null, name: "", baseUrl: "", authMode: "none", apiKey: "", keepKey: false, instruction: "", context: "" };

async function readError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: { message?: unknown }; message?: unknown } | null;
  if (typeof body?.error?.message === "string") return body.error.message;
  if (typeof body?.message === "string") return body.message;
  return `Máy chủ trả lỗi ${response.status}.`;
}

function json(method: string, body?: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
}

function statusOf(server: McpServerView): { text: string; cls: string } {
  if (!server.enabled) return { text: "Tắt", cls: "bg-surface-2 text-fg-muted" };
  if (server.authMode === "oauth" && server.oauth !== "authorized") return { text: "Cần đăng nhập", cls: "bg-warning-soft text-warning" };
  if (server.toolNames.length === 0) return { text: "Chưa có chức năng", cls: "bg-surface-2 text-fg-muted" };
  return { text: "Đã kết nối", cls: "bg-success-soft text-success" };
}

function authLabel(server: McpServerView): string {
  if (server.authMode === "oauth") return "OAuth";
  if (server.authMode === "key") return "Key";
  return "Không xác thực";
}

async function fetchServers(): Promise<McpServerView[]> {
  const response = await fetch("/api/mcp/servers", { cache: "no-store" });
  if (!response.ok) throw new Error(await readError(response));
  const body = await response.json() as { servers: McpServerView[] };
  return body.servers;
}

/** Tools of the system-monitor server; `null` when none is set up. Throws with a readable message otherwise. */
async function fetchTools(): Promise<McpTool[] | null> {
  const response = await fetch("/api/mcp", { cache: "no-store" });
  const body = await response.json();
  if (body.status === "not_configured") return null;
  if (!response.ok || body.status !== "connected") throw new Error(typeof body.message === "string" ? body.message : typeof body.error?.message === "string" ? body.error.message : "Không tải được danh sách chức năng.");
  return Array.isArray(body.tools) ? body.tools : [];
}

function McpPageContent() {
  const params = useSearchParams();
  const formId = useId();
  const [servers, setServers] = useState<McpServerView[] | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // Result of the OAuth redirect (/mcp?oauth=ok|error) is shown once, then the address is cleaned.
  const [notice, setNotice] = useState<Notice>(() => {
    const outcome = params.get("oauth");
    if (!outcome) return null;
    return outcome === "ok"
      ? { kind: "success", text: "Đã đăng nhập OAuth và tải danh sách chức năng." }
      : { kind: "error", text: params.get("message") || "Đăng nhập OAuth không thành công." };
  });
  const [formError, setFormError] = useState<string | null>(null);

  const [tools, setTools] = useState<McpTool[]>([]);
  const [toolsState, setToolsState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [toolsError, setToolsError] = useState<string | null>(null);
  const [runningTool, setRunningTool] = useState<string | null>(null);
  const [result, setResult] = useState<{ tool: string; status: string; capturedAt?: string | null; data?: unknown; error?: { message?: string } | null } | null>(null);

  const loadServers = useCallback(async () => {
    try {
      setServers(await fetchServers());
    } catch (error) {
      setServers([]);
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Không tải được danh sách máy chủ MCP." });
    }
  }, []);

  // Initial load: state is only set inside the promise callbacks, never synchronously in the effect.
  useEffect(() => {
    let active = true;
    fetchServers().then(
      (list) => { if (active) setServers(list); },
      (error: unknown) => {
        if (!active) return;
        setServers([]);
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "Không tải được danh sách máy chủ MCP." });
      },
    );
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (params.get("oauth")) window.history.replaceState(null, "", "/mcp");
  }, [params]);

  const applyTools = useCallback((loaded: McpTool[] | null) => {
    setTools(loaded ?? []);
    setToolsState(loaded ? "ready" : "idle");
  }, []);

  const failTools = useCallback((error: unknown) => {
    setTools([]);
    setToolsState("error");
    setToolsError(error instanceof Error ? error.message : "Không tải được danh sách chức năng.");
  }, []);

  // Used by the reload buttons; the first load is started by the effect below.
  const loadTools = useCallback(async () => {
    setToolsState("loading");
    setToolsError(null);
    try {
      applyTools(await fetchTools());
    } catch (error) {
      failTools(error);
    }
  }, [applyTools, failTools]);

  const monitor = servers?.find((server) => server.enabled && server.protocol === "legacy") ?? null;
  const monitorId = monitor?.id ?? null;
  useEffect(() => {
    let active = true;
    if (!monitorId) {
      void Promise.resolve().then(() => { if (active) { setTools([]); setToolsState("idle"); setResult(null); } });
    } else {
      fetchTools().then(
        (loaded) => { if (active) applyTools(loaded); },
        (error: unknown) => { if (active) failTools(error); },
      );
    }
    return () => { active = false; };
  }, [monitorId, applyTools, failTools]);

  const openForm = (server?: McpServerView) => {
    setNotice(null);
    setFormError(null);
    setShowKey(false);
    setForm(server
      ? { id: server.id, name: server.name, baseUrl: server.baseUrl, authMode: server.authMode, apiKey: "", keepKey: server.hasKey, instruction: server.instruction, context: server.context }
      : { ...EMPTY_FORM });
  };

  const patchForm = (change: Partial<FormState>) => { setForm((current) => current ? { ...current, ...change } : current); setFormError(null); };

  const payload = (state: FormState) => ({
    id: state.id ?? undefined,
    name: state.name,
    baseUrl: state.baseUrl,
    authMode: state.authMode,
    apiKey: state.authMode === "key" && !(state.keepKey && !state.apiKey) ? state.apiKey : undefined,
    instruction: state.instruction,
    context: state.context,
  });

  const validate = (state: FormState): string | null => {
    if (!state.name.trim()) return "Hãy đặt tên cho máy chủ MCP.";
    if (!state.baseUrl.trim()) return "Hãy nhập địa chỉ (URL) của máy chủ MCP.";
    if (state.authMode === "key" && !state.apiKey.trim() && !state.keepKey) return "Hãy nhập key hoặc chọn cách xác thực khác.";
    return null;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form) return;
    const problem = validate(form);
    if (problem) { setFormError(problem); return; }
    setBusy("save");
    setNotice(null);
    try {
      const response = await fetch(form.id ? `/api/mcp/servers/${form.id}` : "/api/mcp/servers", json(form.id ? "PUT" : "POST", payload(form)));
      if (!response.ok) { setFormError(await readError(response)); return; }
      const body = await response.json() as { server: McpServerView };
      setForm(null);
      await loadServers();
      setNotice(body.server.authMode === "oauth" && body.server.oauth !== "authorized"
        ? { kind: "info", text: `Đã lưu “${body.server.name}”. Bấm Đăng nhập để cấp quyền OAuth.` }
        : { kind: "success", text: `Đã lưu “${body.server.name}”. Có ${body.server.toolNames.length} chức năng.` });
    } catch {
      setFormError("Không gửi được yêu cầu tới Web UI.");
    } finally {
      setBusy(null);
    }
  };

  const testConnection = async () => {
    if (!form) return;
    const problem = validate(form);
    if (problem) { setFormError(problem); return; }
    if (form.authMode === "oauth") { setFormError("Máy chủ dùng OAuth: hãy lưu rồi bấm Đăng nhập để kết nối."); return; }
    setBusy("test");
    setNotice(null);
    try {
      const response = await fetch("/api/mcp/servers/test", json("POST", payload(form)));
      if (!response.ok) { setFormError(await readError(response)); return; }
      const body = await response.json() as { toolCount: number; serverInstructions: string | null };
      setNotice({ kind: "success", text: `Kết nối được: ${body.toolCount} chức năng.${body.serverInstructions ? " Máy chủ có gửi kèm hướng dẫn riêng (xem sau khi lưu)." : ""}` });
    } catch {
      setFormError("Không gửi được yêu cầu tới Web UI.");
    } finally {
      setBusy(null);
    }
  };

  const signIn = async (server: McpServerView) => {
    setBusy(`login:${server.id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/mcp/servers/${server.id}/oauth`, json("POST"));
      if (!response.ok) { setNotice({ kind: "error", text: await readError(response) }); return; }
      const body = await response.json() as { status: string; authorizationUrl?: string };
      if (body.status === "redirect" && body.authorizationUrl) {
        window.location.assign(body.authorizationUrl);
        return;
      }
      await loadServers();
      setNotice({ kind: "success", text: "Phiên OAuth còn hiệu lực. Đã tải lại danh sách chức năng." });
    } catch {
      setNotice({ kind: "error", text: "Không gửi được yêu cầu tới Web UI." });
    } finally {
      setBusy(null);
    }
  };

  const signOut = async (server: McpServerView) => {
    if (!window.confirm(`Đăng xuất OAuth của “${server.name}”? Token đã lưu trên máy này sẽ bị xóa.`)) return;
    setBusy(`logout:${server.id}`);
    try {
      const response = await fetch(`/api/mcp/servers/${server.id}/oauth`, json("DELETE"));
      if (!response.ok) throw new Error(await readError(response));
      await loadServers();
      setNotice({ kind: "info", text: `Đã đăng xuất “${server.name}”.` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Không đăng xuất được." });
    } finally {
      setBusy(null);
    }
  };

  const refresh = async (server: McpServerView) => {
    setBusy(`refresh:${server.id}`);
    setNotice(null);
    try {
      const response = await fetch(`/api/mcp/servers/${server.id}`, json("POST"));
      if (!response.ok) { setNotice({ kind: "error", text: await readError(response) }); return; }
      await loadServers();
      setNotice({ kind: "success", text: `Đã làm mới “${server.name}”.` });
    } catch {
      setNotice({ kind: "error", text: "Không gửi được yêu cầu tới Web UI." });
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (server: McpServerView) => {
    setBusy(`toggle:${server.id}`);
    try {
      const response = await fetch(`/api/mcp/servers/${server.id}`, json("PUT", {
        name: server.name, baseUrl: server.baseUrl, authMode: server.authMode,
        instruction: server.instruction, context: server.context, enabled: !server.enabled,
      }));
      if (!response.ok) throw new Error(await readError(response));
      await loadServers();
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Không đổi được trạng thái." });
    } finally {
      setBusy(null);
    }
  };

  const forget = async (server: McpServerView) => {
    if (!window.confirm(`Xóa máy chủ “${server.name}” cùng key và token OAuth đã lưu?`)) return;
    setBusy(`forget:${server.id}`);
    try {
      const response = await fetch(`/api/mcp/servers/${server.id}`, json("DELETE"));
      if (!response.ok) throw new Error(await readError(response));
      if (form?.id === server.id) setForm(null);
      await loadServers();
      setNotice({ kind: "info", text: `Đã xóa “${server.name}”. Chat vẫn hoạt động, chỉ không dùng được máy chủ này.` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Không xóa được máy chủ." });
    } finally {
      setBusy(null);
    }
  };

  const runTool = async (name: string, args: Record<string, unknown>) => {
    setRunningTool(name);
    setResult(null);
    try {
      const response = await fetch("/api/mcp", json("POST", { name, arguments: args }));
      if (!response.ok) throw new Error(await readError(response));
      setResult(await response.json());
    } catch (error) {
      setResult({ tool: name, status: "error", error: { message: error instanceof Error ? error.message : "Không chạy được chức năng." } });
    } finally {
      setRunningTool(null);
    }
  };

  const count = servers?.length ?? 0;
  const connectedCount = servers?.filter((server) => statusOf(server).text === "Đã kết nối").length ?? 0;
  const pill = servers === null ? { text: "…", cls: "bg-surface-2 text-fg-muted" }
    : connectedCount > 0 ? { text: `${connectedCount}/${count} đã kết nối`, cls: "bg-success-soft text-success" }
    : { text: count === 0 ? "Chưa có máy chủ" : "Chưa kết nối", cls: "bg-surface-2 text-fg-muted" };
  const inputClass = "w-full min-h-11 rounded-lg border border-line bg-bg px-3 text-sm text-fg placeholder:text-fg-subtle";

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
        <div className="flex items-center gap-3">
          <Link href="/" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Về chat
          </Link>
          <span className="h-5 w-px bg-line" aria-hidden="true" />
          <h1 className="flex items-center gap-2 text-sm font-semibold">
            <PlugZap className="h-4 w-4 text-primary" aria-hidden="true" />
            Kết nối MCP
          </h1>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${pill.cls}`}>{pill.text}</span>
        </div>
        <ThemeSwitcher compact />
      </header>

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
          <section className="space-y-1.5">
            <h2 className="text-2xl font-semibold tracking-tight">Thêm máy chủ MCP bằng địa chỉ</h2>
            <p className="max-w-prose text-sm leading-relaxed text-fg-muted">
              Web UI không tự nối MCP nào. Bạn thêm từng máy chủ bằng địa chỉ (URL), chọn cách xác thực rồi (tùy chọn) viết
              <strong> Instruction</strong> và <strong>Context</strong> để trợ lý hiểu máy chủ đó. Chat vẫn chạy bình thường khi chưa kết nối.
            </p>
          </section>

          {notice && (
            <div role={notice.kind === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm ${
              notice.kind === "success" ? "bg-success-soft text-success" : notice.kind === "error" ? "bg-danger-soft text-danger" : "bg-surface-2 text-fg-muted"
            }`}>
              {notice.kind === "success" ? <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
              <span>{notice.text}</span>
            </div>
          )}

          {/* Server list */}
          <section aria-labelledby="servers-title" className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 id="servers-title" className="flex items-center gap-2 text-sm font-semibold"><Server className="h-4 w-4 text-fg-muted" aria-hidden="true" />Máy chủ MCP</h3>
              {!form && (
                <button type="button" onClick={() => openForm()} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover">
                  <Plus className="h-4 w-4" aria-hidden="true" /> Thêm máy chủ
                </button>
              )}
            </div>

            {servers === null && <div className="h-20 animate-pulse rounded-xl bg-surface-2" aria-busy="true" aria-label="Đang tải" />}
            {servers !== null && count === 0 && !form && (
              <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
                Chưa có máy chủ MCP nào. Bấm <strong>Thêm máy chủ</strong> và nhập địa chỉ, ví dụ <code className="font-mono">{EXAMPLE_URL}</code>.
              </div>
            )}

            {servers?.map((server) => {
              const status = statusOf(server);
              const isBusy = busy !== null;
              return (
                <article key={server.id} className="space-y-3 rounded-2xl border border-line bg-elevated p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="truncate text-sm font-semibold">{server.name}</h4>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.cls}`}>{status.text}</span>
                        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-fg-muted">{authLabel(server)}</span>
                        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-fg-muted">{server.protocol === "streamable" ? "MCP chuẩn" : "System Monitor"}</span>
                      </div>
                      <p className="mt-1 truncate font-mono text-xs text-fg-subtle" title={server.baseUrl}>{server.baseUrl}</p>
                    </div>
                    <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs text-fg-muted">
                      <input type="checkbox" checked={server.enabled} disabled={isBusy} onChange={() => void toggle(server)} className="h-4 w-4 accent-[var(--primary)]" />
                      Đang bật
                    </label>
                  </div>

                  {server.toolNames.length > 0 && (
                    <p className="text-xs text-fg-muted">
                      <span className="font-medium text-fg">{server.toolNames.length} chức năng:</span> {server.toolNames.slice(0, 8).join(", ")}{server.toolNames.length > 8 ? "…" : ""}
                    </p>
                  )}
                  {server.instruction && <p className="line-clamp-2 text-xs text-fg-muted"><span className="font-medium text-fg">Instruction:</span> {server.instruction}</p>}
                  {server.context && <p className="line-clamp-2 text-xs text-fg-muted"><span className="font-medium text-fg">Context:</span> {server.context}</p>}
                  {server.serverInstructions && (
                    <details className="text-xs text-fg-muted">
                      <summary className="cursor-pointer">Hướng dẫn do máy chủ gửi kèm (chỉ để tham khảo, không đưa vào chat)</summary>
                      <p className="mt-1.5 whitespace-pre-wrap rounded-lg bg-surface p-2.5">{server.serverInstructions}</p>
                    </details>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {server.authMode === "oauth" && (server.oauth === "authorized" ? (
                      <button type="button" onClick={() => void signOut(server)} disabled={isBusy} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-surface-2 disabled:opacity-50">
                        {busy === `logout:${server.id}` ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LogOut className="h-4 w-4" aria-hidden="true" />} Đăng xuất
                      </button>
                    ) : (
                      <button type="button" onClick={() => void signIn(server)} disabled={isBusy} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-50">
                        {busy === `login:${server.id}` ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LogIn className="h-4 w-4" aria-hidden="true" />} Đăng nhập
                      </button>
                    ))}
                    <button type="button" onClick={() => void refresh(server)} disabled={isBusy || (server.authMode === "oauth" && server.oauth !== "authorized")} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50">
                      {busy === `refresh:${server.id}` ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />} Làm mới
                    </button>
                    <button type="button" onClick={() => openForm(server)} disabled={isBusy} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-surface-2 disabled:opacity-50">
                      <Pencil className="h-4 w-4" aria-hidden="true" /> Sửa
                    </button>
                    <button type="button" onClick={() => void forget(server)} disabled={isBusy} className="ml-auto inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-danger transition-colors hover:bg-danger-soft disabled:opacity-50">
                      {busy === `forget:${server.id}` ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />} Xóa
                    </button>
                  </div>
                </article>
              );
            })}
          </section>

          {/* Add / edit form */}
          {form && (
            <section aria-labelledby={`${formId}-title`} className="rounded-2xl border border-line bg-elevated p-5 shadow-sm">
              <h3 id={`${formId}-title`} className="mb-4 text-sm font-semibold">{form.id ? "Sửa máy chủ MCP" : "Thêm máy chủ MCP"}</h3>
              <form className="space-y-4" onSubmit={(event) => void submit(event)} noValidate>
                <div className="space-y-1.5">
                  <label htmlFor={`${formId}-name`} className="text-sm font-medium">Tên <span className="text-danger" aria-hidden="true">*</span></label>
                  <input id={`${formId}-name`} value={form.name} onChange={(event) => patchForm({ name: event.target.value })} maxLength={60} placeholder="Ví dụ: SAP, Giám sát máy" className={inputClass} />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor={`${formId}-url`} className="text-sm font-medium">Địa chỉ MCP (URL) <span className="text-danger" aria-hidden="true">*</span></label>
                  <input id={`${formId}-url`} type="url" inputMode="url" autoComplete="off" value={form.baseUrl} onChange={(event) => patchForm({ baseUrl: event.target.value })}
                    placeholder={EXAMPLE_URL} aria-describedby={`${formId}-url-help`} className={`${inputClass} font-mono`} />
                  <p id={`${formId}-url-help`} className="text-xs text-fg-subtle">
                    Địa chỉ kết thúc bằng <code className="font-mono">/mcp</code> là MCP chuẩn (hỗ trợ OAuth), ví dụ máy chủ SAP. Địa chỉ không có <code className="font-mono">/mcp</code> (ví dụ <code className="font-mono">http://127.0.0.1:3011</code>) là máy chủ giám sát hệ thống. Ngoài mạng nội bộ phải dùng https://.
                  </p>
                </div>

                <fieldset className="space-y-1.5">
                  <legend className="text-sm font-medium">Cách xác thực</legend>
                  <div className="flex flex-wrap gap-2" role="radiogroup">
                    {([["none", "Không"], ["key", "Key (Bearer)"], ["oauth", "OAuth"]] as const).map(([value, label]) => (
                      <label key={value} className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${form.authMode === value ? "border-primary bg-primary-soft text-primary-soft-fg" : "border-line"}`}>
                        <input type="radio" name={`${formId}-auth`} value={value} checked={form.authMode === value} onChange={() => patchForm({ authMode: value })} className="accent-[var(--primary)]" />
                        {label}
                      </label>
                    ))}
                  </div>
                  {form.authMode === "oauth" && <p className="text-xs text-fg-subtle">Sau khi lưu, bấm <strong>Đăng nhập</strong> trên thẻ máy chủ để mở trang đăng nhập của máy chủ MCP. Cần địa chỉ kết thúc bằng /mcp.</p>}
                </fieldset>

                {form.authMode === "key" && (
                  <div className="space-y-1.5">
                    <label htmlFor={`${formId}-key`} className="text-sm font-medium">Key</label>
                    {form.keepKey && !form.apiKey ? (
                      <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3">
                        <span className="text-sm text-fg-muted">Đã lưu key trên máy chủ (ẩn)</span>
                        <button type="button" onClick={() => patchForm({ keepKey: false })} className="min-h-8 cursor-pointer rounded-md px-2 text-sm font-medium text-primary hover:bg-primary-soft">Nhập key mới</button>
                      </div>
                    ) : (
                      <div className="relative">
                        <input id={`${formId}-key`} type={showKey ? "text" : "password"} autoComplete="off" spellCheck={false} value={form.apiKey} onChange={(event) => patchForm({ apiKey: event.target.value })}
                          className={`${inputClass} pr-12 font-mono`} />
                        <button type="button" onClick={() => setShowKey((value) => !value)} aria-label={showKey ? "Ẩn key" : "Hiện key"} aria-pressed={showKey}
                          className="absolute inset-y-0 right-1 my-auto flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg">
                          {showKey ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                        </button>
                      </div>
                    )}
                    <p className="text-xs text-fg-subtle">Key chỉ lưu trên máy chủ Web UI và không gửi lại về trình duyệt.</p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor={`${formId}-ins`} className="text-sm font-medium">Instruction <span className="font-normal text-fg-subtle">(tùy chọn)</span></label>
                  <textarea id={`${formId}-ins`} rows={3} maxLength={MAX_INSTRUCTION} value={form.instruction} onChange={(event) => patchForm({ instruction: event.target.value })}
                    placeholder="Cách trợ lý nên dùng máy chủ này. Ví dụ: Chỉ xuất MB51, luôn hỏi kho và khoảng ngày trước."
                    className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle" />
                  <p className="text-xs text-fg-subtle">Được thêm vào chỉ dẫn hệ thống của trợ lý. {form.instruction.length}/{MAX_INSTRUCTION}</p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor={`${formId}-ctx`} className="text-sm font-medium">Context <span className="font-normal text-fg-subtle">(tùy chọn)</span></label>
                  <textarea id={`${formId}-ctx`} rows={4} maxLength={MAX_CONTEXT} value={form.context} onChange={(event) => patchForm({ context: event.target.value })}
                    placeholder="Thông tin nền về máy chủ: ý nghĩa tham số, mã kho, thuật ngữ nội bộ…"
                    className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-fg placeholder:text-fg-subtle" />
                  <p className="text-xs text-fg-subtle">Được thêm làm ngữ cảnh tham khảo; sẽ được lược bớt trước lịch sử chat khi cửa sổ ngữ cảnh chật. {form.context.length}/{MAX_CONTEXT}</p>
                </div>

                {formError && (
                  <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-danger-soft px-3 py-2.5 text-sm text-danger">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{formError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button type="submit" disabled={busy !== null} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">
                    {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <PlugZap className="h-4 w-4" aria-hidden="true" />}
                    {busy === "save" ? "Đang lưu…" : "Lưu"}
                  </button>
                  <button type="button" onClick={() => void testConnection()} disabled={busy !== null} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-line px-4 text-sm font-medium transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50">
                    {busy === "test" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
                    Thử kết nối
                  </button>
                  <button type="button" onClick={() => { setForm(null); setFormError(null); }} disabled={busy !== null} className="min-h-10 cursor-pointer rounded-lg px-3 text-sm font-medium text-fg-muted hover:bg-surface-2 disabled:opacity-50">Hủy</button>
                </div>
              </form>
            </section>
          )}

          {/* System-monitor tools */}
          {monitor && (
            <section aria-labelledby="tools-title" className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 id="tools-title" className="text-sm font-semibold">Chức năng đọc thông tin máy ({monitor.name})</h3>
                <div className="flex items-center gap-1">
                  <Link href="/dashboard" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-fg-muted hover:bg-surface-2 hover:text-fg">
                    <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                    Bảng theo dõi
                  </Link>
                  <button type="button" onClick={() => void loadTools()} disabled={toolsState === "loading"} aria-label="Tải lại danh sách chức năng"
                    className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg disabled:opacity-50">
                    <RefreshCw className={`h-4 w-4 ${toolsState === "loading" ? "animate-spin" : ""}`} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {toolsState === "loading" && (
                <div className="space-y-2" aria-busy="true" aria-label="Đang tải">
                  {[0, 1, 2].map((item) => <div key={item} className="h-16 animate-pulse rounded-xl bg-surface-2" />)}
                </div>
              )}
              {toolsState === "error" && (
                <div role="alert" className="space-y-2 rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm text-danger">
                  <p>{toolsError}</p>
                  <button type="button" onClick={() => void loadTools()} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-danger/40 px-3 font-medium">
                    <RefreshCw className="h-4 w-4" aria-hidden="true" /> Thử lại
                  </button>
                </div>
              )}
              {toolsState === "ready" && tools.length === 0 && (
                <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">MCP không cung cấp chức năng đọc thông tin nào được phép.</p>
              )}
              {toolsState === "ready" && tools.length > 0 && (
                <div className="space-y-2">
                  {tools.map((tool) => (
                    <details key={tool.name} className="group rounded-xl border border-line bg-elevated open:shadow-sm">
                      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                        <div>
                          <div className="text-sm font-medium">{toolLabel(tool.name)}</div>
                          <div className="text-xs text-fg-muted">{toolDescription(tool.name)}</div>
                        </div>
                        <span className="text-xs text-fg-subtle group-open:hidden">Mở</span>
                      </summary>
                      <div className="border-t border-line px-4 py-4">
                        <McpToolRunner tool={tool} disabled={runningTool !== null} running={runningTool === tool.name} onRun={(args) => void runTool(tool.name, args)} />
                      </div>
                    </details>
                  ))}
                </div>
              )}

              {result && (
                <div role="status" className="space-y-2 rounded-xl border border-line bg-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{toolLabel(result.tool)}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${result.status === "success" ? "bg-success-soft text-success" : result.status === "partial" ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger"}`}>
                      {result.status === "success" ? "Thành công" : result.status === "partial" ? "Một phần" : "Lỗi"}
                    </span>
                  </div>
                  {result.capturedAt && <p className="text-xs text-fg-subtle">Ghi nhận lúc {new Date(result.capturedAt).toLocaleString("vi-VN")}</p>}
                  {result.error?.message && <p className="text-sm text-danger">{result.error.message}</p>}
                  {result.data !== undefined && result.data !== null && (
                    <pre className="max-h-80 overflow-auto rounded-lg bg-code-bg p-3 font-mono text-xs leading-relaxed text-code-fg">{JSON.stringify(result.data, null, 2)}</pre>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

export default function McpPage() {
  // useSearchParams needs a Suspense boundary under cacheComponents.
  return (
    <Suspense fallback={null}>
      <McpPageContent />
    </Suspense>
  );
}
