import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as statusGet } from "../src/app/api/status/route";
import { POST as chatPost } from "../src/app/api/chat/route";
import { GET as mcpGet, POST as mcpPost } from "../src/app/api/mcp/route";
import { GET as dashboardProxyGet } from "../src/app/api/mcp/dashboard/[...resource]/route";
import { GET as serversGet, POST as serversPost } from "../src/app/api/mcp/servers/route";
import { POST as serversTest } from "../src/app/api/mcp/servers/test/route";
import { PUT as serverPut, DELETE as serverDelete } from "../src/app/api/mcp/servers/[id]/route";
import { GET as oauthCallback } from "../src/app/api/mcp/oauth/callback/route";
import { listMcpServers, setMcpServersForTests } from "../src/lib/server/mcp-servers";
import { connectMonitor, fixtureServer } from "./mcp-fixture";

const origin = "http://web.fixture";

function chatRequest(body: Record<string, unknown>, signal?: AbortSignal) {
  return new Request(`${origin}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
    signal,
  });
}

function mcpRequest(body: Record<string, unknown>) {
  return new Request(`${origin}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  connectMonitor("http://mcp.fixture/prefix");
  vi.stubEnv("LLAMA_BASE_URL", "http://llama.fixture");
  vi.stubEnv("LLAMA_MODEL_ID", "configured-fixture-model");
  vi.stubEnv("LLAMA_CONTEXT_SIZE", "4096");
  vi.stubEnv("LLAMA_MAX_OUTPUT_TOKENS", "768");
  vi.stubEnv("LOCAL_AI_MAX_CONCURRENCY", "2");
  vi.stubEnv("LOCAL_DOCS_ENABLED", "false");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setMcpServersForTests(null);
});

