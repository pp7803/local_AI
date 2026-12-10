import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as statusGet } from "../src/app/api/status/route";
import { POST as chatPost } from "../src/app/api/chat/route";
import { GET as providersGet, POST as providersPost } from "../src/app/api/providers/route";
import { POST as providersTest } from "../src/app/api/providers/test/route";
import { DELETE as providerDelete, PUT as providerPut } from "../src/app/api/providers/[id]/route";
import { setMcpServersForTests } from "../src/lib/server/mcp-servers";
import { listProviders, resolveModel, setProvidersForTests } from "../src/lib/server/model-store";
import { apiBaseUrl, hasModel, normalizeEndpoint, normalizeModelList, parseModelIds } from "../src/lib/server/model-validation";

const origin = "http://web.fixture";

const json = (path: string, method: string, body?: Record<string, unknown>) => new Request(`${origin}${path}`, {
  method,
  headers: { "content-type": "application/json", origin },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const modelsBody = { data: [{ id: "qwen2.5:0.5b" }, { id: "llama3.2:latest" }] };
const longQuestion = "Hãy giải thích cây xanh quang hợp";

beforeEach(() => {
  setMcpServersForTests([]);
  setProvidersForTests([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setMcpServersForTests(null);
  setProvidersForTests(null);
});

async function addProvider(body: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(modelsBody)));
  const response = await providersPost(json("/api/providers", "POST", body));
  return (await response.json()).provider as { id: string; models: string[] };
}

describe("endpoint validation", () => {
  it("accepts a pasted chat-completions URL and keeps the base", () => {
    expect(normalizeEndpoint("https://api.openai.com/v1/chat/completions")).toBe("https://api.openai.com/v1");
    expect(normalizeEndpoint("http://127.0.0.1:11434/v1/")).toBe("http://127.0.0.1:11434/v1");
    expect(normalizeEndpoint("http://localhost:20128/v1")).toBe("http://localhost:20128/v1");
  });

  it.each(["", "ftp://x.test", "http://user:pw@127.0.0.1:11434", "http://127.0.0.1:11434?x=1", "http://api.example.com/v1"])("rejects %s", (value) => {
    expect(() => normalizeEndpoint(value)).toThrow();
  });

  it("uses the path as typed and adds /v1 only to a bare address", () => {
    expect(apiBaseUrl("http://127.0.0.1:11434")).toBe("http://127.0.0.1:11434/v1");
    expect(apiBaseUrl("https://api.openai.com/v1")).toBe("https://api.openai.com/v1");
    expect(apiBaseUrl("https://generativelanguage.googleapis.com/v1beta/openai")).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
  });

  it("de-duplicates models and requires at least one", () => {
    expect(normalizeModelList(["a", "b", "a"])).toEqual(["a", "b"]);
    expect(() => normalizeModelList([])).toThrow();
    expect(() => normalizeModelList(["bad model name"])).toThrow();
    expect(normalizeModelList(["cx/gpt-6.2-sol"])).toEqual(["cx/gpt-6.2-sol"]);
  });

  it("reads OpenAI-style and native model lists and matches :latest tags", () => {
    expect(parseModelIds({ data: [{ id: "a" }, { id: "b" }] })).toEqual(["a", "b"]);
    expect(parseModelIds({ models: [{ name: "qwen2.5:0.5b" }] })).toEqual(["qwen2.5:0.5b"]);
    expect(hasModel(["llama3.2:latest"], "llama3.2")).toBe(true);
    expect(hasModel(["qwen2.5:0.5b"], "qwen2.5:1.5b")).toBe(false);
  });
});

describe("providers API", () => {
  it("is empty by default and contacts nothing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await (await providersGet(json("/api/providers", "GET"))).json()).providers).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("saves several providers, each with several models, and never echoes a key", async () => {
    const fetchMock = vi.fn(async () => Response.json(modelsBody));
    vi.stubGlobal("fetch", fetchMock);
    const first = await providersPost(json("/api/providers", "POST", { name: "OpenAI", endpoint: "https://api.openai.com/v1", apiKey: "secret-key-1", models: ["gpt-4o-mini", "gpt-4o"] }));
    const second = await providersPost(json("/api/providers", "POST", { name: "Ollama", endpoint: "http://127.0.0.1:11434/v1", models: ["qwen2.5:0.5b"] }));
    const firstBody = await first.json();
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(fetchMock).toHaveBeenCalledWith("https://api.openai.com/v1/models", expect.objectContaining({ redirect: "manual" }));
    expect(firstBody.provider).toMatchObject({ name: "OpenAI", hasKey: true, local: false, models: ["gpt-4o-mini", "gpt-4o"] });
    expect(JSON.stringify(firstBody)).not.toContain("secret-key-1");
    const list = (await (await providersGet(json("/api/providers", "GET"))).json()).providers;
    expect(list.map((provider: { name: string }) => provider.name)).toEqual(["OpenAI", "Ollama"]);
    expect(JSON.stringify(list)).not.toContain("secret-key-1");
  });

  it("does not save an unreachable endpoint or a rejected key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    const down = await providersPost(json("/api/providers", "POST", { name: "O", endpoint: "http://127.0.0.1:11434/v1", models: ["m"] }));
    expect(down.status).toBe(502);
    expect((await down.json()).error.code).toBe("PROVIDER_UNREACHABLE");

    vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 401 })));
    const denied = await providersPost(json("/api/providers", "POST", { name: "Cloud", endpoint: "https://api.example.com/v1", apiKey: "bad", models: ["m"] }));
    expect(denied.status).toBe(502);
    expect((await denied.json()).error.code).toBe("PROVIDER_AUTH_FAILED");
    expect(listProviders()).toHaveLength(0);
  });

  it("saves an endpoint that has no /models route (it can still chat)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    const response = await providersPost(json("/api/providers", "POST", { name: "Custom", endpoint: "http://127.0.0.1:1234/v1", models: ["my-model"] }));
    expect(response.status).toBe(201);
  });

  it("lists the models an endpoint offers without saving", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(modelsBody)));
    const body = await (await providersTest(json("/api/providers/test", "POST", { endpoint: "http://127.0.0.1:11434/v1" }))).json();
    expect(body).toMatchObject({ reachable: true, authFailed: false, available: ["qwen2.5:0.5b", "llama3.2:latest"] });
    expect(listProviders()).toHaveLength(0);
  });

  it("reuses the saved key for a test while editing, and keeps it on edit", async () => {
    const provider = await addProvider({ name: "A", endpoint: "https://api.example.com/v1", apiKey: "key-a", models: ["m1"] });
    let authorization: string | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      authorization = new Headers(init?.headers).get("Authorization");
      return Response.json(modelsBody);
    }));
    await providersTest(json("/api/providers/test", "POST", { id: provider.id, endpoint: "https://api.example.com/v1" }));
    expect(authorization).toBe("Bearer key-a");

    const fetchAfter = vi.fn();
    vi.stubGlobal("fetch", fetchAfter);
    const edited = await providerPut(json(`/api/providers/${provider.id}`, "PUT", { name: "A2", endpoint: "https://api.example.com/v1", models: ["m1", "m2"] }), ctx(provider.id));
    expect(edited.status).toBe(200);
    expect(fetchAfter).not.toHaveBeenCalled();
    expect(resolveModel(provider.id, "m2")).toMatchObject({ providerName: "A2", model: "m2", apiKey: "key-a" });

    expect((await providerDelete(json(`/api/providers/${provider.id}`, "DELETE"), ctx(provider.id))).status).toBe(200);
    expect((await providerDelete(json(`/api/providers/${provider.id}`, "DELETE"), ctx(provider.id))).status).toBe(404);
  });

  it("picks the requested provider and model and falls back to the first for stale choices", async () => {
    const first = await addProvider({ name: "A", endpoint: "https://a.example.com/v1", models: ["a1", "a2"] });
    const second = await addProvider({ name: "B", endpoint: "http://127.0.0.1:11434/v1", models: ["b1"] });
    expect(resolveModel(second.id, "b1")).toMatchObject({ providerName: "B", model: "b1", apiBase: "http://127.0.0.1:11434/v1" });
    expect(resolveModel(first.id, "a2")?.model).toBe("a2");
    expect(resolveModel(first.id, "missing")?.model).toBe("a1");
    expect(resolveModel("00000000-0000-4000-8000-000000000000", "b1")).toMatchObject({ providerName: "A", model: "a1" });
    expect(resolveModel(null, null)?.providerName).toBe("A");
    setProvidersForTests([]);
    expect(resolveModel(first.id, "a1")).toBeNull();
  });
});

