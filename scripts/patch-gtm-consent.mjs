/**
 * Inject GA consent defaults (analytics denied until optional_analytics;
 * ads always denied) and load /js/csl-analytics.js on GTM pages.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === "_preview" || ent.name === ".git") {
      continue;
    }
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.name.endsWith(".html")) out.push(p);
  }
  return out;
}

const newBlock = `  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('consent', 'default', {
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      wait_for_update: 500
    });
    gtag('js', new Date());
  </script>
  <script async src="https://www.googletagmanager.com/gtm.js?id=GTM-WL45HBQ3"></script>
  <script src="/js/csl-analytics.js" defer></script>`;

const loose =
  /<script async src="https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=GTM-WL45HBQ3"><\/script>\s*<script>[\s\S]*?gtag\('js', new Date\(\)\);\s*<\/script>/;

let patched = 0;
let already = 0;
const unmatched = [];

for (const file of walk(root)) {
  let html = fs.readFileSync(file, "utf8");
  if (!html.includes("GTM-WL45HBQ3")) continue;
  if (html.includes("analytics_storage: 'denied'") && html.includes("/js/csl-analytics.js")) {
    already += 1;
    continue;
  }
  if (loose.test(html)) {
    html = html.replace(loose, newBlock);
    fs.writeFileSync(file, html);
    patched += 1;
  } else {
    unmatched.push(path.relative(root, file));
  }
}

console.log(JSON.stringify({ patched, already, unmatched }, null, 2));
