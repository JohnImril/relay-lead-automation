import { createServer } from "node:http";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { readFileSync, mkdirSync, existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname, join } from "node:path";
import { spawn } from "node:child_process";
import { createEngine, classifierFromEnv } from "./core.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const equal = (a, b) => {
  const x = Buffer.from(a || "");
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function makeServer(
  engine,
  token,
  { mode = "Demo rules", warning = "" } = {},
) {
  const session = randomBytes(32).toString("hex");
  const csrf = randomBytes(32).toString("hex");
  const assets = new Map([
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
    ["/api.js", ["api.js", "text/javascript; charset=utf-8"]],
    ["/demo-cases.js", ["demo-cases.js", "text/javascript; charset=utf-8"]],
    ["/presentation.js", ["presentation.js", "text/javascript; charset=utf-8"]],
    ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ]);
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const port = req.socket.localPort;
    if (
      ![`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(
        req.headers.host,
      )
    )
      return reply(403, { error: "invalid_host" });
    const origin = `http://${req.headers.host}`;
    if (
      (req.headers.origin && req.headers.origin !== origin) ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return reply(403, { error: "cross_origin_blocked" });
    const cookie = (req.headers.cookie || "")
      .split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("relay_session="))
      ?.slice("relay_session=".length);
    const sessionOK = equal(cookie, session);
    const bearerOK = equal(req.headers.authorization, `Bearer ${token}`);
    try {
      if (req.method === "GET" && assets.has(req.url)) {
        const [file, type] = assets.get(req.url);
        res.writeHead(200, { "Content-Type": type });
        return res.end(readFileSync(join(root, "public", file)));
      }
      if (req.method === "GET" && req.url === "/api/session") {
        res.setHeader(
          "Set-Cookie",
          `relay_session=${session}; HttpOnly; SameSite=Strict; Path=/`,
        );
        return reply(200, { csrf, mode, warning });
      }
      if (req.method === "GET" && req.url === "/api/status")
        return reply(200, engine.snapshot());
      if (req.method === "GET" && req.url === "/api/dashboard") {
        if (!sessionOK) return reply(401, { error: "session_required" });
        return reply(200, { ...engine.snapshot(true), mode, warning });
      }
      if (req.method === "GET" && /^\/api\/leads\/[a-z0-9-]+$/.test(req.url)) {
        if (!sessionOK) return reply(401, { error: "session_required" });
        const detail = engine.detail(req.url.split("/").pop());
        return reply(detail ? 200 : 404, detail || { error: "not_found" });
      }
      if (
        req.method !== "POST" ||
        !["/api/leads", "/api/reset"].includes(req.url)
      )
        return reply(404, { error: "not_found" });
      const browserOK =
        sessionOK &&
        equal(req.headers["x-csrf-token"], csrf) &&
        req.headers.origin === origin;
      if (!(req.url === "/api/leads" && bearerOK) && !browserOK)
        return reply(401, {
          error: "unauthorized",
          message: "Refresh the page to restore your local session.",
        });
      if (req.headers["content-type"]?.split(";")[0] !== "application/json")
        return reply(415, { error: "json_required" });
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) {
          engine.reject("Request exceeds the 8 KiB body limit.");
          return reply(413, { error: "body_too_large" });
        }
        chunks.push(chunk);
      }
      let value;
      try {
        value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        engine.reject();
        return reply(400, { error: "invalid_json" });
      }
      if (req.url === "/api/reset") {
        if (value?.confirm !== "reset-demo-data")
          return reply(400, { error: "reset_confirmation_required" });
        const result = engine.reset();
        return reply(result.status, result);
      }
      const result = engine.submit(value, req.headers["idempotency-key"]);
      return reply(result.status, result);
    } catch {
      if (!res.headersSent)
        reply(500, {
          error: "internal_error",
          message: "Local server error. Check the terminal and retry.",
        });
    }
  });
}

export async function startServer({
  port = Number(process.env.PORT || 3000),
  open = false,
} = {}) {
  mkdirSync(join(root, "data"), { recursive: true });
  const tokenPath = join(root, "data", "webhook-token.txt");
  if (!existsSync(tokenPath))
    writeFileSync(tokenPath, randomBytes(32).toString("hex"), { mode: 0o600 });
  const token =
    process.env.WEBHOOK_TOKEN &&
    !process.env.WEBHOOK_TOKEN.startsWith("replace-") &&
    process.env.WEBHOOK_TOKEN.length >= 24
      ? process.env.WEBHOOK_TOKEN
      : readFileSync(tokenPath, "utf8").trim();
  let classify,
    mode = "Demo rules",
    warning = "";
  try {
    classify = classifierFromEnv();
    if (
      process.env.PUBLIC_DEMO === "false" &&
      process.env.CLASSIFIER === "openai"
    )
      mode = "OpenAI · opt-in";
  } catch {
    classify = classifierFromEnv({});
    warning =
      "OpenAI configuration is incomplete. Demo rules are active; no paid API is called.";
  }
  const engine = createEngine({
    path: join(root, "data", "leads.sqlite"),
    classify,
    retryMs: 3000,
    log: (entry) => console.log(JSON.stringify(entry)),
  });
  const server = makeServer(engine, token, { mode, warning });
  server.requestTimeout = 10000;
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", ok);
  });
  const url = `http://localhost:${server.address().port}`;
  const interval = setInterval(
    () => engine.tick().catch(() => console.error("worker_error")),
    200,
  );
  console.log(
    `\nRelay is ready: ${url}\n${mode} | Mock notifications | Synthetic data only\nUse Run Demo in the browser. Stop with Ctrl+C.\n`,
  );
  if (warning) console.log(warning);
  if (open && process.env.RELAY_NO_OPEN !== "1") {
    const command =
      process.platform === "win32"
        ? "powershell.exe"
        : process.platform === "darwin"
          ? "open"
          : "xdg-open";
    const args =
      process.platform === "win32"
        ? [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `Start-Process '${url}'`,
          ]
        : [url];
    const browser = spawn(command, args, {
      stdio: "ignore",
      windowsHide: true,
    });
    browser.on("error", () => console.log(`Open ${url} in your browser.`));
  }
  return {
    server,
    engine,
    url,
    stop: () => {
      clearInterval(interval);
      server.close();
    },
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  startServer({ open: process.argv.includes("--open") })
    .then((app) => {
      for (const signal of ["SIGINT", "SIGTERM"])
        process.on(signal, () => {
          app.stop();
          setTimeout(() => process.exit(0), 100).unref();
        });
    })
    .catch((error) => {
      console.error(
        error.code === "EADDRINUSE"
          ? "Port is busy. Stop the other server or run: $env:PORT=3001; npm run dev"
          : "Cannot start Relay. Check Node.js 24.14+, the PORT value and write access to data/.",
      );
      process.exit(1);
    });
}
