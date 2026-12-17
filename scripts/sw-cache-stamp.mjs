/**
 * Stamp app/sw.js CACHE_VERSION from a hash of the precache list.
 * The service worker file itself is included with the version line blanked,
 * so a strategy change also produces a new cache name.
 *
 * Used by scripts/render-app.mjs and by the Vercel buildCommand.
 * Safe to run locally: node scripts/sw-cache-stamp.mjs
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VERSION_LINE = /const CACHE_VERSION = "[^"]+";/;

export function readShellPaths(swSource) {
  const block = swSource.match(/const SHELL = \[([\s\S]*?)\];/);
  if (!block) throw new Error("app/sw.js is missing the SHELL precache list");
  const paths = [];
  const re = /"([^"]+)"/g;
  let match;
  while ((match = re.exec(block[1]))) paths.push(match[1]);
  if (!paths.length) throw new Error("app/sw.js SHELL precache list is empty");
  return paths;
}

export function resolvePrecacheFile(root, urlPath) {
  if (urlPath === "/app" || urlPath === "/app/") {
    return path.join(root, "app", "index.html");
  }
  const rel = urlPath.replace(/^\//, "").split("/").join(path.sep);
  return path.join(root, rel);
}

export function computeShellStamp(root, swSource) {
  const hash = crypto.createHash("sha256");
  for (const urlPath of readShellPaths(swSource)) {
    const file = resolvePrecacheFile(root, urlPath);
    if (!fs.existsSync(file)) {
      throw new Error("precache file missing for " + urlPath);
    }
    hash.update(urlPath);
    hash.update("\0");
    hash.update(fs.readFileSync(file));
    hash.update("\0");
  }
  hash.update(swSource.replace(VERSION_LINE, 'const CACHE_VERSION = "";'));
  return "csl-app-shell-" + hash.digest("hex").slice(0, 16);
}

export function stampServiceWorker(root) {
  const swPath = path.join(root, "app", "sw.js");
  const source = fs.readFileSync(swPath, "utf8");
  if (!VERSION_LINE.test(source)) {
    throw new Error("app/sw.js is missing CACHE_VERSION");
  }
  const version = computeShellStamp(root, source);
  const next = source.replace(VERSION_LINE, 'const CACHE_VERSION = "' + version + '";');
  if (next !== source) fs.writeFileSync(swPath, next, "utf8");
  return version;
}

const isMain =
  process.argv[1] &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const version = stampServiceWorker(root);
  console.log("stamped app/sw.js " + version);
}
