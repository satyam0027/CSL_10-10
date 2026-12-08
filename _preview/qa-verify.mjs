import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const out = "D:/CSL 10-10/_preview/crops";
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--hide-scrollbars"],
});
const page = await browser.newPage();
async function prep() {
  await page.evaluate(() => {
    document.querySelectorAll(".reveal").forEach((e) => e.classList.add("is-in"));
    document.querySelectorAll(".home-hos-orbit").forEach((e) => e.classList.add("is-animated"));
  });
  await new Promise((r) => setTimeout(r, 500));
}
async function shot(sel, file) {
  const y = await page.$eval(sel, (el) => Math.max(0, el.getBoundingClientRect().top + window.scrollY - 20));
  await page.evaluate((t) => window.scrollTo(0, t), y);
  await new Promise((r) => setTimeout(r, 150));
  await page.screenshot({ path: `${out}/${file}.png` });
}

await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
await page.goto("http://127.0.0.1:8767/index.html", { waitUntil: "networkidle0" });
await prep();
const cols = await page.$eval(".home-begin-grid", (el) => getComputedStyle(el).gridTemplateColumns);
console.log("beginCols390", cols);
await shot("#home-begin", "fix-m-begin");

await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
await page.goto("http://127.0.0.1:8767/index.html", { waitUntil: "networkidle0" });
await prep();
await shot("#home-personal-guidance", "fix-guidance");
await shot(".home-hos", "fix-hos");
const mark = await page.$eval(".portrait-monogram", (el) => {
  const cs = getComputedStyle(el);
  return { justify: cs.justifyContent, align: cs.alignItems };
});
console.log("monogram", mark);
await browser.close();
