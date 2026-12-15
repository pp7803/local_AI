import { describe, expect, it, vi } from "vitest";
import { createSseParser } from "../src/lib/chat/sse";
import { ApiError } from "../src/lib/server/errors";
import { assertSameOrigin, readJsonBody, readLimitedText, requestJson } from "../src/lib/server/request";
import { proxyChatStream } from "../src/lib/server/sse";

function errorCode(action: () => unknown, code: string) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code });
    return;
  }
  throw new Error(`Expected ${code}`);
}

describe("request boundaries", () => {
  it("accepts matching same-origin host and origin headers", () => {
    expect(() => assertSameOrigin(new Request("http://localhost:3003/api/chat", {
      headers: { host: "localhost:3003", origin: "http://localhost:3003" },
    }))).not.toThrow();
  });

  it("accepts loopback host aliases when the port and origin match the Host header", () => {
    expect(() => assertSameOrigin(new Request("http://127.0.0.1:3003/api/chat", {
      headers: { host: "localhost:3003", origin: "http://localhost:3003" },
    }))).not.toThrow();
  });

  it("allows only the configured HTTPS LAN origin and keeps OAuth host checks", () => {
    const host = "192.168.1.8:3100";
    const origin = `https://${host}`;
    const request = new Request(`${origin}/api/chat`, { headers: { host, origin } });
    const callback = new Request(`${origin}/api/mcp/oauth/callback`, { headers: { host, "sec-fetch-site": "cross-site" } });
    vi.stubEnv("TESTAI_LAN_ORIGIN", undefined);
    try {
      errorCode(() => assertSameOrigin(request), "INVALID_HOST");
      errorCode(() => assertSameOrigin(callback, { navigation: true }), "INVALID_HOST");
      vi.stubEnv("TESTAI_LAN_ORIGIN", origin);
      expect(() => assertSameOrigin(request)).not.toThrow();
      expect(() => assertSameOrigin(callback, { navigation: true })).not.toThrow();
      errorCode(() => assertSameOrigin(callback), "CROSS_ORIGIN");
      errorCode(() => assertSameOrigin(new Request(origin, { headers: { host, origin: `http://${host}` } })), "CROSS_ORIGIN");
      errorCode(() => assertSameOrigin(new Request(origin, { headers: { host: "localhost:3100" } }), { navigation: true }), "INVALID_HOST");
      errorCode(() => assertSameOrigin(new Request(`http://${host}`, { headers: { host } })), "INVALID_HOST");
      errorCode(() => assertSameOrigin(new Request("https://192.168.1.9:3100", { headers: { host: "192.168.1.9:3100" } })), "INVALID_HOST");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    ["foreign origin", { origin: "https://attacker.test" }, "CROSS_ORIGIN"],
    ["opaque origin", { origin: "null" }, "CROSS_ORIGIN"],
    ["cross-site fetch", { "sec-fetch-site": "cross-site" }, "CROSS_ORIGIN"],
    ["mismatched origin", { host: "localhost:3003", origin: "http://127.0.0.1:3003" }, "CROSS_ORIGIN"],
    ["mismatched port", { host: "127.0.0.1:3004", origin: "http://127.0.0.1:3004" }, "INVALID_HOST"],
    ["external host", { host: "attacker.test", origin: "http://attacker.test" }, "INVALID_HOST"],
  ])("rejects %s", (_label, headers, code) => {
    errorCode(() => assertSameOrigin(new Request("http://localhost:3003/api/chat", { headers })), code as string);
  });

  it("parses JSON and rejects media-type or declared-size violations", async () => {
    const body = await readJsonBody(new Request("http://local.test/api", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ ok: true }),
    }));
    expect(body).toEqual({ ok: true });
    await expect(readJsonBody(new Request("http://local.test/api", { method: "POST", body: "{}" })))
      .rejects.toMatchObject({ code: "UNSUPPORTED_MEDIA_TYPE", status: 415 });
    await expect(readJsonBody(new Request("http://local.test/api", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "70000" },
      body: "{}",
    }))).rejects.toMatchObject({ code: "BODY_TOO_LARGE", status: 413 });
  });

  it("rejects malformed JSON and oversized upstream text", async () => {
    await expect(readJsonBody(new Request("http://local.test/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{broken",
    }))).rejects.toMatchObject({ code: "INVALID_JSON", status: 400 });
    await expect(readLimitedText(new Response("four bytes"), 3)).rejects.toMatchObject({ code: "UPSTREAM_TOO_LARGE", status: 502 });
  });

  it("forces manual redirects and rejects upstream redirects", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://elsewhere.test" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestJson("http://local.test/data", { method: "GET" }, new AbortController().signal, 1000))
      .rejects.toMatchObject({ code: "UPSTREAM_REDIRECT", status: 502 });
    expect(fetchMock).toHaveBeenCalledWith("http://local.test/data", expect.objectContaining({ redirect: "manual", cache: "no-store" }));
  });
});

