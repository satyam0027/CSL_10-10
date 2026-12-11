/**
 * Count Vercel serverless entrypoints under /api.
 * Vercel ignores folders/files that start with "_" (e.g. api/_lib, api/_routes).
 * Catch-all files like api/auth/[...path].js count as ONE function.
 *
 * Usage: node scripts/count-vercel-functions.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiRoot = path.join(root, "api");

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith("_")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
      continue;
    }
    if (!entry.name.endsWith(".js")) continue;
    out.push(path.relative(root, full).split(path.sep).join("/"));
  }
}

const files = [];
walk(apiRoot, files);
files.sort();

console.log("Vercel serverless function entrypoints (" + files.length + "):");
for (const file of files) {
  console.log(" - " + file);
}
console.log("");
console.log("Count: " + files.length);
console.log("Target: 12 or fewer");
console.log("How to count: every *.js under api/ that is NOT inside a _-prefixed folder.");
