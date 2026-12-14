"use client";

import React, { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { ThemeSwitcher } from "@/lib/ui/theme";

interface ProviderView {
  id: string;
  name: string;
  endpoint: string;
  hasKey: boolean;
  models: string[];
  local: boolean;
}

interface FormState {
  id: string | null;
  name: string;
  endpoint: string;
  apiKey: string;
  keepKey: boolean;
  models: string[];
  /** Text typed in the "add model" box, committed with Enter or the Add button. */
  draft: string;
}

interface TestResult {
  reachable: boolean;
  authFailed: boolean;
  available: string[];
  problem: string | null;
}

type Notice = { kind: "success" | "error" | "info"; text: string } | null;

const OLLAMA_ENDPOINT = "http://127.0.0.1:11434/v1";
const OLLAMA_MODEL = "qwen2.5:0.5b";
const EMPTY_FORM: FormState = { id: null, name: "", endpoint: "", apiKey: "", keepKey: false, models: [], draft: "" };

/** Quick fills. Every one of these speaks the OpenAI chat-completion format. */
const PRESETS: Array<{ label: string; name: string; endpoint: string; models: string[] }> = [
  { label: "Ollama (máy này)", name: "Ollama", endpoint: OLLAMA_ENDPOINT, models: [OLLAMA_MODEL] },
  { label: "OpenAI", name: "OpenAI", endpoint: "https://api.openai.com/v1", models: ["gpt-4o-mini"] },
  { label: "OpenRouter", name: "OpenRouter", endpoint: "https://openrouter.ai/api/v1", models: [] },
  { label: "Groq", name: "Groq", endpoint: "https://api.groq.com/openai/v1", models: [] },
  { label: "LM Studio", name: "LM Studio", endpoint: "http://127.0.0.1:1234/v1", models: [] },
];

const GUIDE_STEPS: Array<{ title: string; text: React.ReactNode; commands?: string[] }> = [
  {
    title: "1. Cài nhanh bằng script (khuyến nghị)",
    text: <>Mở PowerShell tại thư mục gốc TestAI (nơi có <code>run.bat</code>). Lệnh sẽ cài Ollama nếu chưa có, tải mô hình và gửi một câu chat thử. Nếu thành công, bỏ qua bước 2 và 3.</>,
    commands: [".\\run.bat ollama"],
  },
  {
    title: "2. Cài thủ công nếu không dùng script",
    text: <>Cài bằng WinGet hoặc tải bộ cài Windows từ <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer" className="text-primary underline">ollama.com/download</a>. Sau khi cài, mở PowerShell mới để cập nhật PATH và kiểm tra phiên bản.</>,
    commands: ["winget install -e --id Ollama.Ollama --source winget", "ollama --version"],
  },
  {
    title: "3. Khởi động Ollama, tải và thử mô hình",
    text: <>Ollama thường chạy nền sau khi cài. Chỉ chạy <code>ollama serve</code> nếu Ollama chưa chạy; giữ terminal đó mở và dùng terminal khác để tải mô hình (~400 MB), kiểm tra nó có trong danh sách và thử chat. Gõ <code>/bye</code> để thoát chat thử.</>,
    commands: ["ollama serve", `ollama pull ${OLLAMA_MODEL}`, "ollama list", `ollama run ${OLLAMA_MODEL}`],
  },
  {
    title: "4. Kết nối với TestAI",
    text: <>Bấm <strong>Thêm nhà cung cấp</strong> → <strong>Ollama (máy này)</strong>. Endpoint là <code className="font-mono wrap-anywhere">{OLLAMA_ENDPOINT}</code>; để trống API key. Bấm <strong>Tải danh sách model</strong> để kiểm tra kết nối, bảo đảm đã chọn <code>{OLLAMA_MODEL}</code>, rồi bấm <strong>Lưu</strong>.</>,
  },
  {
    title: "5. Chọn mô hình ở trang chat",
    text: <>Quay lại chat, mở bộ chọn mô hình cạnh ô nhập, chọn <code>{OLLAMA_MODEL}</code> và gửi một câu thử. Qwen 0.5B phù hợp để thử chat offline; để dùng MCP, chọn mô hình hỗ trợ gọi công cụ (function calling).</>,
  },
];

async function readError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: { message?: unknown }; message?: unknown } | null;
  if (typeof body?.error?.message === "string") return body.error.message;
  if (typeof body?.message === "string") return body.message;
  return `Máy chủ trả lỗi ${response.status}.`;
}

