/**
 * Local static + /api server. No Vercel login required.
 * Usage: npm run dev
 */
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
require("../api/_lib/load-env.js").loadProjectEnv(root);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json"
};

function contentType(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function safeJoin(base, urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
  const cleaned = path.normalize(decoded).replace(/^([/\\])+/, "");
  const full = path.join(base, cleaned);
  if (!full.startsWith(base)) return null;
  return full;
}

/**
 * Mirror vercel.json rewrites that matter for local `npm run dev`.
 * Browser URL stays the pretty path (so client JS can read :id from pathname).
 */
export function applyLocalRewrites(urlPath) {
  // /app/assessment/result/<uuid> → /app/assessment/result/
  const resultMatch = urlPath.match(
    /^\/app\/assessment\/result\/[0-9a-fA-F-]{36}\/?$/
  );
  if (resultMatch) {
    return "/app/assessment/result/";
  }
  return urlPath;
}

function resolveStatic(urlPath) {
  let pathname = applyLocalRewrites(urlPath);
  if (pathname.endsWith("/")) pathname += "index.html";
  let filePath = safeJoin(root, pathname);
  if (!filePath) return null;
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) return filePath;
  if (!path.extname(pathname)) {
    const withIndex = safeJoin(root, pathname.replace(/\/?$/, "/") + "index.html");
    if (withIndex && fs.existsSync(withIndex) && fs.statSync(withIndex).isFile()) {
      return withIndex;
    }
    const withHtml = safeJoin(root, pathname + ".html");
    if (withHtml && fs.existsSync(withHtml) && fs.statSync(withHtml).isFile()) {
      return withHtml;
    }
  }
  return null;
}

function resolveApiModule(urlPath) {
  let pathname = urlPath.replace(/^\/api\/?/, "").replace(/\/+$/, "");
  if (!pathname) return null;
  const candidates = [
    path.join(root, "api", pathname + ".js"),
    path.join(root, "api", pathname, "index.js")
  ];
  for (const candidate of candidates) {
    if (candidate.startsWith(path.join(root, "api")) && fs.existsSync(candidate)) {
      return { modulePath: candidate, catchAllSegments: null };
    }
  }

  // Vercel-style catch-all: /api/auth/sign-in → api/auth/[...path].js
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length >= 2) {
    const group = parts[0];
    const catchAll = path.join(root, "api", group, "[...path].js");
    if (catchAll.startsWith(path.join(root, "api")) && fs.existsSync(catchAll)) {
      return { modulePath: catchAll, catchAllSegments: parts.slice(1) };
    }
  }
  return null;
}

function readRequestBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("body_too_large"), { code: "body_too_large" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function handleApi(req, res, urlPath) {
  const resolved = resolveApiModule(urlPath);
  if (!resolved || !resolved.modulePath) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: false, error: "not_found" }));
    return;
  }
  const modulePath = resolved.modulePath;

  // Razorpay webhooks need a larger raw body; HMAC uses the exact utf8 string.
  const isCheckoutWebhook = /^\/api\/checkout\/webhook\/?$/.test(urlPath);
  const bodyLimit = isCheckoutWebhook ? 256000 : 16000;
  const raw = await readRequestBody(req, bodyLimit);
  const text = raw.length ? raw.toString("utf8") : "";
  // Always keep rawBody for signature verification (checkout webhook).
  req.rawBody = text;
  let body = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch (_err) {
      body = {};
    }
  }
  req.body = body;
  if (resolved.catchAllSegments) {
    req.query = Object.assign({}, req.query || {}, {
      path: resolved.catchAllSegments
    });
  }

  delete require.cache[require.resolve(modulePath)];
  const handler = require(modulePath);
  if (typeof handler !== "function") {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: false, error: "invalid_handler" }));
    return;
  }
  await handler(req, res);
}

function handleStatic(req, res, urlPath) {
  const filePath = resolveStatic(urlPath);
  if (!filePath) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Not found");
    return;
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", contentType(filePath));
  res.setHeader("Cache-Control", "no-store");
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    const urlPath = url.pathname;
    if (urlPath === "/api" || urlPath.startsWith("/api/")) {
      await handleApi(req, res, urlPath);
      return;
    }
    handleStatic(req, res, urlPath);
  } catch (err) {
    if (err && err.code === "body_too_large") {
      res.statusCode = 413;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, error: "body_too_large" }));
      return;
    }
    console.error("[dev-server]", err && err.stack ? err.stack : err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: false, error: "server_error" }));
    }
  }
});

const isMain =
  process.argv[1] &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isMain) {
  server.listen(PORT, HOST, () => {
    console.log(`CureSoulLife local server: http://${HOST}:${PORT}/`);
    console.log(`Login: http://${HOST}:${PORT}/login/`);
    console.log("No Vercel login required. Ctrl+C to stop.");
  });
}
