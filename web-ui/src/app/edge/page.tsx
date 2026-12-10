"use client";
import { useState } from "react";
import Link from "next/link";

export default function EdgePage() {
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const response = await fetch("/api/mcp/edge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: confirmation ? "confirm" : "prepare", confirmation }) });
      const body = await response.json();
      if (!response.ok || body.status !== "success") throw new Error(body.error?.message ?? "MCP chưa hỗ trợ mở Edge. Hãy khởi động lại MCP bằng bản mới.");
      if (confirmation) { setConfirmation(null); setMessage(body.data.message); }
      else { setConfirmation(body.data.confirmation); setMessage("Xác nhận mở Microsoft Edge trên máy chạy MCP? Xác nhận có hiệu lực 60 giây."); }
    } catch (error) { setConfirmation(null); setMessage(error instanceof Error ? error.message : "Không mở được Edge."); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-lg space-y-5 p-8 text-fg">
    <Link href="/" className="text-primary underline">← Về chat</Link>
    <h1 className="text-xl font-semibold">Mở Microsoft Edge</h1>
    <p>Chỉ mở Edge trên máy chạy MCP. Không chạy lệnh tùy ý, không đóng ứng dụng hoặc thay đổi tệp.</p>
    {message && <p role="status">{message}</p>}
    <button disabled={busy} onClick={() => void run()} className="rounded-lg bg-primary px-4 py-3 text-on-primary disabled:opacity-50">{busy ? "Đang xử lý…" : confirmation ? "Xác nhận mở Edge" : "Chuẩn bị mở Edge"}</button>
    {confirmation && <button onClick={() => { setConfirmation(null); setMessage("Đã hủy."); }} className="ml-3 rounded-lg border border-line px-4 py-3">Hủy</button>}
  </main>;
}