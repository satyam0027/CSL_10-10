import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
import fs from "fs";

const out = "D:/CSL 10-10/_preview/crops";
fs.mkdirSync(out, { recursive: true });
const base = process.env.QA_BASE || "http://127.0.0.1:8767";
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--hide-scrollbars", "--disable-gpu"],
});
const page = await browser.newPage();

async function prepare() {
  await page.evaluate(() => {
    document.querySelectorAll(".reveal").forEach((el) => el.classList.add("is-in"));
    document.querySelectorAll(".home-hos-orbit").forEach((el) => el.classList.add("is-animated"));
    document.documentElement.style.scrollBehavior = "auto";
  });
  await new Promise((r) => setTimeout(r, 700));
}

async function shot(name, sel) {
  if (!sel) {
    await page.evaluate(() => window.scrollTo(0, 0));
  } else {
    const y = await page.$eval(sel, (el) => Math.max(0, el.getBoundingClientRect().top + window.scrollY - 40));
    await page.evaluate((top) => window.scrollTo(0, top), y);
  }
  await new Promise((r) => setTimeout(r, 180));
  await page.screenshot({ path: `${out}/s-${name}.png` });
  console.log("shot", name);
}

await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
await page.goto(`${base}/index.html`, { waitUntil: "networkidle0", timeout: 60000 });
await prepare();
await shot("hero");
await shot("begin", "#home-begin");
await shot("institution", ".home-institution");
await shot("hos", ".home-hos");
await shot("daily", "#home-daily");
await shot("checkin", "#home-checkin");
await shot("expert", "#home-expert-guidance");
await shot("guidance", "#home-personal-guidance");
await shot("academy", "#home-academy");
await shot("finale", ".home-finale");

await page.setViewport({ width: 1100, height: 900, deviceScaleFactor: 1 });
await page.goto(`${base}/index.html`, { waitUntil: "networkidle0", timeout: 60000 });
await prepare();
const mid = await page.evaluate(() => ({
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  navDisplay: getComputedStyle(document.querySelector(".desktop-nav")).display,
  header: {
    scroll: document.querySelector(".header-inner").scrollWidth,
    client: document.querySelector(".header-inner").clientWidth,
  },
  nav: [...document.querySelectorAll(".desktop-nav .nav-trigger")].map((e) => e.innerText.trim()),
  auth: (document.querySelector(".header-auth")?.innerText || "").replace(/\s+/g, " "),
}));
console.log("MID", JSON.stringify(mid));
await shot("1100");

await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
await page.goto(`${base}/index.html`, { waitUntil: "networkidle0", timeout: 60000 });
await prepare();
await shot("m-hero");
await shot("m-begin", "#home-begin");
await shot("m-hos", ".home-hos");

await browser.close();
