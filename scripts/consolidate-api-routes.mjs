/**
 * One-shot: move api/{auth,member,admin}/*.js → api/_routes/... and rewrite requires.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function moveGroup(group) {
  const srcDir = path.join(root, "api", group);
  const destDir = path.join(root, "api", "_routes", group);
  fs.mkdirSync(destDir, { recursive: true });
  const files = fs.readdirSync(srcDir).filter((f) => f.endsWith(".js"));
  const names = [];
  for (const file of files) {
    if (file.startsWith("[") || file === "index.js") continue;
    const src = path.join(srcDir, file);
    const dest = path.join(destDir, file);
    let text = fs.readFileSync(src, "utf8");
    text = text.replace(/require\((["'])\.\.\/_lib\//g, "require($1../../_lib/");
    fs.writeFileSync(dest, text);
    fs.unlinkSync(src);
    names.push(file.replace(/\.js$/, ""));
  }
  return names.sort();
}

const result = {
  auth: moveGroup("auth"),
  member: moveGroup("member"),
  admin: moveGroup("admin")
};
console.log(JSON.stringify(result, null, 2));
