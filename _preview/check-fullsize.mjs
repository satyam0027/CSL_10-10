import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stems = [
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

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "app", "_preview", "scripts", "styleguide"].includes(entry.name)) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.name.endsWith(".html")) out.push(p);
  }
  return out;
}

const bad = [];
for (const file of walk(root)) {
  const html = fs.readFileSync(file, "utf8");
  for (const stem of stems) {
    const re = new RegExp(`src="([^"]*${stem}\\.(?:jpg|jpeg|webp))"`, "gi");
    let match;
    while ((match = re.exec(html))) {
      if (!match[1].includes("-960.")) bad.push([path.relative(root, file), match[1]]);
    }
  }
}
console.log(JSON.stringify({ remainingFullsizeImgSrc: bad.length, samples: bad.slice(0, 20) }, null, 2));
