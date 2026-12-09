import fs from "fs";
import path from "path";

const root = "D:/CSL 10-10";
function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "_preview", "scripts", "docs", "app"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (e.name.endsWith(".html")) acc.push(p);
  }
  return acc;
}

const files = walk(root);
let noTokens = 0, noComp = 0, audio = 0, video = 0;
const imgIssues = [];
for (const f of files) {
  const h = fs.readFileSync(f, "utf8");
  if (h.includes("styles.css") && !h.includes("tokens.css")) noTokens++;
  if (h.includes("styles.css") && !h.includes("components.css")) noComp++;
  if (/<audio[\s>]/i.test(h)) audio++;
  if (/<video[\s>]/i.test(h)) video++;
  const imgs = [...h.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  for (const tag of imgs) {
    const issues = [];
    if (!/loading=/.test(tag) && !/fetchpriority=["']high["']/.test(tag)) issues.push("no-lazy");
    if (!/\bwidth=/.test(tag) || !/\bheight=/.test(tag)) issues.push("no-wh");
    if (issues.length) imgIssues.push({ file: path.relative(root, f), issues, tag: tag.slice(0, 120) });
  }
}
console.log(JSON.stringify({ pages: files.length, noTokens, noComp, audio, video, imgIssues: imgIssues.length, sample: imgIssues.slice(0, 15) }, null, 2));
