import "server-only";
import { randomUUID } from "node:crypto";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { ApiError } from "./errors";
import { patchMcpServer, requireMcpServer, type McpOAuthState } from "./mcp-servers";

export const OAUTH_CALLBACK_PATH = "/api/mcp/oauth/callback";
const PENDING_TTL_MS = 10 * 60_000;

/** Callback address for this request. `assertSameOrigin` has already limited the Host to loopback or the LAN origin. */
export function oauthCallbackUrl(request: Request, lanOrigin: string | undefined = process.env.LOCAL_AI_LAN_ORIGIN): string {
  if (lanOrigin) return new URL(OAUTH_CALLBACK_PATH, lanOrigin).toString();
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  return new URL(OAUTH_CALLBACK_PATH, `${url.protocol}//${host}`).toString();
}

function updateOAuth(id: string, change: (state: McpOAuthState) => McpOAuthState): void {
  patchMcpServer(id, (server) => ({ ...server, oauth: change(server.oauth), updatedAt: new Date().toISOString() }));
}

/**
 * OAuth client state for one saved MCP server. Tokens, the dynamically registered client and the PKCE verifier
 * are kept in the server record on this machine. When `interactive` is false (chat, tool calls) a missing or
 * expired login raises `MCP_AUTH_REQUIRED` instead of starting a browser flow.
 */
export class StoredOAuthProvider implements OAuthClientProvider {
  authorizationUrl: URL | null = null;

  constructor(
    private readonly serverId: string,
    private readonly callbackUrl: string,
    private readonly interactive: boolean,
  ) {}

  get redirectUrl(): string {
    return this.callbackUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "TestAI Web UI",
      redirect_uris: [this.callbackUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  private saved(): McpOAuthState {
    return requireMcpServer(this.serverId).oauth;
  }

  /** OAuth `state` parameter (optional member of the SDK interface). */
  state(): string {
    return randomUUID();
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    const saved = this.saved();
    // A client registered for another callback address (for example another LAN IP) cannot be reused.
    return saved.redirectUrl === this.callbackUrl ? saved.clientInformation : undefined;
  }

  saveClientInformation(information: OAuthClientInformationMixed): void {
    updateOAuth(this.serverId, (state) => ({ ...state, clientInformation: information, redirectUrl: this.callbackUrl }));
  }

  tokens(): OAuthTokens | undefined {
    return this.saved().tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    updateOAuth(this.serverId, (state) => ({ ...state, tokens, pending: undefined, codeVerifier: undefined }));
  }

  saveCodeVerifier(codeVerifier: string): void {
    updateOAuth(this.serverId, (state) => ({ ...state, codeVerifier }));
  }

  codeVerifier(): string {
    const verifier = this.saved().codeVerifier;
    if (!verifier) throw new ApiError("Phiên đăng nhập OAuth đã hết hạn. Hãy bấm Đăng nhập lại.", "MCP_AUTH_REQUIRED", 401);
    return verifier;
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    if (!this.interactive) {
      throw new ApiError("MCP cần đăng nhập OAuth lại. Mở trang Kết nối MCP và bấm Đăng nhập.", "MCP_AUTH_REQUIRED", 401);
    }
    const state = authorizationUrl.searchParams.get("state");
    if (!state) throw new ApiError("Máy chủ OAuth không trả tham số state.", "MCP_AUTH_FAILED", 502);
    updateOAuth(this.serverId, (current) => ({ ...current, pending: { state, expiresAt: Date.now() + PENDING_TTL_MS } }));
    this.authorizationUrl = authorizationUrl;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    updateOAuth(this.serverId, (state) => {
      const next = { ...state };
      if (scope === "all" || scope === "client") { delete next.clientInformation; delete next.redirectUrl; }
      if (scope === "all" || scope === "tokens") delete next.tokens;
      if (scope === "all" || scope === "verifier") delete next.codeVerifier;
      if (scope === "all" || scope === "discovery") delete next.discoveryState;
      return next;
    });
  }

  saveDiscoveryState(discovery: NonNullable<McpOAuthState["discoveryState"]>): void {
    updateOAuth(this.serverId, (state) => ({ ...state, discoveryState: discovery }));
  }

  discoveryState(): McpOAuthState["discoveryState"] {
    return this.saved().discoveryState;
  }
}
