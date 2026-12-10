import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/lib/server/errors";
import { callReadOnlyTool, listReadOnlyTools, READ_ONLY_TOOL_NAMES, validateToolArguments } from "../src/lib/server/mcp-client";
import { setMcpServersForTests, toPublicMcpServer } from "../src/lib/server/mcp-servers";
import { detectProtocol, normalizeMcpBaseUrl, normalizeMcpKey } from "../src/lib/server/mcp-validation";
import { retrieveDocs } from "../src/lib/server/retrieval/docs";
import { connectMonitor, fixtureServer } from "./mcp-fixture";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setMcpServersForTests(null);
});

describe("read-only MCP client", () => {
  const health = () => Response.json({ status: "ok", name: "system-monitor-mcp", version: "2.0.0" });

  const connect = (baseUrl: string, apiKey: string | null = "fixture-secret-token") => connectMonitor(baseUrl, apiKey);

  it("does not contact any MCP endpoint until the user has added a server", async () => {
    connectMonitor(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(listReadOnlyTools(new AbortController().signal)).rejects.toMatchObject({ code: "MCP_NOT_CONFIGURED", status: 503 });
    await expect(callReadOnlyTool("get_system_stats", {}, new AbortController().signal)).rejects.toMatchObject({ code: "MCP_NOT_CONFIGURED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("omits the Authorization header when the connection has no key", async () => {
    connect("http://mcp.fixture", null);
    const fetchMock = vi.fn(async (input: string | URL | Request) => String(input).endsWith("/health") ? health() : Response.json({ tools: [{ name: "get_system_stats" }] }));
    vi.stubGlobal("fetch", fetchMock);
    await listReadOnlyTools(new AbortController().signal);
    const [, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
  });

  it("publishes only the configured read-only tool allowlist", async () => {
    connect("http://mcp.fixture");
    const fetchMock = vi.fn(async (input: string | URL | Request) => String(input).endsWith("/health") ? health() : Response.json({ tools: [
      { name: "get_system_stats" }, { name: "get_top_processes" }, { name: "check_port_status" },
      { name: "get_network_info" }, { name: "search_files" }, { name: "get_system_snapshot" },
      { name: "get_local_service_health" }, { name: "get_metric_history" }, { name: "run_diagnostic_report" },
      { name: "get_clipboard" }, { name: "kill_process" },
    ] }));
    vi.stubGlobal("fetch", fetchMock);
    const tools = await listReadOnlyTools(new AbortController().signal);
    expect(tools.map((tool) => tool.name)).toEqual([
      "get_system_stats", "get_top_processes", "check_port_status", "get_network_info", "search_files",
      "get_system_snapshot", "get_local_service_health", "get_metric_history", "run_diagnostic_report",
    ]);
    expect(READ_ONLY_TOOL_NAMES).not.toContain("get_clipboard");
    expect(fetchMock).toHaveBeenCalledWith("http://mcp.fixture/health", expect.objectContaining({ method: "GET" }));
    expect(fetchMock).toHaveBeenCalledWith("http://mcp.fixture/tools", expect.objectContaining({
      method: "GET", headers: expect.objectContaining({ Authorization: "Bearer fixture-secret-token" }),
    }));
  });

  it("rejects unknown tools and out-of-range or extra arguments before fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(() => validateToolArguments("kill_process", { pid: 7 })).toThrowError(ApiError);
    expect(() => validateToolArguments("check_port_status", { port: 70000 })).toThrowError(ApiError);
    expect(() => validateToolArguments("search_files", { folder: "C:/", query: "secret" })).toThrowError(ApiError);
    expect(() => validateToolArguments("get_local_service_health", { services: ["mcp", "clipboard"] })).toThrowError(ApiError);
    expect(() => validateToolArguments("get_metric_history", { metric: "cpu.percent", url: "https://bad.invalid" })).toThrowError(ApiError);
    expect(() => validateToolArguments("run_diagnostic_report", { profile: "local_ai", includeProcesses: "yes" })).toThrowError(ApiError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves partial-result status, warnings, and capture time from MCP", async () => {
    connect("http://mcp.fixture/base");
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/health")) return health();
      expect(String(input)).toBe("http://mcp.fixture/base/call");
      expect(init?.method).toBe("POST");
      return Response.json({ schemaVersion: "1", tool: "get_system_stats", capturedAt: "2026-11-13T10:00:00Z", warnings: ["one item skipped"],
        status: "partial",
        data: { count: 2 },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await callReadOnlyTool("get_system_stats", {}, new AbortController().signal);
    expect(result).toMatchObject({
      name: "get_system_stats",
      status: "partial",
      capturedAt: "2026-11-13T10:00:00Z",
      data: { count: 2 },
      warnings: ["one item skipped"],
    });
    const [, init] = fetchMock.mock.calls[1];
    expect(JSON.parse(String(init?.body))).toEqual({ name: "get_system_stats", arguments: {} });
  });

  it("returns explicit tool errors and distinguishes empty results", async () => {
    connect("http://mcp.fixture");
    const fetchMock = vi.fn()
      .mockImplementationOnce(async () => health())
      .mockResolvedValueOnce(Response.json({ schemaVersion: "1", tool: "get_network_info", status: "error", capturedAt: "2026-11-13T10:00:00Z", data: null, error: { code: "PERMISSION_DENIED", message: "denied" } }, { status: 403 }))
      .mockImplementationOnce(async () => health())
      .mockResolvedValueOnce(Response.json({ schemaVersion: "1", status: "success", capturedAt: null, data: null, error: null }));
    vi.stubGlobal("fetch", fetchMock);
    const failed = await callReadOnlyTool("get_network_info", {}, new AbortController().signal);
    const empty = await callReadOnlyTool("get_network_info", {}, new AbortController().signal);
    expect(failed).toMatchObject({ status: "error", capturedAt: "2026-11-13T10:00:00Z", error: { code: "PERMISSION_DENIED", message: "denied" } });
    expect(empty).toMatchObject({ status: "error", capturedAt: null, error: { code: "MCP_EMPTY_RESULT" } });
  });

  it("converts an unavailable MCP HTTP response to a stable API error", async () => {
    connect("http://mcp.fixture");
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => String(input).endsWith("/health")
      ? health()
      : Response.json({ schemaVersion: "1", status: "error", capturedAt: null, data: null, error: { code: "UNAVAILABLE", message: "private upstream detail" } }, { status: 503 })));
    await expect(callReadOnlyTool("get_system_stats", {}, new AbortController().signal))
      .resolves.toMatchObject({ status: "error", error: { code: "UNAVAILABLE" } });
  });

  it("validates user-entered MCP addresses and keys", () => {
    expect(normalizeMcpBaseUrl(" http://127.0.0.1:3011/ ")).toBe("http://127.0.0.1:3011");
    expect(normalizeMcpBaseUrl("http://192.168.1.20:3011")).toBe("http://192.168.1.20:3011");
    expect(normalizeMcpBaseUrl("https://mcp.example.com")).toBe("https://mcp.example.com");
    for (const bad of ["", "ftp://127.0.0.1", "http://user:pass@127.0.0.1:3011", "http://127.0.0.1:3011?x=1", "http://mcp.example.com", "not a url"]) {
      expect(() => normalizeMcpBaseUrl(bad)).toThrowError(ApiError);
    }
    expect(normalizeMcpKey("")).toBeNull();
    expect(normalizeMcpKey("  abc123-token  ")).toBe("abc123-token");
    expect(() => normalizeMcpKey("has space")).toThrowError(ApiError);
    expect(() => normalizeMcpKey("x".repeat(513))).toThrowError(ApiError);
    const view = toPublicMcpServer(fixtureServer({ baseUrl: "http://127.0.0.1:3011", apiKey: "secret", authMode: "key" }));
    expect(view).toMatchObject({ baseUrl: "http://127.0.0.1:3011", hasKey: true, protocol: "legacy", oauth: "not_required" });
    expect(JSON.stringify(view)).not.toContain("secret");
  });

  it("treats an address ending in /mcp as standard MCP and anything else as the system monitor", () => {
    expect(detectProtocol("http://127.0.0.1:3020/mcp")).toBe("streamable");
    expect(detectProtocol("https://sap.example.com/mcp")).toBe("streamable");
    expect(detectProtocol("http://127.0.0.1:3011")).toBe("legacy");
    expect(detectProtocol("http://mcp.fixture/prefix")).toBe("legacy");
  });

  it("rejects a healthy endpoint with the wrong service identity", async () => {
    connect("http://wrong-service.fixture");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "ok", name: "llama-server" })));
    await expect(listReadOnlyTools(new AbortController().signal)).rejects.toMatchObject({ code: "MCP_ENDPOINT_MISMATCH", status: 502 });
  });
});

