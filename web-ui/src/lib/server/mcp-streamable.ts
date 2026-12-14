import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ApiError } from "./errors";
import { StoredOAuthProvider, OAUTH_CALLBACK_PATH } from "./mcp-oauth";
import { SERVER_INSTRUCTIONS_CAP, type McpServer } from "./mcp-servers";

/** Standard MCP (Streamable HTTP) client used for servers whose address ends in /mcp. */

const CONNECT_TIMEOUT_MS = 8000;
const LIST_TIMEOUT_MS = 8000;
const MAX_TOOLS = 100;
const MAX_RESULT_CHARS = 64 * 1024;

export interface StreamableTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  idempotentRead?: boolean;
}

export interface StreamableInfo {
  tools: StreamableTool[];
  instructions: string | null;
  serverName: string | null;
}

export interface SessionOptions {
  signal: AbortSignal;
  /** Redirect address for OAuth. Defaults to the one the client was registered with. */
  callbackUrl?: string;
  /** True only while the user is signing in from the Web UI; otherwise a missing login is an error. */
  interactive?: boolean;
}

function defaultCallback(server: McpServer): string {
  return server.oauth.redirectUrl ?? new URL(OAUTH_CALLBACK_PATH, `http://127.0.0.1:${process.env.UI_PORT || "3100"}`).toString();
}

function createProvider(server: McpServer, options: SessionOptions): StoredOAuthProvider | null {
  if (server.authMode !== "oauth") return null;
  return new StoredOAuthProvider(server.id, options.callbackUrl ?? defaultCallback(server), options.interactive === true);
}

function createTransport(server: McpServer, provider: StoredOAuthProvider | null): StreamableHTTPClientTransport {
  const headers: Record<string, string> = {};
  if (server.authMode === "key" && server.apiKey) headers.Authorization = `Bearer ${server.apiKey}`;
  return new StreamableHTTPClientTransport(new URL(server.baseUrl), {
    requestInit: { headers },
    ...(provider ? { authProvider: provider } : {}),
  });
}

function mapError(error: unknown, server: McpServer, signal: AbortSignal): never {
  if (error instanceof ApiError) throw error;
  if (signal.aborted) throw new ApiError("Máy chủ MCP quá thời hạn phản hồi.", "TIMEOUT", 504);
  if (error instanceof UnauthorizedError || (error instanceof Error && /\b401\b|unauthori[sz]ed/i.test(error.message))) {
    if (server.authMode === "oauth") {
      throw new ApiError("MCP cần đăng nhập OAuth. Mở trang Kết nối MCP và bấm Đăng nhập.", "MCP_AUTH_REQUIRED", 401);
    }
    if (server.authMode === "key") {
      throw new ApiError("MCP từ chối key. Kiểm tra lại key của máy chủ này.", "MCP_AUTH_FAILED", 502);
    }
    throw new ApiError("MCP yêu cầu xác thực. Sửa máy chủ và chọn Key hoặc OAuth.", "MCP_AUTH_FAILED", 502);
  }
  if (error instanceof Error && /\b404\b|not found/i.test(error.message)) {
    throw new ApiError("Địa chỉ này không phải điểm MCP chuẩn. Kiểm tra lại đường dẫn /mcp.", "MCP_ENDPOINT_MISMATCH", 502);
  }
  throw new ApiError("Không kết nối được tới máy chủ MCP. Kiểm tra máy chủ đã chạy và địa chỉ đúng.", "MCP_UNAVAILABLE", 503);
}

async function withClient<T>(
  server: McpServer,
  options: SessionOptions,
  provider: StoredOAuthProvider | null,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const transport = createTransport(server, provider);
  const client = new Client({ name: "testai-web-ui", version: "1.0.0" }, { capabilities: {} });
  try {
    await client.connect(transport, { signal: options.signal, timeout: CONNECT_TIMEOUT_MS });
    return await run(client);
  } catch (error) {
    return mapError(error, server, options.signal);
  } finally {
    await client.close().catch(() => undefined);
  }
}

export async function inspectStreamable(server: McpServer, options: SessionOptions): Promise<StreamableInfo> {
  return withClient(server, options, createProvider(server, options), async (client) => {
    const tools: StreamableTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 3 && tools.length < MAX_TOOLS; page += 1) {
      const result = await client.listTools(cursor ? { cursor } : undefined, { signal: options.signal, timeout: LIST_TIMEOUT_MS });
      for (const tool of result.tools) {
        if (tools.length >= MAX_TOOLS) break;
        tools.push({
          name: tool.name.slice(0, 80),
          description: (tool.description ?? "").slice(0, 400),
          inputSchema: tool.inputSchema as Record<string, unknown>,
          idempotentRead: tool.annotations?.readOnlyHint === true && tool.annotations?.idempotentHint === true,
        });
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    const instructions = client.getInstructions()?.trim();
    return {
      tools,
      instructions: instructions ? instructions.slice(0, SERVER_INSTRUCTIONS_CAP) : null,
      serverName: client.getServerVersion()?.name?.slice(0, 80) ?? null,
    };
  });
}

export type OAuthBegin = { authorized: true; info: StreamableInfo } | { authorized: false; authorizationUrl: string };

/** Starts the OAuth sign-in. Returns the address to open in the browser, or `authorized` if stored tokens still work. */
export async function beginStreamableOAuth(server: McpServer, options: SessionOptions): Promise<OAuthBegin> {
  const provider = createProvider(server, { ...options, interactive: true });
  if (!provider) throw new ApiError("Máy chủ này không dùng OAuth.", "INVALID_MCP_AUTH", 400);
  try {
    const info = await withClient(server, options, provider, async (client) => {
      const listed = await client.listTools(undefined, { signal: options.signal, timeout: LIST_TIMEOUT_MS });
      return {
        tools: listed.tools.slice(0, MAX_TOOLS).map((tool) => ({ name: tool.name.slice(0, 80), description: (tool.description ?? "").slice(0, 400), inputSchema: tool.inputSchema as Record<string, unknown> })),
        instructions: client.getInstructions()?.trim().slice(0, SERVER_INSTRUCTIONS_CAP) || null,
        serverName: client.getServerVersion()?.name?.slice(0, 80) ?? null,
      } satisfies StreamableInfo;
    });
    return { authorized: true, info };
  } catch (error) {
    if (provider.authorizationUrl) return { authorized: false, authorizationUrl: provider.authorizationUrl.toString() };
    throw error;
  }
}

/** Exchanges the authorization code from the callback for tokens and stores them. */
export async function finishStreamableOAuth(server: McpServer, code: string, callbackUrl: string): Promise<void> {
  const provider = new StoredOAuthProvider(server.id, callbackUrl, true);
  const transport = createTransport(server, provider);
  try {
    await transport.finishAuth(code);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError("Máy chủ OAuth từ chối mã đăng nhập. Hãy thử đăng nhập lại.", "MCP_AUTH_FAILED", 502);
  } finally {
    await transport.close().catch(() => undefined);
  }
}

export interface StreamableCallResult {
  text: string;
  isError: boolean;
}

export async function callStreamableTool(
  server: McpServer,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<StreamableCallResult> {
  const options: SessionOptions = { signal };
  return withClient(server, options, createProvider(server, options), async (client) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { signal, timeout: timeoutMs, resetTimeoutOnProgress: true });
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content
      .map((part) => part && typeof part === "object" && (part as { type?: unknown }).type === "text" ? String((part as { text?: unknown }).text ?? "") : "")
      .filter(Boolean)
      .join("\n")
      .slice(0, MAX_RESULT_CHARS);
    return { text, isError: result.isError === true };
  });
}
