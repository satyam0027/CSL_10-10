import fs from "fs";
import path from "path";

const root = "D:/CSL 10-10";

function walk(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "_preview", "scripts", "docs"].includes(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, acc);
    else if (ent.name.endsWith(".html")) acc.push(p);
  }
  return acc;
}

const files = walk(root);
let updated = 0;

for (const file of files) {
  let html = fs.readFileSync(file, "utf8");
  const before = html;
  const rel = path.relative(path.dirname(file), path.join(root, "assets", "css", "tokens.css")).split(path.sep).join("/");

  if (html.includes("fonts.googleapis.com") || html.includes("fonts.gstatic.com")) {
    html = html.replace(/\s*<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">\r?\n?/g, "\n");
    html = html.replace(/\s*<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin>\r?\n?/g, "\n");
    html = html.replace(
      /\s*<link href="https:\/\/fonts\.googleapis\.com\/css2\?[^"]+" rel="stylesheet">\r?\n?/g,
      `\n  <link rel="stylesheet" href="${rel}">\n`
    );
  }

  // Public pages that already have styles.css but no tokens yet
  if (html.includes("css/styles.css") && !html.includes("tokens.css")) {
    html = html.replace(
      /(<link rel="stylesheet" href="[^"]*css\/styles\.css">)/,
      `<link rel="stylesheet" href="${rel}">\n  $1`
    );
  }

  // App pages
  if (file.replace(/\\/g, "/").includes("/app/") && html.includes("app.css") && !html.includes("tokens.css")) {
    html = html.replace(
      /(<link rel="stylesheet" href="[^"]*css\/app\.css">)/,
      `<link rel="stylesheet" href="${rel}">\n  $1`
    );
  }

  html = html.replace(/content="#F7F4ED"/g, 'content="#F7F3E8"');

  if (html !== before) {
    fs.writeFileSync(file, html);
    updated += 1;
  }
}

const stillGoogle = files.filter((f) => fs.readFileSync(f, "utf8").includes("fonts.googleapis.com"));
const noTokensPublic = files.filter((f) => {
  const h = fs.readFileSync(f, "utf8");
  return h.includes("styles.css") && !h.includes("tokens.css");
});
const noTokensApp = files.filter((f) => {
  const h = fs.readFileSync(f, "utf8");
  return f.replace(/\\/g, "/").includes("/app/") && h.includes("app.css") && !h.includes("tokens.css");
});

console.log(JSON.stringify({
  updated,
  total: files.length,
  stillGoogle: stillGoogle.length,
  noTokensPublic: noTokensPublic.length,
  noTokensApp: noTokensApp.length,
}, null, 2));
