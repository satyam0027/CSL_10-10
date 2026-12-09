import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const puppeteer = require(path.join(root, "_preview/node_modules/puppeteer-core"));

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(root, p.slice(1));
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404); res.end(); return;
  }
  res.writeHead(200); fs.createReadStream(f).pipe(res);
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const browser = await puppeteer.launch({
  executablePath: "C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe",
  headless: true
});

async function tabWalk(width, height) {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  await page.goto(`http://127.0.0.1:${port}/app/`, { waitUntil: "networkidle0" });
  await page.evaluate(() => {
    document.querySelector("[data-app-splash]")?.remove();
    document.querySelector("[data-install-suggest]")?.setAttribute("hidden", "");
  });
  await page.evaluate(() => document.body.focus());
  const stops = [];
  for (let i = 0; i < 16; i += 1) {
    await page.keyboard.press("Tab");
    stops.push(await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return {
        tag: el.tagName.toLowerCase(),
        text: (el.textContent || "").trim().slice(0, 48),
        aria: el.getAttribute("aria-label"),
        className: (el.className || "").toString().slice(0, 60),
        outline: `${s.outlineStyle} ${s.outlineWidth}`
      };
    }));
  }
  await page.close();
  return stops;
}

const result = {
  mobile390: await tabWalk(390, 720),
  desktop1280: await tabWalk(1280, 900)
};
fs.writeFileSync(path.join(root, "docs/part-02-keyboard-sample.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
await browser.close();
server.close();
