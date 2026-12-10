"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { createSseParser, type ChatMeta, type ChatUsage } from "@/lib/chat/sse";
import { ThemeSwitcher } from "@/lib/ui/theme";
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  Bot,
  CalendarDays,
  Calculator,
  Check,
  CookingPot,
  Copy,
  HeartPulse,
  Info,
  Keyboard,
  LayoutDashboard,
  Menu,
  MessageSquare,
  PenLine,
  PlugZap,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";

type Preset = "accurate" | "calm" | "creative";
type RunState = "streaming" | "done" | "partial" | "error" | "cancelled";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  runState?: RunState;
  finishReason?: string;
  errorMessage?: string;
  meta?: ChatMeta & { daily?: { clock?: boolean; liveData?: boolean } };
  sapState?: SapState;
  stats?: { tokensPerSecond?: number; durationSeconds?: number; completionTokens?: number; ttftMs?: number };
}

interface SapResult { file: string; rows: number; bytes: number; download_url: string | null; link_expires_at: string }
type SapState = { status: "running" } | { status: "done"; result: SapResult } | { status: "error"; message: string } | { status: "cancelled" };

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function SapExportCard({ message, onConfirm, onCancel, busy }: { message: Message; onConfirm(): void; onCancel(): void; busy: boolean }) {
  const state = message.sapState;
  const link = state?.status === "done" && state.result.download_url ? safeHttpUrl(state.result.download_url) : null;
  const expires = state?.status === "done" && state.result.link_expires_at ? new Date(state.result.link_expires_at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <div className="mt-3 rounded-lg border border-line bg-surface p-3 text-sm" role="group" aria-label="Xuất MB51 từ SAP">
      {!state && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onConfirm} disabled={busy} className="min-h-9 cursor-pointer rounded-lg bg-primary px-4 font-medium text-on-primary disabled:cursor-not-allowed disabled:opacity-50">Xác nhận xuất</button>
          <button type="button" onClick={onCancel} disabled={busy} className="min-h-9 cursor-pointer rounded-lg border border-line px-4 hover:bg-surface-2 disabled:opacity-50">Hủy</button>
        </div>
      )}
      {state?.status === "running" && <p role="status" className="text-fg-muted">Đang xuất từ SAP… vui lòng đừng chạm chuột/bàn phím trên máy chủ (khoảng 30–60 giây).</p>}
      {state?.status === "cancelled" && <p className="text-fg-muted">Đã hủy, chưa xuất gì.</p>}
      {state?.status === "error" && <p role="alert" className="flex items-start gap-1.5 text-danger"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{state.message}</p>}
      {state?.status === "done" && (
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-success"><Check className="h-4 w-4" aria-hidden="true" />Đã xuất {state.result.rows} dòng ({Math.max(1, Math.round(state.result.bytes / 1024))} KB).</p>
          <p className="break-all font-mono text-xs text-fg-subtle">{state.result.file}</p>
          {link ? (
            <div className="space-y-1.5">
              <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-line px-3 font-medium text-primary hover:bg-primary-soft">Tải file .xlsx</a>
              <div className="flex items-start gap-1">
                <p className="min-w-0 flex-1 break-all rounded-md bg-surface-2 px-2 py-1.5 font-mono text-[11px] text-fg-muted select-text">{link}</p>
                <CopyButton text={link} />
              </div>
            </div>
          ) : <p className="text-xs text-fg-subtle">Chưa có link tải cho máy khác: chạy lan.bat để bật LAN. File vẫn nằm trong thư mục trên.</p>}
          {link && expires && <p className="text-xs text-fg-subtle">Link hết hạn lúc {expires}; máy khác trong LAN mở được khi lan.bat đang chạy.</p>}
        </div>
      )}
    </div>
  );
}

interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  updatedAt: number;
}

interface ServerStatus {
  online: boolean;
  model: string | null;
  contextTokens?: number;
  message?: string;
}

const PRESETS: Array<{ id: Preset; label: string; hint: string; temperature: number }> = [
  { id: "accurate", label: "Chính xác", hint: "Ít sáng tạo, hợp với tính toán và kiến thức", temperature: 0.2 },
  { id: "calm", label: "Cân bằng", hint: "Mặc định cho hỏi đáp hằng ngày", temperature: 0.5 },
  { id: "creative", label: "Sáng tạo", hint: "Viết lời chúc, tin nhắn; dễ sai dữ kiện hơn", temperature: 0.85 },
];

