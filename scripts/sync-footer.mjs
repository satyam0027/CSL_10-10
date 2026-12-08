/**
 * Sync the shared footer HTML into every public index.html.
 * Source of truth: scripts/site-footer.mjs
 *
 * Usage: node scripts/sync-footer.mjs
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { buildFooterHtml, FOOTER_END, FOOTER_START } from "./site-footer.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

function replaceFooter(html, nextFooter) {
  if (html.includes(FOOTER_START) && html.includes(FOOTER_END)) {
    const start = html.indexOf(FOOTER_START);
    const end = html.indexOf(FOOTER_END) + FOOTER_END.length;
    return html.slice(0, start) + nextFooter + html.slice(end);
  }
  const footerMatch = html.match(/<footer class="site-footer"[\s\S]*?<\/footer>/);
  if (footerMatch) {
    return html.replace(footerMatch[0], nextFooter);
  }
  throw new Error("Could not locate footer insertion point");
}

const files = walk(root).sort();
let updated = 0;
for (const file of files) {
  const footer = buildFooterHtml(depthFor(file));
  const before = fs.readFileSync(file, "utf8");
  const after = replaceFooter(before, footer);
  if (after !== before) {
    fs.writeFileSync(file, after, "utf8");
    updated += 1;
    console.log("synced", path.relative(root, file).split(path.sep).join("/"));
  }
}
console.log(`footer sync complete: ${updated} updated, ${files.length} scanned`);