describe("chat API route", () => {
  it.each(["tổng thống mỹ hiện tại", "Giá vàng hôm nay bao nhiêu?", "Tra cứu thông tin mới nhất về kỳ thi tốt nghiệp"])("automatically checks current facts: %s", async (query) => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/health")) return Response.json({ status: "ok", name: "system-monitor-mcp" });
      expect(String(input)).toBe("http://mcp.fixture/prefix/call");
      expect(JSON.parse(String(init?.body))).toEqual({ name: "search_web", arguments: { query } });
      return Response.json({ schemaVersion: "1", status: "success", data: { results: [] } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const body = await (await chatPost(chatRequest({ messages: [{ role: "user", content: query }], stream: false }))).json();
    expect(body.meta.tool).toMatchObject({ name: "search_web", status: "success" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("asks for a topic instead of sending previous messages or vague lookup requests", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const body = await (await chatPost(chatRequest({ messages: [{ role: "user", content: "tra cứu thông tin mới nhất" }], stream: false }))).json();
    expect(body.meta.decision).toBe("clarify");
    expect(body.choices[0].message.content).toContain("chủ đề nào");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not guess when SearXNG is disabled", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      if (String(input).endsWith("/health")) return Response.json({ status: "ok", name: "system-monitor-mcp" });
      expect(String(input)).toBe("http://mcp.fixture/prefix/call");
      return Response.json({ schemaVersion: "1", status: "error", error: { code: "SEARCH_DISABLED" } }, { status: 503 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const body = await (await chatPost(chatRequest({ messages: [{ role: "user", content: "tổng thống Mỹ đương nhiệm là ai?" }], stream: false }))).json();
    expect(body.choices[0].message.content).toContain("SEARXNG_URL");
    expect(body.meta.tool).toMatchObject({ name: "search_web", status: "error" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["Giá vàng hôm nay bao nhiêu, đừng tra cứu", "Bây giờ là mấy giờ?"])("does not send a web query for %s", async (query) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await chatPost(chatRequest({ messages: [{ role: "user", content: query }], stream: false }));
    expect(response.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the server's MCP connection from a LAN client (trial mode, full access)", async () => {
    vi.stubEnv("LOCAL_AI_LAN_ORIGIN", origin);
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/health")) return Response.json({ status: "ok", name: "system-monitor-mcp" });
      expect(String(input)).toBe("http://mcp.fixture/prefix/call");
      expect(JSON.parse(String(init?.body))).toMatchObject({ name: "search_web" });
      return Response.json({ schemaVersion: "1", status: "success", data: { results: [] } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await chatPost(new Request(`${origin}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", host: "web.fixture", origin },
      body: JSON.stringify({ messages: [{ role: "user", content: "tổng thống Mỹ hiện tại" }], stream: false }),
    }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.meta.tool).toMatchObject({ name: "search_web", status: "success" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("prepares a SAP export for a LAN client", async () => {
    vi.stubEnv("LOCAL_AI_LAN_ORIGIN", origin);
    const response = await chatPost(new Request(`${origin}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", host: "web.fixture", origin },
      body: JSON.stringify({ messages: [{ role: "user", content: "Xuất MB51 kho 1042 từ 01/01/2025 đến 05/01/2025" }], stream: false }),
    }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.meta.decision).toBe("sap-export-prepare");
    expect(body.meta.sapExport.confirmation).toMatch(/^[a-f0-9-]{36}$/);
  });

  it("routes explicit Google searches through MCP only and displays result links", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === "http://mcp.fixture/prefix/health") return Response.json({ status: "ok", name: "system-monitor-mcp" });
      expect(String(input)).toBe("http://mcp.fixture/prefix/call");
      expect(JSON.parse(String(init?.body))).toEqual({ name: "search_web", arguments: { query: "Tết 2027" } });
      return Response.json({ schemaVersion: "1", tool: "search_web", status: "success", data: {
        results: [{ title: "Lịch nghỉ", url: "https://example.org/lich", snippet: "Thông tin" }, { title: "Unsafe", url: "javascript:alert(1)" }],
      } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await chatPost(chatRequest({ messages: [
      { role: "user", content: "Không gửi nội dung cũ" },
      { role: "assistant", content: "Đã hiểu" },
      { role: "user", content: "Tìm trên Google: Tết 2027" },
    ], stream: false }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.meta.tool).toMatchObject({ name: "search_web", status: "success" });
    expect(body.choices[0].message.content).toContain("[Lịch nghỉ](<https://example.org/lich>)");
    expect(body.choices[0].message.content).not.toContain("javascript:");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns mocked local completion and request/context metadata", async () => {
    let submitted: Record<string, unknown> | undefined;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/tokenize")) return Response.json({ tokens: Array.from({ length: 64 }, () => 1) });
      if (url.endsWith("/v1/chat/completions")) {
        submitted = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json({
          id: "fixture-completion",
          object: "chat.completion",
          model: "reported/fixture-model",
          choices: [{ index: 0, message: { role: "assistant", content: "A mocked local answer." }, finish_reason: "stop" }],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await chatPost(chatRequest({
      messages: [{ role: "user", content: "Giải thích API bằng một câu." }],
      stream: false,
      temperature: 0.2,
      top_p: 0.8,
      max_tokens: 300,
    }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.choices[0].message.content).toBe("A mocked local answer.");
    expect(body.model).toBe("reported/fixture-model");
    expect(body.meta).toMatchObject({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      model: "reported/fixture-model",
      promptVersion: "2026-11-17.3",
      contextDropped: 0,
      tokenization: "llama-tokenize",
      inputTokens: 64,
      tokenEstimate: true,
      decision: "answer",
    });
    expect(submitted).toMatchObject({ temperature: 0.2, top_p: 0.8, max_tokens: 300, stream: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("maps an upstream model failure to a safe error response with request id", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => String(input).endsWith("/tokenize")
      ? Response.json({ tokens: [1, 2, 3] })
      : Response.json({ detail: "internal fixture detail" }, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await chatPost(chatRequest({
      messages: [{ role: "user", content: "Giải thích API." }],
      stream: false,
    }));
    const body = await response.json();
    expect(response.status).toBe(502);
    expect(body.error).toEqual({ code: "LLAMA_ERROR", message: "Llama từ chối yêu cầu chat." });
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(JSON.stringify(body)).not.toContain("internal fixture detail");
  });

  it("rejects malformed successful completion JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => String(input).endsWith("/tokenize")
      ? Response.json({ tokens: [1, 2, 3] })
      : Response.json({ choices: [] })));
    const response = await chatPost(chatRequest({
      messages: [{ role: "user", content: "Giải thích API." }],
      stream: false,
    }));
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: { code: "UPSTREAM_INVALID_RESPONSE" } });
  });

  it("propagates a client abort after upstream headers through the response stream", async () => {
    let upstreamSignal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/tokenize")) return Response.json({ tokens: [1, 2, 3] });
      upstreamSignal = init?.signal ?? undefined;
      return new Response(new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
          upstreamSignal?.addEventListener("abort", () => streamController.error(upstreamSignal?.reason), { once: true });
        },
      }));
    }));
    const controller = new AbortController();
    const response = await chatPost(chatRequest({
      messages: [{ role: "user", content: "Giải thích API." }],
      stream: true,
    }, controller.signal));
    expect(response.status).toBe(200);
    expect(upstreamSignal?.aborted).toBe(false);
    controller.abort(new DOMException("Client disconnected", "AbortError"));
    await response.text();
    expect(upstreamSignal?.aborted).toBe(true);
  });
});

describe("MCP servers added by the user", () => {
  const json = (path: string, method: string, body?: Record<string, unknown>) => new Request(`${origin}${path}`, {
    method,
    headers: { "content-type": "application/json", origin },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const monitorHealth = () => Response.json({ status: "ok", name: "system-monitor-mcp" });

  it("links nothing automatically: with no saved server no MCP is contacted", async () => {
    setMcpServersForTests([]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const body = await (await serversGet(json("/api/mcp/servers", "GET"))).json();
    expect(body.servers).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tests an entered address and key without saving, and never echoes the key", async () => {
    setMcpServersForTests([]);
    let authorization: string | null = null;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/health")) return monitorHealth();
      authorization = new Headers(init?.headers).get("Authorization");
      return Response.json({ tools: [{ name: "get_system_stats" }, { name: "kill_process" }] });
    }));
    const response = await serversTest(json("/api/mcp/servers/test", "POST", { name: "Monitor", baseUrl: "http://127.0.0.1:3011/", authMode: "key", apiKey: "entered-key-123" }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: "connected", protocol: "legacy", toolCount: 1, toolNames: ["get_system_stats"] });
    expect(authorization).toBe("Bearer entered-key-123");
    expect(JSON.stringify(body)).not.toContain("entered-key-123");
    expect(listMcpServers()).toHaveLength(0);
  });

  it("rejects invalid addresses before any network call", async () => {
    setMcpServersForTests([]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await serversPost(json("/api/mcp/servers", "POST", { name: "x", baseUrl: "http://evil.example.com", authMode: "key", apiKey: "k" }));
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("INVALID_MCP_URL");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not save a server whose key is rejected", async () => {
    setMcpServersForTests([]);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => String(input).endsWith("/health")
      ? monitorHealth()
      : Response.json({ detail: "unauthorized" }, { status: 401 })));
    const response = await serversPost(json("/api/mcp/servers", "POST", { name: "Monitor", baseUrl: "http://127.0.0.1:3011", authMode: "key", apiKey: "wrong-key" }));
    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe("MCP_AUTH_FAILED");
    expect(listMcpServers()).toHaveLength(0);
  });

  it("saves a server with Instruction and Context, hides the key, and lets it be edited and removed", async () => {
    setMcpServersForTests([]);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => String(input).endsWith("/health")
      ? monitorHealth() : Response.json({ tools: [{ name: "get_system_stats" }] })));
    const created = await serversPost(json("/api/mcp/servers", "POST", {
      name: "Monitor", baseUrl: "http://127.0.0.1:3011", authMode: "key", apiKey: "secret-key-1",
      instruction: "Luon tra loi ngan.", context: "May chu cua phong IT.",
    }));
    const createdBody = await created.json();
    expect(created.status).toBe(201);
    expect(createdBody.server).toMatchObject({ name: "Monitor", hasKey: true, instruction: "Luon tra loi ngan.", context: "May chu cua phong IT.", toolNames: ["get_system_stats"] });
    expect(JSON.stringify(createdBody)).not.toContain("secret-key-1");
    const id = createdBody.server.id as string;

    // Editing text only keeps the saved key and does not touch the network.
    const fetchAfter = vi.fn();
    vi.stubGlobal("fetch", fetchAfter);
    const edited = await serverPut(json(`/api/mcp/servers/${id}`, "PUT", {
      name: "Monitor", baseUrl: "http://127.0.0.1:3011", authMode: "key", instruction: "Moi", context: "",
    }), ctx(id));
    expect(edited.status).toBe(200);
    expect((await edited.json()).server).toMatchObject({ instruction: "Moi", context: "", hasKey: true });
    expect(fetchAfter).not.toHaveBeenCalled();

    expect((await serverDelete(json(`/api/mcp/servers/${id}`, "DELETE"), ctx(id))).status).toBe(200);
    expect(listMcpServers()).toHaveLength(0);
    expect((await serverDelete(json(`/api/mcp/servers/${id}`, "DELETE"), ctx(id))).status).toBe(404);
  });

  it("allows OAuth only for standard /mcp addresses and saves them without contacting the server", async () => {
    setMcpServersForTests([]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const bad = await serversPost(json("/api/mcp/servers", "POST", { name: "M", baseUrl: "http://127.0.0.1:3011", authMode: "oauth" }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("INVALID_MCP_AUTH");
    const ok = await serversPost(json("/api/mcp/servers", "POST", { name: "SAP", baseUrl: "http://127.0.0.1:3020/mcp", authMode: "oauth" }));
    const body = await ok.json();
    expect(ok.status).toBe(201);
    expect(body.server).toMatchObject({ protocol: "streamable", authMode: "oauth", oauth: "needs_login", toolNames: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an OAuth callback with an unknown or expired state", async () => {
    setMcpServersForTests([fixtureServer({ baseUrl: "http://127.0.0.1:3020/mcp", authMode: "oauth", oauth: { pending: { state: "known-state", expiresAt: Date.now() - 1000 } } })]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const query of ["code=abc&state=unknown", "code=abc&state=known-state", "state=known-state"]) {
      const response = await oauthCallback(new Request(`http://127.0.0.1:3003/api/mcp/oauth/callback?${query}`, { headers: { host: "127.0.0.1:3003" } }));
      expect(response.status).toBe(303);
      const location = new URL(response.headers.get("location") ?? "");
      expect(location.pathname).toBe("/mcp");
      expect(location.searchParams.get("oauth")).toBe("error");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("adds the Instruction of enabled servers to the system prompt and the Context as reference", async () => {
    setMcpServersForTests([
      fixtureServer({ baseUrl: "http://127.0.0.1:3011", name: "Monitor", instruction: "HUONG_DAN_MONITOR", context: "NGU_CANH_MONITOR" }),
      fixtureServer({ id: "00000000-0000-4000-8000-000000000002", baseUrl: "http://127.0.0.1:3020/mcp", name: "Tat", enabled: false, instruction: "KHONG_DUOC_THEM" }),
    ]);
    let sent = "";
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/tokenize")) return Response.json({ tokens: [1] });
      sent = String(init?.body);
      return Response.json({ choices: [{ message: { role: "assistant", content: "ok" } }], model: "m" });
    }));
    await chatPost(chatRequest({ messages: [{ role: "user", content: "Hay giai thich ngan gon ve cay" }], stream: false }));
    expect(sent).toContain("HUONG_DAN_MONITOR");
    expect(sent).toContain("NGU_CANH_MONITOR");
    expect(sent).not.toContain("KHONG_DUOC_THEM");
  });

  it("answers machine questions with setup guidance when MCP is not connected", async () => {
    setMcpServersForTests([]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await chatPost(chatRequest({ messages: [{ role: "user", content: "RAM máy tôi bao nhiêu?" }], stream: false }));
    const body = await response.json();
    expect(body.choices[0].message.content).toContain("Kết nối MCP");
    expect(body.meta.tool).toMatchObject({ status: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists no tools and calls nothing while MCP is not configured", async () => {
    setMcpServersForTests([]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const body = await (await mcpGet(new Request(`${origin}/api/mcp`, { headers: { origin } }))).json();
    expect(body).toMatchObject({ status: "not_configured", tools: [], connection: { configured: false } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("MCP and status API routes", () => {
  it("ignores a client-supplied URL and calls only the configured read-only MCP endpoint", async () => {
    let submitted: Record<string, unknown> | undefined;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/health")) return Response.json({ status: "ok", name: "system-monitor-mcp", version: "2.0.0" });
      submitted = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ schemaVersion: "1", tool: "get_system_stats", capturedAt: "2026-11-13T10:00:00Z", data: { memoryBytes: 123 }, status: "success", warnings: [], error: null });
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await mcpPost(mcpRequest({
      name: "get_system_stats",
      arguments: {},
      url: "https://untrusted.invalid/call",
    }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith("http://mcp.fixture/prefix/call", expect.objectContaining({ method: "POST" }));
    expect(submitted).toEqual({ name: "get_system_stats", arguments: {} });
    expect(body).toMatchObject({ schemaVersion: 1, tool: "get_system_stats", status: "success", data: { memoryBytes: 123 }, error: null });
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("returns an HTTP 200 diagnostic when MCP tool inventory is unavailable", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => String(input).endsWith("/health")
      ? Response.json({ status: "ok", name: "system-monitor-mcp" })
      : Response.json({ detail: "private upstream detail" }, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await mcpGet(new Request(`${origin}/api/mcp`, { headers: { origin } }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: "unavailable", code: "MCP_UNAVAILABLE", tools: [] });
    expect(body.message).toMatch(/MCP/i);
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(JSON.stringify(body)).not.toContain("fixture-secret-token");
    expect(JSON.stringify(body)).not.toContain("private upstream detail");
  });

  it("returns clear diagnostics for a wrong MCP service and rejected inventory credentials", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => String(input).endsWith("/health")
      ? Response.json({ status: "ok", name: "llama-server" })
      : Response.json({ detail: "unauthorized" }, { status: 401 })));
    const wrongService = await mcpGet(new Request(`${origin}/api/mcp`, { headers: { origin } }));
    const wrongBody = await wrongService.json();
    expect(wrongService.status).toBe(502);
    expect(wrongBody.error).toMatchObject({ code: "MCP_ENDPOINT_MISMATCH" });
    expect(wrongBody.error.message).toMatch(/system-monitor-mcp/u);

    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => String(input).endsWith("/health")
      ? Response.json({ status: "ok", name: "system-monitor-mcp" })
      : Response.json({ detail: "unauthorized" }, { status: 401 })));
    const unauthorized = await mcpGet(new Request(`${origin}/api/mcp`, { headers: { origin } }));
    const unauthorizedBody = await unauthorized.json();
    expect(unauthorized.status).toBe(502);
    expect(unauthorizedBody.error).toMatchObject({ code: "MCP_AUTH_FAILED" });
    expect(unauthorizedBody.error.message).toMatch(/key/u);
    expect(JSON.stringify(unauthorizedBody)).not.toContain("fixture-secret-token");
  });

  it("preserves snapshot and diagnostic report partial status in the public envelope", async () => {
    const capturedAt = "2026-11-13T10:00:00Z";
    const snapshot = {
      capturedAt,
      sampleIntervalMs: 250,
      cpu: { usagePercent: 12, logicalCpus: 8, physicalCores: null, model: "Fixture CPU" },
      memory: { totalBytes: 1000, usedBytes: 400, freeBytes: 600, usagePercent: 40 },
      disks: [],
      warnings: ["Disk volumes unavailable"],
      status: "partial",
    };
    const report = {
      profile: "local_ai",
      observedAt: capturedAt,
      findings: [{ severity: "warning", title: "llama service is unavailable", observedAt: capturedAt,
        evidence: { service: "llama", status: "unavailable" }, recommendation: "Check the local service process and its configured endpoint.",
        limitations: "An HTTP health check does not diagnose the service internals." }],
      evidence: { services: [{ service: "llama", status: "unavailable" }] },
      warnings: ["One local service is unavailable"],
      status: "partial",
      limitations: ["Findings describe observations, not confirmed root causes.", "Recommendations are informational and are never executed."],
    };
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/health")) return Response.json({ status: "ok", name: "system-monitor-mcp" });
      const requestBody = JSON.parse(String(init?.body)) as { name: string };
      const tool = requestBody.name;
      return Response.json({ schemaVersion: "1", tool, capturedAt, status: "partial",
        data: tool === "get_system_snapshot" ? snapshot : report,
        warnings: tool === "get_system_snapshot" ? snapshot.warnings : report.warnings,
        error: null,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    for (const [tool, data] of [["get_system_snapshot", snapshot], ["run_diagnostic_report", report]] as const) {
      const response = await mcpPost(mcpRequest({ name: tool, arguments: tool === "run_diagnostic_report" ? { profile: "local_ai" } : {} }));
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body).toMatchObject({ schemaVersion: 1, tool, status: "partial", capturedAt, data, error: null });
      expect(body.warnings).toEqual(data.warnings);
      expect(JSON.stringify(body)).not.toContain("fixture-secret-token");
    }
  });

  it("denies unknown or SSRF-shaped dashboard proxy paths without contacting MCP", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const unknown = await dashboardProxyGet(
      new Request(`${origin}/api/mcp/dashboard/api/unknown`, { headers: { origin } }),
      { params: Promise.resolve({ resource: ["api", "unknown"] }) },
    );
    const ssrf = await dashboardProxyGet(
      new Request(`${origin}/api/mcp/dashboard/api/stats?url=https%3A%2F%2Fevil.invalid`, { headers: { origin } }),
      { params: Promise.resolve({ resource: ["api", "stats"] }) },
    );
    expect(unknown.status).toBe(404);
    expect((await unknown.json()).error.code).toBe("NOT_FOUND");
    expect(ssrf.status).toBe(400);
    expect((await ssrf.json()).error.code).toBe("INVALID_ARGUMENT");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("proxies an allowlisted report only to MCP and never returns its auth token", async () => {
    const reportEnvelope = { schemaVersion: "1", tool: "report", status: "success", capturedAt: "2026-11-13T10:00:00Z",
      data: { profile: "local_ai", observedAt: "2026-11-13T10:00:00Z", findings: [], evidence: { services: [] }, warnings: [], status: "success", limitations: [] } };
    let reportAuthorization: string | null = null;
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/health")) return Response.json({ status: "ok", name: "system-monitor-mcp" });
      reportAuthorization = new Headers(init?.headers).get("Authorization");
      return Response.json(reportEnvelope);
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await dashboardProxyGet(
      new Request(`${origin}/api/mcp/dashboard/api/report?profile=local_ai`, { headers: { origin } }),
      { params: Promise.resolve({ resource: ["api", "report"] }) },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(reportEnvelope);
    const reportCall = fetchMock.mock.calls.find(([input]) => String(input).includes("/api/report?"));
    expect(String(reportCall?.[0])).toBe("http://mcp.fixture/prefix/api/report?profile=local_ai");
    expect(reportCall?.[1]).toMatchObject({
      method: "GET",
      redirect: "manual",
    });
    expect(reportAuthorization).toBe("Bearer fixture-secret-token");
    expect(JSON.stringify(reportEnvelope)).not.toContain("fixture-secret-token");
  });

  it("rejects clipboard access without making an upstream call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await mcpPost(mcpRequest({ name: "get_clipboard", arguments: {} }));
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.error.code).toBe("FORBIDDEN");
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports healthy status and the configured local model from mocked endpoints", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => String(input).endsWith("/health")
      ? Response.json({ status: "ok" })
      : Response.json({ data: [{ id: "vendor/fixture.gguf" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await statusGet(new Request(`${origin}/api/status`, { headers: { origin } }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      online: true,
      health: "healthy",
      modelStatus: "loaded",
      model: "fixture.gguf",
      contextTokens: 4096,
      contextSource: "LLAMA_CONTEXT_SIZE",
    });
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports unavailable status when mocked upstream checks fail", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 503 })));
    const response = await statusGet(new Request(`${origin}/api/status`, { headers: { origin } }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ online: false, health: "unavailable", modelStatus: "unknown", model: null });
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("propagates request abort to both status checks and returns request metadata", async () => {
    let started = 0;
    let startAll: (() => void) | undefined;
    const allStarted = new Promise<void>((resolve) => { startAll = resolve; });
    const fetchMock = vi.fn((_input: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      started += 1;
      if (started === 2) startAll?.();
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    const pending = statusGet(new Request(`${origin}/api/status`, { headers: { origin }, signal: controller.signal }));
    await allStarted;
    controller.abort(new DOMException("Client disconnected", "AbortError"));
    const response = await pending;
    const body = await response.json();
    expect(started).toBe(2);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ online: false, health: "unavailable", modelStatus: "unknown" });
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(fetchMock.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
  });
});