// Prompts the local 1.5B model handles well (see eval/daily-cases.json results).
const SUGGESTIONS: Array<{ Icon: typeof Bot; label: string; prompt: string }> = [
  { Icon: Calculator, label: "Tính nhanh", prompt: "Áo giá 480.000 đồng giảm 25% thì còn bao nhiêu?" },
  { Icon: PenLine, label: "Viết tin nhắn", prompt: "Viết tin nhắn xin nghỉ phép một ngày gửi quản lý" },
  { Icon: CookingPot, label: "Nấu ăn", prompt: "Luộc trứng gà bao lâu thì chín?" },
  { Icon: Keyboard, label: "Máy tính", prompt: "Làm sao tính tổng một cột trong Excel?" },
  { Icon: CalendarDays, label: "Ngày giờ", prompt: "Hôm nay là thứ mấy?" },
  { Icon: HeartPulse, label: "Sức khỏe", prompt: "Ngồi máy tính nhiều nên làm gì để đỡ mỏi mắt?" },
];

const SETTINGS_KEY = "local-ai-ui-settings:v2";
const CONVERSATIONS_KEY = "local-ai-conversations:v1";
const MAX_SAVED_CONVERSATIONS = 30;

const nowTime = () => new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const makeTitle = (text: string) => (text.length > 40 ? `${text.slice(0, 40).trimEnd()}…` : text);

function sourceReferences(message: Message): Array<{ path: string; startLine: number; endLine: number }> {
  const sources = message.meta?.sources;
  if (!Array.isArray(sources)) return [];
  return sources.flatMap((source) => {
    if (!source || typeof source !== "object") return [];
    const item = source as Record<string, unknown>;
    if (typeof item.path !== "string" || typeof item.startLine !== "number" || typeof item.endLine !== "number") return [];
    return [{ path: item.path, startLine: item.startLine, endLine: item.endLine }];
  });
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      aria-label={copied ? "Đã sao chép" : "Sao chép câu trả lời"}
      title={copied ? "Đã sao chép" : "Sao chép"}
      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg"
    >
      {copied ? <Check className="h-4 w-4 text-success" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
    </button>
  );
}

function TypingIndicator() {
  return (
    <div className="flex items-center gap-1 py-1.5" role="status" aria-label="Đang soạn câu trả lời">
      {[0, 1, 2].map((dot) => (
        <span key={dot} className="typing-dot h-1.5 w-1.5 rounded-full bg-fg-subtle" style={{ animationDelay: `${dot * 150}ms` }} />
      ))}
    </div>
  );
}