describe("chat and status with the chosen model", () => {
  const chat = (body: Record<string, unknown>) => chatPost(new Request(`${origin}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ messages: [{ role: "user", content: longQuestion }], stream: false, ...body }),
  }));

  it("calls the chosen provider with its key and model, sends no token cap, and sends the whole conversation", async () => {
    const provider = await addProvider({ name: "A", endpoint: "https://api.example.com/v1", apiKey: "chat-key-1", models: ["m1", "m2"] });
    let url = "";
    let headers = new Headers();
    let sent: Record<string, unknown> = {};
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      url = String(input);
      headers = new Headers(init?.headers);
      sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ choices: [{ message: { role: "assistant", content: "Xin chào" } }], model: "m2" });
    }));
    const history = Array.from({ length: 60 }, (_, index) => ({ role: index % 2 === 0 ? "user" : "assistant", content: `lượt ${index} ${"z".repeat(6000)}` }));
    const response = await chat({ providerId: provider.id, model: "m2", messages: [...history, { role: "user", content: longQuestion }] });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    expect(headers.get("authorization")).toBe("Bearer chat-key-1");
    expect(sent).toMatchObject({ model: "m2", stream: false });
    expect(sent).not.toHaveProperty("max_tokens");
    expect((sent.messages as unknown[]).length).toBe(history.length + 2);
    expect(body.meta).toMatchObject({ decision: "answer", model: "m2" });
    expect(JSON.stringify(body)).not.toContain("chat-key-1");
  });

  it("passes max_tokens only when the caller asks for it", async () => {
    const provider = await addProvider({ name: "A", endpoint: "https://api.example.com/v1", models: ["m1"] });
    let sent: Record<string, unknown> = {};
    vi.stubGlobal("fetch", vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ choices: [{ message: { role: "assistant", content: "ok" } }] });
    }));
    await chat({ providerId: provider.id, model: "m1", max_tokens: 200 });
    expect(sent.max_tokens).toBe(200);
  });

  it("explains a missing model without exposing the upstream body", async () => {
    const provider = await addProvider({ name: "A", endpoint: "https://api.example.com/v1", models: ["m1"] });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "secret detail" }, { status: 404 })));
    const response = await chat({ providerId: provider.id, model: "m1" });
    const body = await response.json();
    expect(response.status).toBe(502);
    expect(body.error.message).toContain("m1");
    expect(JSON.stringify(body)).not.toContain("secret detail");
  });

  it("asks for a provider when none is configured, without calling any API", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await chat({});
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("MODEL_NOT_CONFIGURED");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("treats a stream that ends right after finish_reason, with no [DONE], as a complete answer", async () => {
    const provider = await addProvider({ name: "A", endpoint: "https://api.example.com/v1", models: ["m1"] });
    const encoder = new TextEncoder();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"index":0,"delta":{"content":"Chào"},"finish_reason":null}]}\n\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"completion_tokens":2}}\n\n'));
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } })));
    const response = await chat({ providerId: provider.id, model: "m1", stream: true });
    const text = await response.text();
    expect(text).toContain("Chào");
    expect(text).toContain("data: [DONE]");
    expect(text).not.toContain("UPSTREAM_INCOMPLETE");
  });

  it("still reports a stream that stops before any finish_reason", async () => {
    const provider = await addProvider({ name: "A", endpoint: "https://api.example.com/v1", models: ["m1"] });
    const encoder = new TextEncoder();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"index":0,"delta":{"content":"Chà"},"finish_reason":null}]}\n\n'));
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } })));
    const text = await (await chat({ providerId: provider.id, model: "m1", stream: true })).text();
    expect(text).toContain("UPSTREAM_INCOMPLETE");
  });

  it("reports status for the chosen model, a model the endpoint does not list, and no provider at all", async () => {
    const provider = await addProvider({ name: "A", endpoint: "https://api.example.com/v1", models: ["qwen2.5:0.5b", "nope"] });
    const status = (model: string) => statusGet(json(`/api/status?provider=${provider.id}&model=${encodeURIComponent(model)}`, "GET"));

    vi.stubGlobal("fetch", vi.fn(async () => Response.json(modelsBody)));
    expect(await (await status("qwen2.5:0.5b")).json()).toMatchObject({ online: true, configured: true, model: "qwen2.5:0.5b", provider: { name: "A" } });

    const missing = await (await status("nope")).json();
    expect(missing).toMatchObject({ online: false, model: "nope" });
    expect(missing.message).toContain("nope");

    setProvidersForTests([]);
    expect(await (await statusGet(json("/api/status", "GET"))).json()).toMatchObject({ online: false, configured: false, model: null });
  });
});
