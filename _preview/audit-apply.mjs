import fs from "fs";
import path from "path";

import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "app", "_preview", "scripts", "styleguide"].includes(entry.name)) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.name.endsWith(".html")) out.push(p);
  }
  return out;
}

const pages = walk(root);
const missing = [];
const imgIssues = [];
let audio = 0;
let video = 0;

for (const file of pages) {
  const html = fs.readFileSync(file, "utf8");
  if (!html.includes("tokens.css")) missing.push(["tokens", path.relative(root, file)]);
  if (!html.includes("components.css")) missing.push(["components", path.relative(root, file)]);
  if (/<audio[\s>]/i.test(html)) audio++;
  if (/<video[\s>]/i.test(html)) video++;
  for (const tag of html.matchAll(/<img\b[^>]*>/gi)) {
    const t = tag[0];
    const src = (t.match(/src="([^"]+)"/i) || [])[1] || "";
    const lazy = /loading="lazy"/i.test(t);
    const wh = /width=/i.test(t) && /height=/i.test(t);
    const eager = /fetchpriority="high"/i.test(t) || /loading="eager"/i.test(t);
    if (!wh) imgIssues.push(["no-wh", path.relative(root, file), src]);
    if (!lazy && !eager) imgIssues.push(["no-lazy", path.relative(root, file), src]);
  }
}

console.log(JSON.stringify({ pages: pages.length, missing, imgIssues, audio, video }, null, 2));
