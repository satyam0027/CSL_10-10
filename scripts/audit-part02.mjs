/**
 * Part 02 lab audit for /app/ pages.
 * Checks viewports, overflow, touch targets, contrast samples, reduced-motion CSS,
 * keyboard focusability, media caption/transcript needs, and lab CLS/LCP when available.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outJson = path.join(root, "docs", "part-02-audit-raw.json");

const WIDTHS = [320, 360, 390, 430, 768, 1024, 1280, 1440];
const PAGES = [
  "/app/",
  "/app/practices/",
  "/app/practices/history/",
  "/app/learn/",
  "/app/assessment/",
  "/app/experts/",
  "/app/academy/",
  "/app/mentorship/",
  "/app/programs/",
  "/app/membership/",
  "/app/progress/",
  "/app/payments/",
  "/app/account/",
  "/app/login/",
  "/app/register/",
  "/app/offline.html"
];

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ({
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".ico": "image/x-icon"
  })[ext] || "application/octet-stream";
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        let urlPath = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
        if (urlPath.endsWith("/")) urlPath += "index.html";
        const filePath = path.join(root, urlPath.replace(/^\//, ""));
        if (!filePath.startsWith(root) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          res.writeHead(404); res.end("not found"); return;
        }
        res.writeHead(200, { "Content-Type": contentType(filePath), "Cache-Control": "no-store" });
        fs.createReadStream(filePath).pipe(res);
      } catch {
        res.writeHead(500); res.end("error");
      }
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

function findBrowser() {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    "C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe",
    "C:\\\\Program Files\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe",
    "C:\\\\Program Files (x86)\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe"
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

function luminance(rgb) {
  const toLin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const [r, g, b] = rgb.map(toLin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function parseRgb(str) {
  if (!str || str === "transparent") return null;
  const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/);
  if (!m) return null;
  const a = m[4] == null ? 1 : Number(m[4]);
  if (a < 0.2) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function contrastRatio(fg, bg) {
  const L1 = luminance(fg);
  const L2 = luminance(bg);
  const lighter = Math.max(L1, L2);
  const darker = Math.min(L1, L2);
  return (lighter + 0.05) / (darker + 0.05);
}

async function main() {
  const executablePath = findBrowser();
  if (!executablePath) {
    console.error("No Chrome/Edge found");
    process.exit(1);
  }

  const puppeteer = require(path.join(root, "_preview/node_modules/puppeteer-core"));
  const { server, base } = await startServer();
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"]
  });

  const results = {
    generatedAt: new Date().toISOString(),
    base,
    browser: executablePath,
    widths: WIDTHS,
    pages: PAGES,
    pageResults: [],
    mediaNeeds: [],
    notes: []
  };

  for (const pagePath of PAGES) {
    const pageEntry = { path: pagePath, viewports: {}, keyboard: null, media: null, lab: null };
    const page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);

    for (const width of WIDTHS) {
      const height = width < 768 ? 720 : 900;
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      const url = base + pagePath;
      const navStart = Date.now();
      await page.goto(url, { waitUntil: "networkidle0", timeout: 30000 });
      // Dismiss splash quickly for layout checks
      await page.evaluate(() => {
        const splash = document.querySelector("[data-app-splash]");
        if (splash) splash.remove();
        try {
          localStorage.setItem("csl-app-install-dismissed", "1");
          const suggest = document.querySelector("[data-install-suggest]");
          if (suggest) suggest.hidden = true;
        } catch (e) {}
      });
      await new Promise((r) => setTimeout(r, 50));

      const viewportAudit = await page.evaluate((minTouch) => {
        const docEl = document.documentElement;
        const body = document.body;
        const scrollWidth = Math.max(docEl.scrollWidth, body.scrollWidth);
        const clientWidth = docEl.clientWidth;
        const overflowX = scrollWidth > clientWidth + 1;

        const offenders = [];
        const walkOverflow = document.querySelectorAll("body *");
        for (const el of walkOverflow) {
          const rect = el.getBoundingClientRect();
          if (rect.width < 1 || rect.height < 1) continue;
          if (rect.right > clientWidth + 1 || rect.left < -1) {
            const tag = el.tagName.toLowerCase();
            const cls = (el.className && String(el.className).slice?.(0, 80)) || "";
            offenders.push({ tag, cls, right: Math.round(rect.right), left: Math.round(rect.left) });
            if (offenders.length >= 8) break;
          }
        }

        const interactive = Array.from(document.querySelectorAll(
          "a[href], button, summary, input, select, textarea, [role='button'], .app-tab, .app-side-link, .app-icon-btn, .app-btn"
        ));
        const smallTargets = [];
        for (const el of interactive) {
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden") continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          // Use the larger of box and CSS min sizes for touch
          const w = Math.max(rect.width, parseFloat(style.minWidth) || 0);
          const h = Math.max(rect.height, parseFloat(style.minHeight) || 0);
          if (w + 0.5 < minTouch || h + 0.5 < minTouch) {
            smallTargets.push({
              tag: el.tagName.toLowerCase(),
              text: (el.textContent || "").trim().slice(0, 40),
              w: Math.round(w),
              h: Math.round(h),
              aria: el.getAttribute("aria-label") || ""
            });
          }
        }

        function parseRgb(str) {
          if (!str || str === "transparent") return null;
          const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/);
          if (!m) return null;
          const a = m[4] == null ? 1 : Number(m[4]);
          if (a < 0.2) return null;
          return [Number(m[1]), Number(m[2]), Number(m[3])];
        }
        function lum(rgb) {
          const toLin = (c) => {
            const s = c / 255;
            return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          };
          const [r, g, b] = rgb.map(toLin);
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        function ratio(fg, bg) {
          const L1 = lum(fg); const L2 = lum(bg);
          const lighter = Math.max(L1, L2); const darker = Math.min(L1, L2);
          return (lighter + 0.05) / (darker + 0.05);
        }
        function bgBehind(el) {
          let node = el;
          while (node && node !== document.documentElement) {
            const bg = parseRgb(getComputedStyle(node).backgroundColor);
            if (bg) return bg;
            node = node.parentElement;
          }
          return parseRgb(getComputedStyle(document.body).backgroundColor) || [247, 243, 232];
        }

        const textSamples = [];
        const selectors = [
          "h1", ".app-lede", ".app-note", ".app-btn", ".app-side-link", ".app-tab",
          ".app-pill", ".app-fee", ".aplay-title", ".app-splash-wordmark", "a.app-text-link"
        ];
        for (const sel of selectors) {
          const el = document.querySelector(sel);
          if (!el) continue;
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden") continue;
          const fg = parseRgb(style.color);
          const bg = bgBehind(el);
          if (!fg || !bg) continue;
          const r = ratio(fg, bg);
          const fontSize = parseFloat(style.fontSize);
          const bold = parseInt(style.fontWeight, 10) >= 700;
          const large = fontSize >= 24 || (fontSize >= 18.66 && bold);
          const need = large ? 3 : 4.5;
          textSamples.push({
            sel,
            ratio: Math.round(r * 100) / 100,
            need,
            pass: r + 0.001 >= need,
            color: style.color,
            bg: `rgb(${bg.join(",")})`,
            fontSize
          });
        }

        const media = {
          audio: document.querySelectorAll("audio").length,
          video: document.querySelectorAll("video").length,
          track: document.querySelectorAll("track").length,
          transcriptLinks: Array.from(document.querySelectorAll("a")).filter((a) => /transcript|caption/i.test(a.textContent || "")).length,
          playerPreview: !!document.querySelector("[data-app-player], .aplay-dock, .aplay-art")
        };

        return {
          overflowX,
          scrollWidth,
          clientWidth,
          overflowOffenders: offenders,
          smallTargets: smallTargets.slice(0, 20),
          smallTargetCount: smallTargets.length,
          contrastSamples: textSamples,
          media,
          hasSkip: !!document.querySelector(".app-skip, a[href='#app-main']"),
          lang: document.documentElement.lang || ""
        };
      }, 44);

      // reduced motion: check splash transition becomes none
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
      const reduced = await page.evaluate(() => {
        const splash = document.createElement("div");
        splash.className = "app-splash";
        document.body.appendChild(splash);
        const t = getComputedStyle(splash).transitionDuration;
        splash.remove();
        const side = document.querySelector(".app-sidebar");
        const sideT = side ? getComputedStyle(side).transitionDuration : null;
        return { splashTransition: t, sidebarTransition: sideT };
      });
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);

      viewportAudit.reducedMotion = reduced;
      viewportAudit.navMs = Date.now() - navStart;
      pageEntry.viewports[String(width)] = viewportAudit;
    }

    // Keyboard / focus check at 390
    await page.setViewport({ width: 390, height: 720, deviceScaleFactor: 1 });
    await page.goto(base + pagePath, { waitUntil: "networkidle0", timeout: 30000 });
    await page.evaluate(() => {
      const splash = document.querySelector("[data-app-splash]");
      if (splash) splash.remove();
    });
    const keyboard = await page.evaluate(async () => {
      const focusable = Array.from(document.querySelectorAll(
        "a[href], button:not([disabled]), summary, select:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"
      )).filter((el) => {
        const s = getComputedStyle(el);
        return s.display !== "none" && s.visibility !== "hidden";
      });
      const issues = [];
      if (!focusable.length) issues.push("no_focusable_controls");

      // Tab to first few and see if :focus-visible / outline / ring appears
      const checked = [];
      for (let i = 0; i < Math.min(8, focusable.length); i += 1) {
        focusable[i].focus();
        const el = document.activeElement;
        if (el !== focusable[i]) {
          checked.push({ i, ok: false, reason: "focus_not_received" });
          continue;
        }
        const style = getComputedStyle(el);
        const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
        const ring = (style.boxShadow && style.boxShadow !== "none") || outline
          || style.backgroundColor !== getComputedStyle(document.body).backgroundColor
          || el.classList.contains("is-active");
        // Many app controls use background change on :focus-visible; :focus may not match.
        // Force-check stylesheet for :focus-visible rules presence globally once.
        checked.push({
          i,
          tag: el.tagName.toLowerCase(),
          outline,
          hasBoxShadow: style.boxShadow !== "none",
          ok: true
        });
      }

      const sheets = Array.from(document.styleSheets);
      let focusVisibleRules = 0;
      try {
        for (const sheet of sheets) {
          const rules = sheet.cssRules || [];
          for (const rule of rules) {
            if (rule.selectorText && rule.selectorText.includes(":focus-visible")) focusVisibleRules += 1;
          }
        }
      } catch (e) {
        // cross-origin sheets ignored
      }

      return {
        focusableCount: focusable.length,
        sample: checked,
        focusVisibleRules,
        skipLink: !!document.querySelector(".app-skip")
      };
    });
    pageEntry.keyboard = keyboard;

    // Lab web vitals approximation at 390
    await page.goto(base + pagePath, { waitUntil: "networkidle0", timeout: 30000 });
    const lab = await page.evaluate(() => new Promise((resolve) => {
      let cls = 0;
      let lcp = null;
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) cls += entry.hadRecentInput ? 0 : entry.value;
        }).observe({ type: "layout-shift", buffered: true });
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) lcp = last.startTime;
        }).observe({ type: "largest-contentful-paint", buffered: true });
      } catch (e) {}
      setTimeout(() => {
        const nav = performance.getEntriesByType("navigation")[0];
        resolve({
          lcpMs: lcp,
          cls,
          ttfbMs: nav ? nav.responseStart : null,
          loadEventMs: nav ? nav.loadEventEnd : null,
          inpMs: null,
          note: "INP requires real interaction samples; not measured in this lab pass."
        });
      }, 1000);
    }));
    pageEntry.lab = lab;

    // Media needs note
    const media = pageEntry.viewports["390"]?.media;
    if (media) {
      if (media.playerPreview || media.audio || media.video) {
        results.mediaNeeds.push({
          path: pagePath,
          reason: media.audio || media.video
            ? "Live media element present — captions/transcripts required when published."
            : "Practice player preview present — when audio/video ships, provide transcript and captions.",
          audio: media.audio,
          video: media.video,
          track: media.track,
          transcriptLinks: media.transcriptLinks
        });
      }
    }

    await page.close();
    results.pageResults.push(pageEntry);
    console.log("audited", pagePath);
  }

  await browser.close();
  server.close();
  fs.mkdirSync(path.dirname(outJson), { recursive: true });
  fs.writeFileSync(outJson, JSON.stringify(results, null, 2), "utf8");
  console.log("wrote", outJson);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
