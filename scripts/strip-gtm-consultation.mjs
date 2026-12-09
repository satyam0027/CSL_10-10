/**
 * Remove third-party GTM from assessment / consultation screens.
 * Keep first-party attribution script only (no GA until consented elsewhere).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const targets = [
  "personal-guidance/index.html",
  "guidance/free-expert/index.html",
  "guidance/yoga-expert/index.html",
  "guidance/ayurveda-expert/index.html",
  "app/assessment/index.html",
  "app/experts/index.html"
];

const gtmBlock =
  /(?:<!--[\s\S]*?-->\s*)?<script>[\s\S]*?gtag\('consent'[\s\S]*?<\/script>\s*<script async src="https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=GTM-WL45HBQ3"><\/script>\s*(?:<script src="\/js\/csl-analytics\.js" defer><\/script>\s*)?|<script async src="https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=GTM-WL45HBQ3"><\/script>\s*<script>[\s\S]*?gtag\('js', new Date\(\)\);\s*<\/script>\s*(?:<script src="\/js\/csl-analytics\.js" defer><\/script>\s*)?/;

const replacement = `  <!-- Third-party analytics and session recording omitted on assessment/consultation screens. -->
  <script src="/js/csl-analytics.js" defer></script>
`;

let changed = 0;
for (const rel of targets) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) continue;
  let html = fs.readFileSync(file, "utf8");
  const before = html;
  if (gtmBlock.test(html)) {
    html = html.replace(gtmBlock, replacement);
  }
  if (!html.includes('data-csl-no-third-party-analytics="1"')) {
    html = html.replace("<html", '<html data-csl-no-third-party-analytics="1"');
    if (!html.includes('data-csl-no-third-party-analytics="1"')) {
      html = html.replace("<html lang=", '<html data-csl-no-third-party-analytics="1" lang=');
    }
  }
  if (!html.includes("/js/csl-analytics.js")) {
    html = html.replace("</head>", `  <script src="/js/csl-analytics.js" defer></script>\n</head>`);
  }
  if (html !== before) {
    fs.writeFileSync(file, html);
    changed += 1;
  }
}

// Mark life-reset + practice detail pages
const more = [];
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p);
    else if (ent.name === "index.html") more.push(p);
  }
}
walk(path.join(root, "practices"));
more.push(path.join(root, "programs/life-reset-check-in/index.html"));

for (const file of more) {
  if (!fs.existsSync(file)) continue;
  // Skip practices hub
  if (file.replace(/\\/g, "/").endsWith("/practices/index.html")) continue;
  let html = fs.readFileSync(file, "utf8");
  const before = html;
  if (!html.includes('data-csl-no-third-party-analytics="1"')) {
    html = html.replace("<html lang=", '<html data-csl-no-third-party-analytics="1" lang=');
    html = html.replace("<html>", '<html data-csl-no-third-party-analytics="1">');
  }
  if (!html.includes("/js/csl-analytics.js") && !html.includes("GTM-WL45HBQ3")) {
    html = html.replace("</head>", `  <script src="/js/csl-analytics.js" defer></script>\n</head>`);
  }
  if (html !== before) {
    fs.writeFileSync(file, html);
    changed += 1;
  }
}

console.log(JSON.stringify({ changed }, null, 2));
