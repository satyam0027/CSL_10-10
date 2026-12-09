import fs from "fs";
import path from "path";

const root = "D:/CSL 10-10";

function walk(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "_preview", "scripts", "docs", "app"].includes(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, acc);
    else if (ent.name.endsWith(".html")) acc.push(p);
  }
  return acc;
}

let updated = 0;
for (const file of walk(root)) {
  let html = fs.readFileSync(file, "utf8");
  if (!html.includes("css/styles.css") || html.includes("css/components.css")) continue;
  const rel = path.relative(path.dirname(file), path.join(root, "css", "components.css")).split(path.sep).join("/");
  const next = html.replace(
    /(<link rel="stylesheet" href="[^"]*css\/styles\.css">)/,
    `$1\n  <link rel="stylesheet" href="${rel}">`
  );
  if (next !== html) {
    fs.writeFileSync(file, next);
    updated += 1;
  }
}
console.log("wired components.css into", updated, "pages");
