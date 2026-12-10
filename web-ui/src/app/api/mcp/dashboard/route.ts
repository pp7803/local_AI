import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { assertSameOrigin } from "@/lib/server/request";

export async function GET(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const params = new URL(request.url).searchParams;
    if ([...params.keys()].some((key) => key !== "asset") || params.get("asset") !== "html") {
      return Response.json({ error: { code: "INVALID_ASSET", message: "Dashboard asset is not available." } }, { status: 400 });
    }
    const workingDirectory = process.cwd();
    const workspaceRoot = path.basename(workingDirectory).toLowerCase() === "web-ui"
      ? path.dirname(workingDirectory)
      : workingDirectory;
    const html = await readFile(path.join(workspaceRoot, "mcp-system-monitor", "dashboard-v2.html"), "utf8");
    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'self'",
        "X-Frame-Options": "SAMEORIGIN",
      },
    });
  } catch {
    return Response.json({ error: { code: "DASHBOARD_UNAVAILABLE", message: "Local dashboard asset is unavailable." } }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
