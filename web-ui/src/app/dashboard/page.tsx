"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, ArrowLeft, PlugZap, RefreshCw } from "lucide-react";
import { ThemeSwitcher } from "@/lib/ui/theme";

export default function DashboardPage() {
  const [iframeKey, setIframeKey] = useState(0);
  const [configured, setConfigured] = useState<boolean | null>(null);

  // The dashboard is served by the system-monitor MCP, so it needs an enabled server of that kind.
  useEffect(() => {
    void fetch("/api/mcp/servers", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { servers?: Array<{ enabled: boolean; protocol: string }> }) =>
        setConfigured(Array.isArray(body?.servers) && body.servers.some((server) => server.enabled && server.protocol === "legacy")))
      .catch(() => setConfigured(false));
  }, []);

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-bg text-fg">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
        <div className="flex items-center gap-3">
          <Link href="/" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Về chat
          </Link>
          <span className="h-5 w-px bg-line" aria-hidden="true" />
          <h1 className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 text-primary" aria-hidden="true" /> Bảng theo dõi máy
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setIframeKey((key) => key + 1)} aria-label="Tải lại bảng theo dõi"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
          <ThemeSwitcher compact />
        </div>
      </header>

      <main className="min-h-0 flex-1">
        {configured === false ? (
          <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
            <PlugZap className="h-8 w-8 text-fg-subtle" aria-hidden="true" />
            <h2 className="text-lg font-semibold">Chưa thêm MCP giám sát máy</h2>
            <p className="text-sm text-fg-muted">Bảng theo dõi lấy dữ liệu từ MCP giám sát máy. Hãy thêm máy chủ đó bằng địa chỉ (URL) ở trang Kết nối MCP.</p>
            <Link href="/mcp" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-on-primary hover:bg-primary-hover">
              <PlugZap className="h-4 w-4" aria-hidden="true" /> Kết nối MCP
            </Link>
          </div>
        ) : configured ? (
          <iframe key={iframeKey} src="/api/mcp/dashboard?asset=html" className="h-full w-full border-none" title="Bảng theo dõi máy từ MCP" referrerPolicy="no-referrer" />
        ) : null}
      </main>
    </div>
  );
}
