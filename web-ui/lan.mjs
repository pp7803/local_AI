import { randomBytes, timingSafeEqual, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { resolve } from "node:path";
import next from "next";

const url = new URL(process.env.TESTAI_LAN_ORIGIN);
const { hostname } = url;
const port = Number(url.port || 443);
const certPath = resolve(`../.local/lan-${hostname}.cer`);
const cert = new X509Certificate(readFileSync(certPath));
if (!cert.checkIP(hostname)) throw new Error("Chung chi khong khop IP LAN.");
const key = `-----BEGIN PRIVATE KEY-----\n${readFileSync(0, "utf8").trim()}\n-----END PRIVATE KEY-----`;

const app = next({ dev: false, hostname, port });
await app.prepare();
const handle = app.getRequestHandler();

// ponytail: One trusted group shares MCP permissions; use per-user auth before splitting access.
const password = randomBytes(15).toString("base64url");
const expected = Buffer.from(`Basic ${Buffer.from(`testai:${password}`).toString("base64")}`);
const server = createServer({ key, cert: cert.toString() }, (req, res) => {
  if (req.headers.host !== url.host) return res.writeHead(403).end();
  const auth = Buffer.from(req.headers.authorization ?? "");
  if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
    return res.writeHead(401, { "WWW-Authenticate": 'Basic realm="TestAI LAN"', "Cache-Control": "no-store" }).end();
  }
  delete req.headers.authorization;
  req.headers["x-forwarded-proto"] = "https";
  req.headers["x-forwarded-host"] = url.host;
  return handle(req, res);
});
server.on("upgrade", (_, socket) => socket.destroy());
server.listen(port, hostname, () => {
  console.log(`TestAI LAN: ${url.origin}`);
  console.log(`Chung chi: ${certPath}\nSHA-256: ${cert.fingerprint256}`);
  console.log(`Tai khoan: testai   Mat khau phien: ${password}`);
  console.log("Chi chia se voi nguoi tin cay. Nhan Ctrl+C de dung.");
});