function AssistantMessage({ message, onRetry, canRetry, onSapConfirm, onSapCancel, sapBusy }: { message: Message; onRetry(): void; canRetry: boolean; onSapConfirm(): void; onSapCancel(): void; sapBusy: boolean }) {
  const sources = sourceReferences(message);
  const stateLabel = message.runState === "partial" ? "Câu trả lời chưa đầy đủ" : message.runState === "cancelled" ? "Đã dừng" : message.runState === "error" ? "Có lỗi" : null;
  return (
    <div className="flex gap-3">
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-soft-fg" aria-hidden="true">
        <Sparkles className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        {message.content ? (
          <div className="answer text-[15px] text-fg select-text">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                table: ({ children }) => <div className="my-3 overflow-x-auto rounded-lg border border-line"><table className="w-full border-collapse text-left text-sm">{children}</table></div>,
                thead: ({ children }) => <thead className="bg-surface-2">{children}</thead>,
                th: ({ children }) => <th className="border-b border-line px-3 py-2 font-semibold">{children}</th>,
                td: ({ children }) => <td className="border-b border-line px-3 py-2 align-top">{children}</td>,
                code({ className, children, ...props }) {
                  const block = /language-/.test(className || "") || String(children).includes("\n");
                  return block
                    ? <pre className="my-2 overflow-x-auto rounded-lg bg-code-bg p-3 font-mono text-[13px] leading-relaxed text-code-fg"><code {...props}>{children}</code></pre>
                    : <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[13px]" {...props}>{children}</code>;
                },
              }}
            >
              {message.content}
            </ReactMarkdown>
          </div>
        ) : message.runState === "streaming" ? <TypingIndicator /> : null}

        {message.finishReason === "length" && <p className="mt-2 text-sm text-warning">Câu trả lời bị cắt vì đạt giới hạn độ dài. Hãy hỏi “viết tiếp” hoặc tăng độ dài trong Cài đặt.</p>}
        {typeof message.meta?.contextDropped === "number" && message.meta.contextDropped > 0 && (
          <p className="mt-2 text-sm text-warning">Đã bỏ bớt {message.meta.contextDropped} tin nhắn cũ để vừa bộ nhớ của mô hình; với chủ đề mới hãy mở đoạn chat mới.</p>
        )}
        {message.errorMessage && (
          <p role="alert" className="mt-2 flex items-start gap-1.5 text-sm text-danger"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{message.errorMessage}</p>
        )}
        {message.meta?.sapExport && message.runState !== "streaming" && (
          <SapExportCard message={message} onConfirm={onSapConfirm} onCancel={onSapCancel} busy={sapBusy} />
        )}
        {message.meta?.tool?.status === "not_configured" && (
          <Link href="/mcp" className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm font-medium text-primary hover:bg-primary-soft">
            <PlugZap className="h-4 w-4" aria-hidden="true" /> Kết nối MCP
          </Link>
        )}

        {message.runState && message.runState !== "streaming" && (
          <div className="mt-2 flex flex-wrap items-center gap-1 text-xs text-fg-subtle">
            {message.content && <CopyButton text={message.content} />}
            {canRetry && (
              <button type="button" onClick={onRetry} aria-label="Hỏi lại" title="Hỏi lại"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-surface-2 hover:text-fg">
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            {stateLabel && <span className={message.runState === "error" ? "text-danger" : "text-warning"}>{stateLabel}</span>}
            {message.meta?.daily?.clock && <span>· theo đồng hồ máy</span>}
            {message.meta?.tool && message.meta.tool.status !== "not_configured" && <span>· dữ liệu từ MCP</span>}
            {message.stats?.durationSeconds !== undefined && <span className="tabular-nums">· {message.stats.durationSeconds} giây</span>}
            {(message.stats?.tokensPerSecond !== undefined || message.meta?.inputTokens !== undefined || message.meta?.tool) && (
              <details className="ml-1">
                <summary className="cursor-pointer rounded px-1 hover:text-fg">Chi tiết</summary>
                <div className="mt-1.5 space-y-1 rounded-lg border border-line bg-surface p-2.5 tabular-nums">
                  {message.stats?.ttftMs !== undefined && <div>Thời gian ra chữ đầu: {message.stats.ttftMs} ms</div>}
                  {message.stats?.completionTokens !== undefined && <div>Token đầu ra: {message.stats.completionTokens}</div>}
                  {message.stats?.tokensPerSecond !== undefined && <div>Tốc độ: {message.stats.tokensPerSecond} token/giây</div>}
                  {message.meta?.inputTokens !== undefined && <div>Token đầu vào{message.meta.tokenEstimate ? " (ước tính)" : ""}: {message.meta.inputTokens}</div>}
                  {message.meta?.tool && <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px]">{JSON.stringify(message.meta.tool.data ?? message.meta.tool.error ?? null, null, 2)}</pre>}
                </div>
              </details>
            )}
          </div>
        )}

        {sources.length > 0 && (
          <div className="mt-3 rounded-lg border border-line bg-surface p-3 text-xs">
            <div className="mb-1 font-medium text-fg-muted">Nguồn trong tài liệu dự án</div>
            <ul className="space-y-0.5 font-mono text-fg-subtle">
              {sources.map((source, index) => <li key={`${source.path}:${index}`} className="break-all">{source.path}:{source.startLine}-{source.endLine}</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

export default function Home() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [modal, setModal] = useState<"settings" | "search" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const [preset, setPreset] = useState<Preset>("calm");
  const [maxTokens, setMaxTokens] = useState(768);
  const [useDocs, setUseDocs] = useState(false);
  const [saveHistory, setSaveHistory] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const [serverStatus, setServerStatus] = useState<ServerStatus>({ online: false, model: null });
  const [statusChecked, setStatusChecked] = useState(false);
  const [mcpState, setMcpState] = useState<"unknown" | "connected" | "other" | "not_configured" | "unavailable">("unknown");

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const current = conversations.find((conversation) => conversation.id === activeId) ?? null;
  const messages = useMemo(() => current?.messages ?? [], [current]);

  // Restore settings and (optionally) saved conversations.
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null") as Record<string, unknown> | null;
        if (settings?.version === 2) {
          if (settings.preset === "accurate" || settings.preset === "calm" || settings.preset === "creative") setPreset(settings.preset);
          if (typeof settings.maxTokens === "number") setMaxTokens(Math.max(128, Math.min(768, Math.round(settings.maxTokens))));
          if (typeof settings.useDocs === "boolean") setUseDocs(settings.useDocs);
          if (typeof settings.saveHistory === "boolean") setSaveHistory(settings.saveHistory);
          if (settings.saveHistory !== false) {
            const saved = JSON.parse(localStorage.getItem(CONVERSATIONS_KEY) ?? "[]") as Conversation[];
            if (Array.isArray(saved)) setConversations(saved.filter((item) => item && typeof item.id === "string" && Array.isArray(item.messages)));
          }
        }
      } catch {
        // Ignore invalid local data.
      }
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ version: 2, preset, maxTokens, useDocs, saveHistory }));
      if (saveHistory) {
        const finished = conversations
          .map((conversation) => ({ ...conversation, messages: conversation.messages.filter((message) => message.runState !== "streaming") }))
          .filter((conversation) => conversation.messages.length > 0)
          .slice(0, MAX_SAVED_CONVERSATIONS);
        localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(finished));
      } else {
        localStorage.removeItem(CONVERSATIONS_KEY);
      }
    } catch {
      // Storage full or unavailable.
    }
  }, [loaded, preset, maxTokens, useDocs, saveHistory, conversations]);

  useEffect(() => {
    const check = async () => {
      try {
        const response = await fetch("/api/status", { cache: "no-store" });
        const data = await response.json();
        setServerStatus({
          online: data.online === true,
          model: typeof data.model === "string" ? data.model : null,
          contextTokens: typeof data.contextTokens === "number" ? data.contextTokens : undefined,
          message: typeof data.message === "string" ? data.message : undefined,
        });
      } catch {
        setServerStatus({ online: false, model: null });
      } finally {
        setStatusChecked(true);
      }
    };
    void check();
    const interval = setInterval(() => void check(), 10000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch("/api/mcp", { cache: "no-store" });
        const body = await response.json();
        const others = Array.isArray(body.servers) ? body.servers as Array<{ enabled?: boolean; toolNames?: unknown[] }> : [];
        const hasOther = others.some((item) => item.enabled && Array.isArray(item.toolNames) && item.toolNames.length > 0);
        setMcpState(body.status === "connected" ? "connected" : body.status === "unavailable" ? "unavailable" : hasOther ? "other" : "not_configured");
      } catch {
        setMcpState("unavailable");
      }
    })();
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 160;
    if (nearBottom || isLoading) element.scrollTo({ top: element.scrollHeight });
  }, [messages, isLoading]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  }, [input]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setModal(null);
        setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const newChat = () => {
    abortRef.current?.abort();
    setActiveId(null);
    setInput("");
    setSidebarOpen(false);
    textareaRef.current?.focus();
  };

  const deleteConversation = (id: string) => {
    setConversations((previous) => previous.filter((conversation) => conversation.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const updateAssistant = (conversationId: string, assistantId: string, patch: Partial<Message>) => {
    setConversations((previous) => previous.map((conversation) => conversation.id === conversationId
      ? { ...conversation, messages: conversation.messages.map((message) => message.id === assistantId ? { ...message, ...patch } : message) }
      : conversation));
  };

  const sapAbortRef = useRef<AbortController | null>(null);
  const [sapBusy, setSapBusy] = useState(false);

  const confirmSapExport = async (message: Message) => {
    const confirmation = message.meta?.sapExport?.confirmation;
    const conversationId = current?.id;
    if (!confirmation || !conversationId || sapBusy) return;
    const controller = new AbortController();
    sapAbortRef.current = controller;
    setSapBusy(true);
    updateAssistant(conversationId, message.id, { sapState: { status: "running" } });
    try {
      const response = await fetch("/api/sap/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation }),
        signal: controller.signal,
      });
      const body = await response.json().catch(() => null) as ({ error?: { message?: unknown } } & Partial<SapResult>) | null;
      if (!response.ok || !body || typeof body.file !== "string") {
        const text = typeof body?.error?.message === "string" ? body.error.message : `Máy chủ trả lỗi ${response.status}`;
        updateAssistant(conversationId, message.id, { sapState: { status: "error", message: text } });
      } else {
        updateAssistant(conversationId, message.id, { sapState: { status: "done", result: { file: body.file, rows: Number(body.rows) || 0, bytes: Number(body.bytes) || 0, download_url: typeof body.download_url === "string" ? body.download_url : null, link_expires_at: body.link_expires_at ?? "" } } });
      }
    } catch (error) {
      updateAssistant(conversationId, message.id, { sapState: controller.signal.aborted ? { status: "cancelled" } : { status: "error", message: error instanceof Error ? error.message : "Không xuất được." } });
    } finally {
      sapAbortRef.current = null;
      setSapBusy(false);
    }
  };

  const cancelSapExport = (message: Message) => {
    const conversationId = current?.id;
    if (conversationId) updateAssistant(conversationId, message.id, { sapState: { status: "cancelled" } });
  };

  const send = async (text: string, history?: Message[]) => {
    const question = text.trim();
    if (!question || isLoading) return;
    setInput("");

    const conversationId = current?.id ?? `conv-${Date.now()}`;
    const previous = history ?? messages;
    const userMessage: Message = { id: `${Date.now()}-u`, role: "user", content: question, timestamp: nowTime() };
    const assistantId = `${Date.now()}-a`;
    const assistantMessage: Message = { id: assistantId, role: "assistant", content: "", timestamp: nowTime(), runState: "streaming" };

    setConversations((list) => {
      const nextMessages = [...previous, userMessage, assistantMessage];
      const exists = list.some((conversation) => conversation.id === conversationId);
      if (!exists) return [{ id: conversationId, title: makeTitle(question), messages: nextMessages, updatedAt: Date.now() }, ...list];
      return [
        { ...list.find((conversation) => conversation.id === conversationId)!, messages: nextMessages, updatedAt: Date.now() },
        ...list.filter((conversation) => conversation.id !== conversationId),
      ];
    });
    setActiveId(conversationId);
    setIsLoading(true);

    const apiMessages = [...previous.filter((message) => message.runState !== "error" || message.content), userMessage]
      .map((message) => ({ role: message.role, content: message.content }))
      .filter((message) => message.content)
      .slice(-40);

    const started = performance.now();
    let content = "";
    let meta: ChatMeta | undefined;
    let usage: ChatUsage | undefined;
    let finishReason: string | undefined;
    let streamError: string | undefined;
    let done = false;
    let ttftMs: number | undefined;
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: apiMessages,
          temperature: PRESETS.find((item) => item.id === preset)?.temperature ?? 0.5,
          top_p: 0.9,
          max_tokens: maxTokens,
          stream: true,
          useDocs,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: { message?: unknown } } | null;
        throw new Error(typeof body?.error?.message === "string" ? body.error.message : `Máy chủ trả lỗi ${response.status}`);
      }
      if (!response.body) throw new Error("Máy chủ không trả nội dung.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser();
      const handle = (events: ReturnType<typeof parser.push>) => {
        for (const event of events) {
          if (event.type === "delta") {
            if (ttftMs === undefined) ttftMs = Math.round(performance.now() - started);
            content += event.content;
            updateAssistant(conversationId, assistantId, { content });
          } else if (event.type === "meta") meta = event.meta;
          else if (event.type === "usage") usage = event.usage;
          else if (event.type === "finish") finishReason = event.reason;
          else if (event.type === "error") { streamError = event.error.message; break; }
          else if (event.type === "done") { done = true; break; }
        }
      };
      try {
        while (!done && !streamError) {
          const chunk = await reader.read();
          if (chunk.done) break;
          handle(parser.push(decoder.decode(chunk.value, { stream: true })));
        }
        if (!done && !streamError) {
          handle(parser.push(decoder.decode()));
          if (!done && !streamError) handle(parser.finish());
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      const elapsed = performance.now() - started;
      const completionTokens = typeof usage?.completion_tokens === "number" ? usage.completion_tokens : undefined;
      updateAssistant(conversationId, assistantId, {
        content,
        runState: streamError ? "error" : done ? "done" : "partial",
        finishReason,
        errorMessage: streamError,
        meta,
        stats: {
          ttftMs,
          durationSeconds: Math.round(elapsed / 100) / 10,
          completionTokens,
          tokensPerSecond: completionTokens === undefined ? undefined : Math.round((completionTokens / Math.max((elapsed - (ttftMs ?? 0)) / 1000, 0.001)) * 10) / 10,
        },
      });
    } catch (error) {
      const cancelled = controller.signal.aborted;
      const raw = error instanceof Error ? error.message : "Đã xảy ra lỗi";
      const friendly = /fetch|network|Failed/i.test(raw) ? "Không kết nối được Web UI. Kiểm tra cửa sổ chạy run.bat còn mở." : raw;
      updateAssistant(conversationId, assistantId, {
        content,
        runState: cancelled ? "cancelled" : "error",
        errorMessage: cancelled ? undefined : friendly,
        meta,
        stats: { ttftMs, durationSeconds: Math.round((performance.now() - started) / 100) / 10 },
      });
    } finally {
      setIsLoading(false);
      abortRef.current = null;
    }
  };

  const retryLast = () => {
    const lastUserIndex = messages.findLastIndex((message) => message.role === "user");
    if (lastUserIndex < 0) return;
    void send(messages[lastUserIndex].content, messages.slice(0, lastUserIndex));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(input);
    }
  };

  const filtered = searchQuery.trim()
    ? conversations.filter((conversation) => {
      const query = searchQuery.toLowerCase();
      return conversation.title.toLowerCase().includes(query) || conversation.messages.some((message) => message.content.toLowerCase().includes(query));
    })
    : conversations;

  const modelLabel = serverStatus.model?.replace(/\.gguf$/i, "") ?? "Chưa rõ mô hình";
  const presetInfo = PRESETS.find((item) => item.id === preset)!;

  const composer = (
    <div className="mx-auto w-full max-w-3xl">
      <div className="rounded-2xl border border-line bg-elevated shadow-sm transition-colors focus-within:border-line-strong">
        <label htmlFor="chat-input" className="sr-only">Câu hỏi</label>
        <textarea
          id="chat-input"
          ref={textareaRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={serverStatus.online || !statusChecked ? "Hỏi bất cứ điều gì bằng tiếng Việt…" : "Mô hình chưa chạy — vẫn có thể gõ trước"}
          rows={1}
          maxLength={8000}
          className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] leading-relaxed text-fg placeholder:text-fg-subtle focus:outline-none"
        />
        <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5">
          <div className="flex min-w-0 items-center gap-1">
            <button type="button" onClick={() => setUseDocs((value) => !value)} aria-pressed={useDocs}
              title="Trả lời bằng cách trích tài liệu README/docs của dự án"
              className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${useDocs ? "bg-primary-soft text-primary-soft-fg" : "text-fg-muted hover:bg-surface-2 hover:text-fg"}`}>
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Tài liệu dự án</span>
            </button>
            <button type="button" onClick={() => setModal("settings")} title={presetInfo.hint}
              className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {presetInfo.label}
            </button>
          </div>
          {isLoading ? (
            <button type="button" onClick={() => abortRef.current?.abort()} aria-label="Dừng trả lời"
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-fg text-bg transition-opacity hover:opacity-85">
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button type="button" onClick={() => void send(input)} disabled={!input.trim()} aria-label="Gửi"
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-on-primary transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-30">
              <ArrowUp className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <p className="mt-2 text-center text-xs text-fg-subtle">
        AI chạy offline trên máy bạn và có thể trả lời sai. Kiểm tra lại thông tin quan trọng về sức khỏe, tiền bạc.
      </p>
    </div>
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-bg text-fg">
      {/* Sidebar */}
      {sidebarOpen && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setSidebarOpen(false)} aria-hidden="true" />}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-line bg-surface transition-transform md:static md:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}
        aria-label="Thanh bên"
      >
        <div className="flex h-14 items-center justify-between gap-2 px-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-on-primary" aria-hidden="true"><Sparkles className="h-4 w-4" /></div>
            <span className="text-sm font-semibold">Trợ lý AI cục bộ</span>
          </div>
          <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Đóng thanh bên" className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 md:hidden">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <nav className="space-y-0.5 px-2" aria-label="Chức năng">
          <button type="button" onClick={newChat} className="flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors hover:bg-surface-2">
            <SquarePen className="h-4 w-4 text-fg-muted" aria-hidden="true" /> Đoạn chat mới
          </button>
          <button type="button" onClick={() => { setModal("search"); setSidebarOpen(false); }} className="flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-surface-2">
            <Search className="h-4 w-4 text-fg-muted" aria-hidden="true" /> Tìm đoạn chat
          </button>
          <Link href="/mcp" className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-surface-2">
            <PlugZap className="h-4 w-4 text-fg-muted" aria-hidden="true" />
            <span className="flex-1">Kết nối MCP</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${mcpState === "connected" || mcpState === "other" ? "bg-success-soft text-success" : mcpState === "unavailable" ? "bg-danger-soft text-danger" : "bg-surface-2 text-fg-muted"}`}>
              {mcpState === "connected" || mcpState === "other" ? "Đã nối" : mcpState === "unavailable" ? "Lỗi" : mcpState === "not_configured" ? "Chưa nối" : "…"}
            </span>
          </Link>
          {mcpState === "connected" && (
            <Link href="/dashboard" className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-surface-2">
              <LayoutDashboard className="h-4 w-4 text-fg-muted" aria-hidden="true" /> Bảng theo dõi máy
            </Link>
          )}
        </nav>

        <div className="mt-4 flex-1 overflow-y-auto px-2">
          <h2 className="px-3 pb-1.5 text-xs font-medium text-fg-subtle">Gần đây</h2>
          {conversations.length === 0 ? (
            <p className="px-3 py-2 text-xs text-fg-subtle">Chưa có đoạn chat nào.</p>
          ) : (
            <ul className="space-y-0.5">
              {conversations.map((conversation) => (
                <li key={conversation.id} className="group relative">
                  <button type="button" onClick={() => { setActiveId(conversation.id); setSidebarOpen(false); }}
                    aria-current={conversation.id === activeId ? "page" : undefined}
                    className={`flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-lg py-1.5 pl-3 pr-10 text-left text-sm transition-colors ${conversation.id === activeId ? "bg-surface-2 font-medium text-fg" : "text-fg-muted hover:bg-surface-2 hover:text-fg"}`}>
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
                    <span className="truncate">{conversation.title}</span>
                  </button>
                  <button type="button" onClick={() => deleteConversation(conversation.id)} aria-label={`Xóa “${conversation.title}”`}
                    className="absolute inset-y-0 right-1 my-auto flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-fg-subtle opacity-0 transition-opacity hover:bg-danger-soft hover:text-danger focus-visible:opacity-100 group-hover:opacity-100">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-2 border-t border-line p-3">
          <ThemeSwitcher />
          <button type="button" onClick={() => { setModal("settings"); setSidebarOpen(false); }} className="flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-surface-2">
            <Settings className="h-4 w-4 text-fg-muted" aria-hidden="true" /> Cài đặt
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-3 md:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" onClick={() => setSidebarOpen(true)} aria-label="Mở thanh bên" className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 md:hidden">
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <h1 className="truncate text-sm font-medium">{current?.title ?? "Đoạn chat mới"}</h1>
          </div>
          <button type="button" onClick={() => setModal("settings")} title="Thông tin mô hình"
            className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-xs text-fg-muted transition-colors hover:bg-surface-2">
            <span className={`h-2 w-2 shrink-0 rounded-full ${serverStatus.online ? "bg-success" : statusChecked ? "bg-danger" : "bg-fg-subtle"}`} aria-hidden="true" />
            <span className="truncate font-mono">{serverStatus.online ? modelLabel : statusChecked ? "Mô hình chưa chạy" : "Đang kiểm tra…"}</span>
          </button>
        </header>

        {statusChecked && !serverStatus.online && (
          <div role="status" className="flex items-start gap-2 border-b border-line bg-warning-soft px-4 py-2.5 text-sm text-warning">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Chưa kết nối được mô hình AI. Mở <code className="font-mono">run.bat</code> (hoặc <code className="font-mono">run.bat ai</code>) rồi đợi vài giây; trang sẽ tự cập nhật.</span>
          </div>
        )}

        <main ref={scrollRef} className="flex-1 overflow-y-auto">
          {messages.length === 0 ? (
            <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 py-10">
              <div className="mb-8 text-center animate-fade-in">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-soft text-primary-soft-fg" aria-hidden="true">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Hôm nay bạn cần giúp gì?</h2>
                <p className="mt-2 text-sm text-fg-muted">Hỏi đáp hằng ngày, tính toán, viết tin nhắn — chạy hoàn toàn trên máy của bạn.</p>
              </div>
              {composer}
              <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {SUGGESTIONS.map(({ Icon, label, prompt }) => (
                  <button key={prompt} type="button" onClick={() => void send(prompt)} disabled={isLoading}
                    className="group flex min-h-16 cursor-pointer items-start gap-3 rounded-xl border border-line bg-elevated p-3 text-left transition-colors hover:border-line-strong hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <span>
                      <span className="block text-xs font-medium text-fg-muted">{label}</span>
                      <span className="block text-sm leading-snug text-fg">{prompt}</span>
                    </span>
                  </button>
                ))}
              </div>
              <details className="mx-auto mt-6 w-full max-w-xl text-sm text-fg-muted">
                <summary className="flex cursor-pointer items-center justify-center gap-1.5 text-xs hover:text-fg">
                  <Info className="h-3.5 w-3.5" aria-hidden="true" /> Mẹo để mô hình nhỏ trả lời tốt hơn
                </summary>
                <ul className="mt-3 list-disc space-y-1.5 rounded-xl border border-line bg-surface p-4 pl-8 text-[13px] leading-relaxed">
                  <li>Hỏi một ý mỗi lần, câu ngắn và rõ (“Đổi 5 km sang mét”).</li>
                  <li>Đưa đủ số liệu khi cần tính; mô hình không biết giá vàng, tỷ giá, thời tiết hôm nay.</li>
                  <li>Chủ đề mới nên mở <strong>Đoạn chat mới</strong> — bộ nhớ hội thoại của mô hình có hạn.</li>
                  <li>Chọn chế độ <strong>Chính xác</strong> cho tính toán, <strong>Sáng tạo</strong> khi viết lời chúc.</li>
                  <li>Muốn hỏi số liệu thật của máy (RAM, CPU), hãy <Link href="/mcp" className="text-primary underline">kết nối MCP</Link>.</li>
                </ul>
              </details>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6" aria-live="polite" aria-busy={isLoading}>
              {messages.map((message, index) => message.role === "user" ? (
                <div key={message.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-surface-2 px-4 py-2.5 text-[15px] leading-relaxed text-fg select-text">
                    {message.content}
                  </div>
                </div>
              ) : (
                <AssistantMessage key={message.id} message={message} onRetry={retryLast} canRetry={!isLoading && index === messages.length - 1}
                  onSapConfirm={() => void confirmSapExport(message)} onSapCancel={() => cancelSapExport(message)} sapBusy={sapBusy} />
              ))}
            </div>
          )}
        </main>

        {messages.length > 0 && <div className="shrink-0 px-4 pt-2 pb-3">{composer}</div>}
      </div>

      {/* Settings */}
      {modal === "settings" && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onClick={() => setModal(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={(event) => event.stopPropagation()}
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-line bg-elevated p-5 shadow-xl animate-fade-in sm:rounded-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 id="settings-title" className="text-base font-semibold">Cài đặt</h2>
              <button type="button" onClick={() => setModal(null)} aria-label="Đóng" autoFocus className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-5 text-sm">
              <section className="space-y-2 rounded-xl border border-line bg-surface p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 font-medium"><Bot className="h-4 w-4 text-fg-muted" aria-hidden="true" />Mô hình</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${serverStatus.online ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}>{serverStatus.online ? "Đang chạy" : "Chưa chạy"}</span>
                </div>
                <p className="break-all font-mono text-xs text-fg-muted">{serverStatus.model ?? "Chưa rõ"}</p>
                {serverStatus.contextTokens !== undefined && <p className="text-xs text-fg-subtle">Bộ nhớ hội thoại: {serverStatus.contextTokens.toLocaleString("vi-VN")} token. Đổi mô hình bằng <code className="font-mono">LLAMA_MODEL_PATH</code> rồi chạy lại run.bat.</p>}
              </section>

              <section className="space-y-2">
                <h3 className="font-medium">Giao diện</h3>
                <ThemeSwitcher />
              </section>

              <section className="space-y-2">
                <h3 className="font-medium">Cách trả lời</h3>
                <div className="space-y-1.5" role="radiogroup" aria-label="Cách trả lời">
                  {PRESETS.map((item) => (
                    <button key={item.id} type="button" role="radio" aria-checked={preset === item.id} onClick={() => setPreset(item.id)}
                      className={`flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${preset === item.id ? "border-primary bg-primary-soft" : "border-line hover:bg-surface-2"}`}>
                      <span>
                        <span className={`block font-medium ${preset === item.id ? "text-primary-soft-fg" : ""}`}>{item.label}</span>
                        <span className="block text-xs text-fg-muted">{item.hint}</span>
                      </span>
                      {preset === item.id && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                    </button>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="max-tokens" className="font-medium">Độ dài tối đa</label>
                  <span className="font-mono text-xs tabular-nums text-fg-muted">{maxTokens} token</span>
                </div>
                <input id="max-tokens" type="range" min={128} max={768} step={64} value={maxTokens} onChange={(event) => setMaxTokens(Number(event.target.value))} className="w-full accent-primary" />
                <p className="text-xs text-fg-subtle">Ngắn hơn thì trả lời nhanh hơn và ít lan man. Khoảng 256–512 là hợp với mô hình nhỏ.</p>
              </section>

              <section className="space-y-2">
                <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3">
                  <span>
                    <span className="block font-medium">Lưu lịch sử chat trên trình duyệt này</span>
                    <span className="block text-xs text-fg-subtle">Tối đa {MAX_SAVED_CONVERSATIONS} đoạn chat, chỉ lưu trên máy này.</span>
                  </span>
                  <input type="checkbox" checked={saveHistory} onChange={(event) => setSaveHistory(event.target.checked)} className="h-5 w-5 accent-primary" />
                </label>
                {conversations.length > 0 && (
                  <button type="button" onClick={() => { if (window.confirm("Xóa toàn bộ lịch sử chat?")) { setConversations([]); setActiveId(null); } }}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm font-medium text-danger hover:bg-danger-soft">
                    <Trash2 className="h-4 w-4" aria-hidden="true" /> Xóa toàn bộ lịch sử
                  </button>
                )}
              </section>
            </div>

            <div className="mt-6 flex justify-end">
              <button type="button" onClick={() => setModal(null)} className="min-h-10 cursor-pointer rounded-lg bg-primary px-4 text-sm font-medium text-on-primary hover:bg-primary-hover">Xong</button>
            </div>
          </div>
        </div>
      )}

      {/* Search */}
      {modal === "search" && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[12dvh]" onClick={() => setModal(null)}>
          <div role="dialog" aria-modal="true" aria-label="Tìm đoạn chat" onClick={(event) => event.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-line bg-elevated p-3 shadow-xl animate-fade-in">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
              <input type="search" autoFocus value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} aria-label="Từ khóa"
                placeholder="Tìm theo tên hoặc nội dung…" className="min-h-11 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle" />
            </div>
            <ul className="mt-2 max-h-80 space-y-0.5 overflow-y-auto">
              {filtered.length === 0 ? (
                <li className="py-8 text-center text-sm text-fg-subtle">Không tìm thấy đoạn chat phù hợp.</li>
              ) : filtered.map((conversation) => (
                <li key={conversation.id}>
                  <button type="button" onClick={() => { setActiveId(conversation.id); setModal(null); }}
                    className="w-full cursor-pointer rounded-lg px-3 py-2 text-left hover:bg-surface-2">
                    <div className="truncate text-sm font-medium">{conversation.title}</div>
                    <div className="truncate text-xs text-fg-subtle">{conversation.messages.find((message) => message.role === "assistant")?.content || "Chưa có câu trả lời"}</div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
