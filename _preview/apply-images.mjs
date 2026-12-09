import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { execFileSync } from "child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imagesDir = path.join(root, "assets", "images");

const bases = [
  "closing-horizon",
  "question-forest",
  "eco-community",
  "eco-experiences",
  "eco-knowledge",
  "eco-network",
  "eco-research",
  "hero-landscape",
  "institutional-hills",
  "page-landscape",
];

const dims = {};
for (const base of bases) {
  const file = path.join(imagesDir, `${base}-960.jpg`);
  if (!fs.existsSync(file)) continue;
  try {
    const out = execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Add-Type -AssemblyName System.Drawing; $i=[System.Drawing.Image]::FromFile('${file.replace(/'/g, "''")}'); Write-Output ($i.Width.ToString() + 'x' + $i.Height.ToString()); $i.Dispose()`,
      ],
      { encoding: "utf8" }
    ).trim();
    const [w, h] = out.split("x").map(Number);
    dims[base] = { w, h };
  } catch (err) {
    console.error("dim fail", base, err.message);
  }
}
console.log("dims", dims);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "app", "_preview", "scripts", "styleguide"].includes(entry.name)) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.name.endsWith(".html")) out.push(p);
  }
  return out;
}

let changedFiles = 0;
for (const file of walk(root)) {
  let html = fs.readFileSync(file, "utf8");
  const before = html;

  for (const base of bases) {
    if (!dims[base]) continue;
    const { w, h } = dims[base];
    // Prefer 960 as img src when full-size is used
    html = html.replace(
      new RegExp(`(<img\\b[^>]*\\bsrc=")([^"]*?${base}\\.(?:jpg|jpeg|webp))(")`, "gi"),
      (m, pre, src, post) => {
        if (src.includes("-960.")) return m;
        const next = src.replace(`/${base}.`, `/${base}-960.`).replace(`${base}.`, `${base}-960.`);
        return `${pre}${next}${post}`;
      }
    );
    // Update width/height on imgs that now point at 960
    html = html.replace(
      new RegExp(`(<img\\b[^>]*\\bsrc="[^"]*?${base}-960\\.(?:jpg|jpeg|webp)"[^>]*>)`, "gi"),
      (tag) => {
        let next = tag;
        if (/width="/i.test(next)) next = next.replace(/width="\d+"/i, `width="${w}"`);
        else next = next.replace(/<img\b/i, `<img width="${w}"`);
        if (/height="/i.test(next)) next = next.replace(/height="\d+"/i, `height="${h}"`);
        else next = next.replace(/<img\b/i, `<img height="${h}"`);
        return next;
      }
    );
  }

  // Badge migration for legacy status paragraphs
  html = html.replace(
    /<p class="home-practice-status">Coming Soon<\/p>/g,
    `<div class="c-card-meta"><span class="badge badge-soon">Coming Soon</span></div>`
  );
  html = html.replace(
    /<p class="home-practice-status">Notify Me<\/p>/g,
    `<div class="c-card-meta"><span class="badge badge-soon">Coming Soon</span><span class="badge badge-fee">Notify Me</span></div>`
  );
  html = html.replace(
    /<p class="home-practice-status">Library in development<\/p>/g,
    `<div class="c-card-meta"><span class="badge badge-soon">Coming Soon</span></div>`
  );

  if (html !== before) {
    fs.writeFileSync(file, html);
    changedFiles++;
    console.log("updated", path.relative(root, file));
  }
}
console.log("changedFiles", changedFiles);
