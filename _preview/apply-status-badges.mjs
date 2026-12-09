import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const targets = [
  ["programs/life-reset-check-in/index.html", `<div class="c-card-meta page-status-meta"><span class="badge badge-soon">Coming Soon</span><span class="badge badge-free">Free</span></div>`],
  ["guidance/yoga-expert/index.html", `<div class="c-card-meta page-status-meta"><span class="badge badge-soon">Coming Soon</span><span class="badge badge-limited">Free · Limited</span></div>`],
  ["guidance/ayurveda-expert/index.html", `<div class="c-card-meta page-status-meta"><span class="badge badge-soon">Coming Soon</span><span class="badge badge-limited">Free · Limited</span></div>`],
  ["guidance/free-expert/index.html", `<div class="c-card-meta page-status-meta"><span class="badge badge-soon">Coming Soon</span><span class="badge badge-limited">Free · Limited</span></div>`],
  ["academy/index.html", `<div class="c-card-meta page-status-meta"><span class="badge badge-soon">Coming Soon</span><span class="badge badge-fee">Course Fee</span></div>`],
  ["academy/learning-pathways/index.html", `<div class="c-card-meta page-status-meta"><span class="badge badge-soon">Coming Soon</span></div>`],
  ["academy/human-operating-system-education/index.html", `<div class="c-card-meta page-status-meta"><span class="badge badge-soon">Coming Soon</span><span class="badge badge-fee">Course Fee</span></div>`],
  ["yoga-ayurveda/index.html", `<div class="c-card-meta page-status-meta"><span class="badge badge-soon">Coming Soon</span><span class="badge badge-limited">Free · Limited</span></div>`],
];

for (const [rel, badgeHtml] of targets) {
  const file = path.join(root, rel);
  let html = fs.readFileSync(file, "utf8");
  if (html.includes("page-status-meta")) {
    console.log("skip", rel);
    continue;
  }
  if (!html.includes('class="status-note"')) {
    console.log("no status-note", rel);
    continue;
  }
  html = html.replace(
    /<p class="status-note">/,
    `${badgeHtml}\n        <p class="status-note">`
  );
  // Soften duplicated Coming Soon lead-in where present
  html = html.replace(
    /<p class="status-note">Coming Soon\.\s*/g,
    `<p class="status-note">`
  );
  html = html.replace(
    /<p class="status-note">Course library Coming Soon\.\s*/g,
    `<p class="status-note">`
  );
  fs.writeFileSync(file, html);
  console.log("updated", rel);
}