describe("client SSE parser", () => {
  it("buffers split CRLF frames and emits metadata, delta, usage, finish, and DONE", () => {
    const parser = createSseParser();
    expect(parser.push("event: meta\r\ndata: {\"meta\":{\"requestId\":\"r1\"}}\r\n\r")).toEqual([
      { type: "meta", meta: { requestId: "r1" } },
    ]);
    expect(parser.push("\ndata: {\"choices\":[{\"delta\":{\"content\":\"xin\"},\"finish_reason\":null}],\"usage\":{\"total_tokens\":4}}\n\n"))
      .toEqual([
        { type: "usage", usage: { total_tokens: 4, completion_tokens: undefined, prompt_tokens: undefined } },
        { type: "delta", content: "xin" },
      ]);
    expect(parser.push("data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n"))
      .toEqual([{ type: "finish", reason: "stop" }]);
    expect(parser.push("data: [DONE]\n\n")).toEqual([{ type: "done" }]);
  });

  it("parses final unterminated frames, errors, and ignores malformed data", () => {
    const parser = createSseParser();
    expect(parser.push("event: error\ndata: {\"error\":{\"code\":\"UPSTREAM_ERROR\",\"message\":\"failed\"}}"))
      .toEqual([]);
    expect(parser.finish()).toEqual([{ type: "error", error: { code: "UPSTREAM_ERROR", message: "failed" } }]);
    expect(parser.push("data: not-json\n\n")).toEqual([]);
  });

  it("does not synthesize usage when a completion omits usage data", () => {
    const parser = createSseParser();
    expect(parser.push("data: {\"choices\":[{\"delta\":{\"content\":\"answer\"}}]}\n\n"))
      .toEqual([{ type: "delta", content: "answer" }]);
  });
});

describe("server SSE proxy", () => {
  const meta = { requestId: "request-1", contextDropped: 0, tokenEstimate: true };

  it("preserves UTF-8 when a multibyte character crosses upstream chunks and forwards DONE", async () => {
    const input = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Đặng"}}]}\n\ndata: [DONE]\n\n');
    const split = input.findIndex((byte, index) => byte === 0xc4 && input[index + 1] === 0x90) + 1;
    const upstream = new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(input.slice(0, split));
        controller.enqueue(input.slice(split));
        controller.close();
      },
    }));
    const dispose = vi.fn();
    const release = vi.fn();
    const response = proxyChatStream(upstream, meta, "request-1", "fixture-model", { signal: new AbortController().signal, dispose }, release);
    const text = await response.text();
    expect(text).toContain("Đặng");
    expect(text).toContain("data: [DONE]");
    expect(text).toContain('"requestId":"request-1"');
    expect(dispose).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

  it("translates upstream error frames and adds a terminal DONE frame", async () => {
    const response = proxyChatStream(new Response("event: error\ndata: {\"message\":\"upstream failure\"}\n\n"), meta, "request-1", "model", {
      signal: new AbortController().signal,
      dispose: vi.fn(),
    }, vi.fn());
    const text = await response.text();
    expect(text).toContain('"code":"UPSTREAM_ERROR"');
    expect(text).toContain('"requestId":"request-1"');
    expect(text).toContain("data: [DONE]");
  });

  it("reports an incomplete upstream stream when DONE is missing", async () => {
    const response = proxyChatStream(new Response("data: {\"choices\":[]}\n\n"), meta, "request-1", "model", {
      signal: new AbortController().signal,
      dispose: vi.fn(),
    }, vi.fn());
    const text = await response.text();
    expect(text).toContain('"code":"UPSTREAM_INCOMPLETE"');
    expect(text).toContain("data: [DONE]");
  });
});