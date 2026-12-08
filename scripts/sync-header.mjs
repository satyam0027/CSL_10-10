/**
 * Sync the shared header HTML into every public index.html.
 * Source of truth: scripts/site-header.mjs (same markup the site renderer embeds).
 *
 * Usage: node scripts/sync-header.mjs
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { buildHeaderHtml, HEADER_END, HEADER_START } from "./site-header.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const CURRENT_BY_PREFIX = [
  ["academy/", "academy"],
  ["membership/", "membership"],
  ["programs/", "programs"],
  ["guidance/", "guidance"],
  ["personal-guidance/", "guidance"],
  ["mentorship/", "guidance"],
  ["blog/", "blog"],
  ["knowledge/", "knowledge"],
  ["yoga/", "knowledge"],
  ["meditation/", "knowledge"],
  ["ayurveda/", "knowledge"],
  ["guided-practices/", "experiences"],
  ["experiences/", "experiences"],
  ["human-operating-system/", "hos"],
  ["human-transformation/", "transformation"],
  ["about/", "about"],
  ["research/", "research"],
  ["community/", "community"],
  ["curesoullife/", "curesoullife"],
  ["contact/", "contact"]
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", ".git", "scripts", "assets", "css", "js", "api", ".cursor", "docs"].includes(entry.name)) continue;
      walk(full, out);
    } else if (entry.name === "index.html") out.push(full);
  }
  return out;
}

function depthFor(file) {
  const rel = path.relative(root, file).split(path.sep).join("/");
  if (rel === "index.html") return 0;
  return rel.split("/").length - 1;
}

function currentFor(file) {
  const rel = path.relative(root, file).split(path.sep).join("/");
  for (const [prefix, current] of CURRENT_BY_PREFIX) {
    if (rel.startsWith(prefix)) return current;
  }
  return "";
}

function replaceHeader(html, nextHeader) {
  if (html.includes(HEADER_START) && html.includes(HEADER_END)) {
    const start = html.indexOf(HEADER_START);
    const end = html.indexOf(HEADER_END) + HEADER_END.length;
    return html.slice(0, start) + nextHeader + html.slice(end);
  }
  const skip = html.match(/<a class="skip-link"[^>]*>[\s\S]*?<\/a>\s*/);
  const main = html.indexOf("<main");
  if (skip && main !== -1) {
    const insertAt = skip.index + skip[0].length;
    return html.slice(0, insertAt) + nextHeader + "\n" + html.slice(main);
  }
  throw new Error("Could not locate header insertion point");
}

const files = walk(root).sort();
let updated = 0;
for (const file of files) {
  const depth = depthFor(file);
  const current = currentFor(file);
  const header = buildHeaderHtml(depth, current);
  const before = fs.readFileSync(file, "utf8");
  const after = replaceHeader(before, header);
  if (after !== before) {
    fs.writeFileSync(file, after, "utf8");
    updated += 1;
    console.log("synced", path.relative(root, file).split(path.sep).join("/"));
  }
}
console.log(`header sync complete: ${updated} updated, ${files.length} scanned`);
