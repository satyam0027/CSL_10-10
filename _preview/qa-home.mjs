import puppeteer from "puppeteer-core";
import fs from "fs";

const out = "D:/CSL 10-10/_preview/crops";
fs.mkdirSync(out, { recursive: true });
const edgeCandidates = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];
const executablePath = edgeCandidates.find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ["--hide-scrollbars", "--disable-gpu"],
});
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));

async function prepare() {
  await page.evaluate(() => {
    document.querySelectorAll(".reveal").forEach((el) => el.classList.add("is-in"));
    document.querySelectorAll(".home-hos-orbit, .about-orbit").forEach((el) => el.classList.add("is-animated"));
    document.documentElement.style.scrollBehavior = "auto";
  });
  await page.evaluate(() => document.fonts.ready);
  await new Promise((r) => setTimeout(r, 700));
}

async function shotAt(sel, file, pad = 40) {
  const y = await page.$eval(sel, (el, p) => {
    const top = el.getBoundingClientRect().top + window.scrollY - p;
    return Math.max(0, top);
  }, pad);
  await page.evaluate((top) => window.scrollTo(0, top), y);
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: `${out}/${file}.png` });
}

await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
await page.goto("http://127.0.0.1:5500/index.html", { waitUntil: "networkidle0", timeout: 60000 });
await prepare();

const metrics = await page.evaluate(() => {
  const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  const issues = [];
  document.querySelectorAll("img").forEach((img) => {
    if (!img.complete || img.naturalWidth === 0) issues.push(`img-fail ${img.currentSrc || img.src}`);
  });
  // overlapping header?
  const header = document.querySelector(".site-header");
  const hr = header.getBoundingClientRect();
  document.querySelectorAll(".desktop-nav .nav-trigger, .header-auth a, .header-auth .btn").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.right > hr.right + 1 || r.left < hr.left - 1) issues.push(`header-clip ${el.textContent.trim().slice(0, 24)}`);
  });
  // zero-opacity visible content
  document.querySelectorAll("main .reveal").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.height > 40 && getComputedStyle(el).opacity === "0") issues.push(`invisible ${el.className}`);
  });
  const hos = {
    cols: getComputedStyle(document.querySelector(".home-hos-grid")).gridTemplateColumns,
    orbit: getComputedStyle(document.querySelector(".home-hos-orbit")).display,
    textOp: getComputedStyle(document.querySelector(".home-hos-text")).opacity,
  };
  return { overflow, issues, hos, chevron: (() => {
    const c = document.querySelector(".nav-chevron");
    const r = c.getBoundingClientRect();
    return { w: r.width, h: r.height };
  })() };
});
console.log(JSON.stringify(metrics, null, 2));

await page.screenshot({ path: `${out}/d-hero.png` });
await shotAt("#home-begin", "d-begin");
await shotAt(".home-institution", "d-institution");
await shotAt(".home-hos", "d-hos");
await shotAt("#home-daily", "d-daily");
await shotAt("#home-checkin", "d-checkin");
await shotAt("#home-expert-guidance", "d-expert");
await shotAt("#home-personal-guidance", "d-guidance");
await shotAt("#home-academy", "d-academy");
await shotAt(".home-finale", "d-finale");

// mid width where desktop nav first appears
await page.setViewport({ width: 1100, height: 900, deviceScaleFactor: 1 });
await page.goto("http://127.0.0.1:5500/index.html", { waitUntil: "networkidle0", timeout: 60000 });
await prepare();
const mid = await page.evaluate(() => {
  const nav = document.querySelector(".desktop-nav");
  const auth = document.querySelector(".header-auth");
  const inner = document.querySelector(".header-inner");
  return {
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    navDisplay: getComputedStyle(nav).display,
    navW: nav.getBoundingClientRect().width,
    authW: auth.getBoundingClientRect().width,
    innerW: inner.getBoundingClientRect().width,
    innerScroll: inner.scrollWidth,
    items: [...nav.querySelectorAll(".nav-trigger")].map((el) => el.innerText.trim()),
  };
});
console.log("MID1100", JSON.stringify(mid, null, 2));
await page.screenshot({ path: `${out}/d-1100-hero.png` });

await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
await page.goto("http://127.0.0.1:5500/index.html", { waitUntil: "networkidle0", timeout: 60000 });
await prepare();
await page.screenshot({ path: `${out}/m-hero.png` });
await shotAt("#home-begin", "m-begin");
await shotAt(".home-hos", "m-hos");

await browser.close();
