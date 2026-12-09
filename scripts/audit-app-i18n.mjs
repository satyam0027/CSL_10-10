import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appRoot = join(root, "app");
const en = JSON.parse(readFileSync(join(appRoot, "i18n/en.json"), "utf8"));
const keys = Object.keys(en);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".html")) out.push(full);
  }
  return out;
}

const files = walk(appRoot);
const used = new Set();
const attrRe = /data-i18n(?:-aria|-placeholder|-title|-page-title)?="([^"]+)"/g;

for (const file of files) {
  const html = readFileSync(file, "utf8");
  for (const match of html.matchAll(attrRe)) used.add(match[1]);
}

const missing = [...used].filter((key) => !Object.prototype.hasOwnProperty.call(en, key));
const unused = keys.filter((key) => !used.has(key));

console.log(`html files: ${files.length}`);
console.log(`en keys: ${keys.length}`);
console.log(`used in html: ${used.size}`);
console.log(`missing from en.json: ${missing.length}${missing.length ? " → " + missing.join(", ") : ""}`);
console.log(`unused in html: ${unused.length}`);
if (unused.length) console.log(unused.join("\n"));
