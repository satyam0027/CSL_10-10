import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const out = "D:/CSL 10-10/_preview/crops";
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--hide-scrollbars"],
});
const page = await browser.newPage();

async function shotFooter(width, height, file) {
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.goto("http://127.0.0.1:8767/index.html", { waitUntil: "networkidle0" });
  await page.evaluate(() => {
    document.querySelectorAll(".reveal").forEach((e) => e.classList.add("is-in"));
  });
  const top = await page.$eval(".site-footer", (el) => el.getBoundingClientRect().top + window.scrollY);
  await page.evaluate((y) => window.scrollTo(0, Math.max(0, y - 8)), top);
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: `${out}/${file}.png` });
  console.log(file, "scrollY", await page.evaluate(() => window.scrollY), "footerTop", top);
  const metrics = await page.evaluate(() => {
    const cols = document.querySelector(".footer-columns");
    return {
      cols: getComputedStyle(cols).gridTemplateColumns,
      shell: getComputedStyle(document.querySelector(".footer-shell")).display,
      role: getComputedStyle(document.querySelector(".footer-role")).fontWeight,
      mantra: getComputedStyle(document.querySelector(".footer-mantra")).color,
      bottomBorder: getComputedStyle(document.querySelector(".footer-bottom")).borderTopWidth,
    };
  });
  console.log(file, JSON.stringify(metrics));
}

await shotFooter(1440, 900, "footer-after-1440");
await shotFooter(900, 900, "footer-after-900");
await shotFooter(390, 844, "footer-after-390");
await browser.close();
