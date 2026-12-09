import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = new Set(["node_modules", "_preview", ".git", "app"]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".html")) out.push(full);
  }
  return out;
}

const pattern = /(<script src="([^"]*)js\/main\.js" defer><\/script>)/;
let count = 0;

for (const file of walk(root)) {
  let html = fs.readFileSync(file, "utf8");
  if (!html.includes("js/main.js") || html.includes("js/auth-return.js")) continue;
  const next = html.replace(pattern, (full, _script, prefix) => {
    return `<script src="${prefix}js/auth-return.js" defer></script>\n  ${full}`;
  });
  if (next !== html) {
    fs.writeFileSync(file, next, "utf8");
    count += 1;
  }
}

console.log(`injected auth-return.js into ${count} pages`);