describe("local document retrieval", () => {
  it("returns citations only from allowlisted files and suppresses credential lines", async () => {
    const previousDirectory = process.cwd();
    const root = await mkdtemp(join(tmpdir(), "local-ai-retrieval-"));
    try {
      await mkdir(join(root, "docs", "nested"), { recursive: true });
      await writeFile(join(root, "README.md"), "# Root\nThe repository guide discusses unrelated setup.");
      await writeFile(join(root, "docs", "guide.md"), [
        "# Retrieval guide",
        "Cobalt compass explains local retrieval boundaries clearly.",
        "LOCAL_API_KEY=fixture-secret-value",
        "The passage ends with a citation boundary.",
      ].join("\n"));
      await writeFile(join(root, "docs", ".hidden.md"), "Sapphire-only hidden material.");
      await writeFile(join(root, "docs", "nested", "nested.md"), "Amethyst-only nested material.");
      await writeFile(join(root, "private.md"), "Onyx-only private material.");
      process.chdir(root);

      const results = await retrieveDocs("cobalt compass retrieval boundaries");
      expect(results.length).toBeGreaterThan(0);
      expect(results[0].path).toBe("docs/guide.md");
      expect(results.every((result) => result.path === "README.md" || /^docs\/[^/]+\.md$/u.test(result.path))).toBe(true);
      expect(results[0].text).toContain("Cobalt compass");
      expect(results[0].text).not.toContain("fixture-secret-value");
      expect(results[0].hash).toMatch(/^[a-f0-9]{64}$/u);
      expect(results[0].startLine).toBeGreaterThan(0);
      expect(results[0].endLine).toBeGreaterThanOrEqual(results[0].startLine);
      expect(results[0].score).toBeGreaterThan(0);
    } finally {
      process.chdir(previousDirectory);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("returns no matches for excluded files, empty queries, and oversized queries", async () => {
    const previousDirectory = process.cwd();
    const root = await mkdtemp(join(tmpdir(), "local-ai-retrieval-empty-"));
    try {
      await mkdir(join(root, "docs", "nested"), { recursive: true });
      await writeFile(join(root, "README.md"), "The guide covers local setup only.");
      await writeFile(join(root, "docs", ".hidden.md"), "Sapphire-only hidden material.");
      await writeFile(join(root, "docs", "nested", "nested.md"), "Amethyst-only nested material.");
      await writeFile(join(root, "private.md"), "Onyx-only private material.");
      process.chdir(root);
      expect(await retrieveDocs("sapphire amethyst onyx")).toEqual([]);
      expect(await retrieveDocs("   ")).toEqual([]);
      expect(await retrieveDocs("x".repeat(4001))).toEqual([]);
    } finally {
      process.chdir(previousDirectory);
      await rm(root, { recursive: true, force: true });
    }
  });
});