function json(method: string, body?: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
}

async function fetchProviders(): Promise<ProviderView[]> {
  const response = await fetch("/api/providers", { cache: "no-store" });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json() as { providers: ProviderView[] }).providers;
}

function CopyCommand({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable (insecure context); the text stays selectable.
    }
  };
  return (
    <div className="mt-2 flex items-start gap-2 rounded-lg bg-code-bg px-3 py-2">
      <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed text-code-fg select-text">{text}</code>
      <button type="button" onClick={() => void copy()} aria-label="Sao chép lệnh" className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-code-fg/70 hover:bg-white/10 hover:text-code-fg">
        {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      </button>
    </div>
  );
}

export default function ModelsPage() {
  const formId = useId();
  const [providers, setProviders] = useState<ProviderView[] | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const load = useCallback(async () => {
    try {
      setProviders(await fetchProviders());
    } catch (error) {
      setProviders([]);
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Không tải được danh sách nhà cung cấp." });
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchProviders().then(
      (list) => { if (active) setProviders(list); },
      (error: unknown) => {
        if (!active) return;
        setProviders([]);
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "Không tải được danh sách nhà cung cấp." });
      },
    );
    return () => { active = false; };
  }, []);

  const openForm = (provider?: ProviderView) => {
    setNotice(null);
    setFormError(null);
    setTestResult(null);
    setShowKey(false);
    setForm(provider
      ? { id: provider.id, name: provider.name, endpoint: provider.endpoint, apiKey: "", keepKey: provider.hasKey, models: provider.models, draft: "" }
      : { ...EMPTY_FORM });
  };

  const patchForm = (change: Partial<FormState>) => { setForm((current) => current ? { ...current, ...change } : current); setFormError(null); };
  /** Editing the address or key invalidates a previous test result. */
  const patchConnection = (change: Partial<FormState>) => { patchForm(change); setTestResult(null); };

  const addModel = (value: string) => {
    const id = value.trim();
    if (!id) return;
    setForm((current) => current && !current.models.includes(id) ? { ...current, models: [...current.models, id], draft: "" } : current && { ...current, draft: "" });
    setFormError(null);
  };

  const removeModel = (id: string) => patchForm({ models: (form?.models ?? []).filter((item) => item !== id) });

  const applyPreset = (preset: (typeof PRESETS)[number]) => {
    patchConnection({ name: preset.name, endpoint: preset.endpoint, models: preset.models, apiKey: "", keepKey: false, draft: "" });
  };

  /** The model list is what the user typed plus anything still in the "add" box. */
  const finalModels = (state: FormState) => state.draft.trim() && !state.models.includes(state.draft.trim()) ? [...state.models, state.draft.trim()] : state.models;

  const payload = (state: FormState) => ({
    id: state.id ?? undefined,
    name: state.name,
    endpoint: state.endpoint,
    apiKey: state.keepKey && !state.apiKey ? undefined : state.apiKey,
    models: finalModels(state),
  });

  const validate = (state: FormState, needModels: boolean): string | null => {
    if (!state.name.trim()) return "Hãy đặt tên cho nhà cung cấp.";
    if (!state.endpoint.trim()) return "Hãy nhập OpenAI-compatible endpoint.";
    if (needModels && finalModels(state).length === 0) return "Hãy thêm ít nhất một model.";
    return null;
  };

  const testConnection = async () => {
    if (!form) return;
    const problem = validate(form, false);
    if (problem) { setFormError(problem); return; }
    setBusy("test");
    setNotice(null);
    try {
      const response = await fetch("/api/providers/test", json("POST", payload(form)));
      if (!response.ok) { setFormError(await readError(response)); return; }
      setTestResult(await response.json() as TestResult);
    } catch {
      setFormError("Không gửi được yêu cầu tới Web UI.");
    } finally {
      setBusy(null);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form) return;
    const problem = validate(form, true);
    if (problem) { setFormError(problem); return; }
    setBusy("save");
    setNotice(null);
    try {
      const response = await fetch(form.id ? `/api/providers/${form.id}` : "/api/providers", json(form.id ? "PUT" : "POST", payload(form)));
      if (!response.ok) { setFormError(await readError(response)); return; }
      const body = await response.json() as { provider: ProviderView };
      setForm(null);
      setTestResult(null);
      await load();
      setNotice({ kind: "success", text: `Đã lưu “${body.provider.name}” với ${body.provider.models.length} model. Chọn model ở khung chat.` });
    } catch {
      setFormError("Không gửi được yêu cầu tới Web UI.");
    } finally {
      setBusy(null);
    }
  };

  const forget = async (provider: ProviderView) => {
    if (!window.confirm(`Xóa nhà cung cấp “${provider.name}” cùng key đã lưu?`)) return;
    setBusy(`forget:${provider.id}`);
    try {
      const response = await fetch(`/api/providers/${provider.id}`, json("DELETE"));
      if (!response.ok) throw new Error(await readError(response));
      if (form?.id === provider.id) setForm(null);
      await load();
      setNotice({ kind: "info", text: `Đã xóa “${provider.name}”.` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Không xóa được nhà cung cấp." });
    } finally {
      setBusy(null);
    }
  };

  const count = providers?.length ?? 0;
  const inputClass = "w-full min-h-11 rounded-lg border border-line bg-bg px-3 text-sm text-fg placeholder:text-fg-subtle";
  const suggestions = (testResult?.available ?? []).filter((id) => !(form?.models ?? []).includes(id));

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
            <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
            Mô hình
          </h1>
        </div>
        <ThemeSwitcher compact />
      </header>

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
          <section className="space-y-1.5">
            <h2 className="text-2xl font-semibold tracking-tight">Nhà cung cấp AI</h2>
            <p className="max-w-prose text-sm leading-relaxed text-fg-muted">
              Thêm nhiều nhà cung cấp, mỗi nhà là một <strong>OpenAI-compatible endpoint</strong> (<code className="font-mono">/v1/chat/completions</code>) kèm
              key và danh sách model. Model dùng cho từng câu hỏi được chọn ngay ở khung chat. Không giới hạn cửa sổ ngữ cảnh: toàn bộ đoạn chat được gửi đi và nhà cung cấp tự quyết định.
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

          <section aria-labelledby="providers-title" className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 id="providers-title" className="flex items-center gap-2 text-sm font-semibold"><Bot className="h-4 w-4 text-fg-muted" aria-hidden="true" />Nhà cung cấp đã thêm</h3>
              {!form && (
                <button type="button" onClick={() => openForm()} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover">
                  <Plus className="h-4 w-4" aria-hidden="true" /> Thêm nhà cung cấp
                </button>
              )}
            </div>

            {providers === null && <div className="h-20 animate-pulse rounded-xl bg-surface-2" aria-busy="true" aria-label="Đang tải" />}
            {providers !== null && count === 0 && !form && (
              <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-muted">
                Chưa có nhà cung cấp nào. Bấm <strong>Thêm nhà cung cấp</strong>, hoặc làm theo hướng dẫn cài Ollama bên dưới.
              </div>
            )}

            {providers?.map((provider) => {
              const isBusy = busy !== null;
              return (
                <article key={provider.id} className="space-y-3 rounded-2xl border border-line bg-elevated p-4 shadow-sm">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="truncate text-sm font-semibold">{provider.name}</h4>
                      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-fg-muted">{provider.local ? "Mạng nội bộ" : "Internet"}</span>
                      {provider.hasKey && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-fg-muted">Có key</span>}
                    </div>
                    <p className="mt-1 truncate font-mono text-xs text-fg-subtle" title={provider.endpoint}>{provider.endpoint}</p>
                    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Model">
                      {provider.models.map((id) => <li key={id} className="rounded-md bg-surface-2 px-2 py-0.5 font-mono text-xs text-fg-muted">{id}</li>)}
                    </ul>
                    {!provider.local && <p className="mt-2 text-xs text-warning">Chạy ngoài máy bạn: nội dung chat được gửi tới nhà cung cấp.</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => openForm(provider)} disabled={isBusy} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-surface-2 disabled:opacity-50">
                      <Pencil className="h-4 w-4" aria-hidden="true" /> Sửa
                    </button>
                    <button type="button" onClick={() => void forget(provider)} disabled={isBusy} className="ml-auto inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-danger transition-colors hover:bg-danger-soft disabled:opacity-50">
                      {busy === `forget:${provider.id}` ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />} Xóa
                    </button>
                  </div>
                </article>
              );
            })}
          </section>

          {form && (
            <section aria-labelledby={`${formId}-title`} className="rounded-2xl border border-line bg-elevated p-5 shadow-sm">
              <h3 id={`${formId}-title`} className="mb-4 text-sm font-semibold">{form.id ? "Sửa nhà cung cấp" : "Thêm nhà cung cấp"}</h3>
              <form className="space-y-4" onSubmit={(event) => void submit(event)} noValidate>
                {!form.id && (
                  <div className="space-y-1.5">
                    <span className="text-sm font-medium">Điền nhanh</span>
                    <div className="flex flex-wrap gap-2">
                      {PRESETS.map((preset) => (
                        <button key={preset.label} type="button" onClick={() => applyPreset(preset)}
                          className="min-h-9 cursor-pointer rounded-lg border border-line px-3 text-sm transition-colors hover:bg-surface-2">
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor={`${formId}-name`} className="text-sm font-medium">Tên <span className="text-danger" aria-hidden="true">*</span></label>
                  <input id={`${formId}-name`} value={form.name} onChange={(event) => patchForm({ name: event.target.value })} maxLength={60} placeholder="Ví dụ: OpenAI, Ollama, Công ty" className={inputClass} />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor={`${formId}-url`} className="text-sm font-medium">OpenAI-compatible endpoint <span className="text-danger" aria-hidden="true">*</span></label>
                  <input id={`${formId}-url`} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={form.endpoint} onChange={(event) => patchConnection({ endpoint: event.target.value })}
                    placeholder="https://api.openai.com/v1" aria-describedby={`${formId}-url-help`} className={`${inputClass} font-mono`} />
                  <p id={`${formId}-url-help`} className="text-xs text-fg-subtle">
                    Gốc của API, thường kết thúc bằng <code className="font-mono">/v1</code> (Ollama: <code className="font-mono">{OLLAMA_ENDPOINT}</code>). Có thể dán cả <code className="font-mono">…/v1/chat/completions</code>. Ngoài mạng nội bộ phải dùng https://.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor={`${formId}-key`} className="text-sm font-medium">Key API <span className="font-normal text-fg-subtle">(tùy chọn; Ollama trên máy không cần)</span></label>
                  {form.keepKey && !form.apiKey ? (
                    <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3">
                      <span className="text-sm text-fg-muted">Đã lưu key trên máy chủ (ẩn)</span>
                      <button type="button" onClick={() => patchConnection({ keepKey: false })} className="min-h-8 cursor-pointer rounded-md px-2 text-sm font-medium text-primary hover:bg-primary-soft">Nhập key mới</button>
                    </div>
                  ) : (
                    <div className="relative">
                      <input id={`${formId}-key`} type={showKey ? "text" : "password"} autoComplete="off" spellCheck={false} value={form.apiKey} onChange={(event) => patchConnection({ apiKey: event.target.value })}
                        className={`${inputClass} pr-12 font-mono`} />
                      <button type="button" onClick={() => setShowKey((value) => !value)} aria-label={showKey ? "Ẩn key" : "Hiện key"} aria-pressed={showKey}
                        className="absolute inset-y-0 right-1 my-auto flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg">
                        {showKey ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    </div>
                  )}
                  <p className="text-xs text-fg-subtle">Key chỉ lưu trên máy chủ Web UI (<code className="font-mono">.local/models.json</code>) và không gửi lại về trình duyệt.</p>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor={`${formId}-model`} className="text-sm font-medium">Model <span className="text-danger" aria-hidden="true">*</span></label>
                    <button type="button" onClick={() => void testConnection()} disabled={busy !== null}
                      className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50">
                      {busy === "test" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
                      Tải danh sách model
                    </button>
                  </div>

                  {form.models.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5" aria-label="Model đã thêm">
                      {form.models.map((id) => (
                        <li key={id} className="inline-flex items-center gap-1 rounded-md bg-primary-soft py-0.5 pl-2 pr-0.5 font-mono text-xs text-primary-soft-fg">
                          {id}
                          <button type="button" onClick={() => removeModel(id)} aria-label={`Bỏ ${id}`} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded hover:bg-black/10">
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="flex gap-2">
                    <input id={`${formId}-model`} value={form.draft} onChange={(event) => patchForm({ draft: event.target.value })} autoComplete="off" spellCheck={false}
                      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addModel(form.draft); } }}
                      placeholder="Gõ tên model rồi nhấn Enter, ví dụ gpt-4o-mini" className={`${inputClass} font-mono`} />
                    <button type="button" onClick={() => addModel(form.draft)} disabled={!form.draft.trim()}
                      className="min-h-11 shrink-0 cursor-pointer rounded-lg border border-line px-3 text-sm font-medium transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50">Thêm</button>
                  </div>

                  {suggestions.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs text-fg-subtle">Endpoint có {testResult?.available.length} model. Bấm để thêm:</p>
                      <ul className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto" aria-label="Model có sẵn">
                        {suggestions.slice(0, 200).map((id) => (
                          <li key={id}>
                            <button type="button" onClick={() => addModel(id)} className="cursor-pointer rounded-md border border-line px-2 py-0.5 font-mono text-xs text-fg-muted hover:bg-surface-2 hover:text-fg">+ {id}</button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <p className="text-xs text-fg-subtle">Đúng tên API yêu cầu. Thêm nhiều model để đổi qua lại ở khung chat.</p>
                </div>

                {testResult && (
                  <div role="status" className={`flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm ${testResult.reachable && !testResult.authFailed ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
                    {testResult.reachable && !testResult.authFailed ? <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
                    <span>
                      {testResult.problem
                        ?? (testResult.available.length > 0 ? `Kết nối được. Endpoint có ${testResult.available.length} model.` : "Kết nối được (endpoint không liệt kê model; hãy gõ tên model).")}
                    </span>
                  </div>
                )}

                {formError && (
                  <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-danger-soft px-3 py-2.5 text-sm text-danger">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{formError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button type="submit" disabled={busy !== null} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">
                    {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
                    {busy === "save" ? "Đang kiểm tra…" : "Lưu"}
                  </button>
                  <button type="button" onClick={() => { setForm(null); setFormError(null); setTestResult(null); }} disabled={busy !== null} className="min-h-10 cursor-pointer rounded-lg px-3 text-sm font-medium text-fg-muted hover:bg-surface-2 disabled:opacity-50">Hủy</button>
                </div>
              </form>
            </section>
          )}

          <section aria-labelledby="guide-title" className="space-y-3 rounded-2xl border border-line bg-surface p-5">
            <div>
              <h3 id="guide-title" className="text-sm font-semibold">Tự cài Ollama và Qwen 0.5B trên máy này</h3>
              <p className="mt-1 text-xs text-fg-muted">Dành cho Windows. Cần Internet và đủ chỗ trống để cài và tải mô hình; sau đó có thể chat offline bằng CPU, không cần GPU.</p>
            </div>
            <ol className="space-y-3">
              {GUIDE_STEPS.map((step) => (
                <li key={step.title} className="text-sm">
                  <p className="font-medium">{step.title}</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-fg-muted">{step.text}</p>
                  {step.commands?.map((command) => <CopyCommand key={command} text={command} />)}
                </li>
              ))}
            </ol>
            <details className="rounded-lg border border-line px-3 text-sm">
              <summary className="cursor-pointer py-3 font-medium">Xử lý lỗi thường gặp</summary>
              <ul className="list-disc space-y-2 pb-3 pl-5 text-fg-muted">
                <li><strong>Không nhận lệnh <code>ollama</code>:</strong> đóng PowerShell, mở lại và chạy <code>ollama --version</code>. Nếu vẫn lỗi, kiểm tra Ollama đã cài xong.</li>
                <li><strong>Không kết nối được hoặc cổng đã được dùng:</strong> kiểm tra API bên dưới. Nếu có JSON trả về, Ollama đã chạy, không cần mở thêm <code>ollama serve</code>. Nếu không, mở Ollama hoặc kiểm tra ứng dụng nào đang giữ cổng 11434.</li>
                <li><strong>Không thấy Qwen trong danh sách:</strong> kiểm tra <code>ollama list</code>, chạy lại lệnh tải ở bước 3 rồi tải lại danh sách model trên TestAI.</li>
              </ul>
              <div className="pb-3"><CopyCommand text={`Invoke-RestMethod ${OLLAMA_ENDPOINT}/models`} /></div>
            </details>
          </section>
        </div>
      </main>
    </div>
  );
}
