/**
 * Part 8 Step 3 member pages: they exist, stay noindex, carry the emergency
 * notice, and keep English/Hindi keys in step.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const PAGES = [
  "app/experts/index.html",
  "app/experts/book/index.html",
  "app/appointments/index.html",
  "app/appointments/detail/index.html"
];

describe("Part 8 Step 3 member pages", () => {
  test("pages exist, are noindex, and booking surfaces show the emergency notice", () => {
    for (const page of PAGES) {
      const html = read(page);
      assert.match(html, /<meta name="robots" content="noindex,nofollow">/, page);
      assert.match(html, /\/js\/member-booking\.js/, page);
      assert.equal(/<script(?![^>]*src=)/i.test(html), false, page + " has no inline script");
    }
    for (const page of ["app/experts/book/index.html", "app/appointments/detail/index.html", "app/appointments/index.html"]) {
      const html = read(page);
      assert.match(html, /not an emergency service/);
      assert.match(html, /112/);
    }
    assert.match(read("app/experts/book/index.html"), /data-book-confirm/);
    assert.match(read("app/experts/index.html"), /\/app\/appointments\/index\.html/);
    assert.match(read("app/account/index.html"), /\/app\/appointments\/index\.html/);
    assert.match(read("app/experts/index.html"), /data-experts-soon/);
  });

  test("vercel keeps the new member pages no-store and noindex, with no new rewrite", () => {
    const vercel = JSON.parse(read("vercel.json"));
    const rule = (vercel.headers || []).find((h) => String(h.source).includes("experts|appointments"));
    assert.ok(rule, "no-store rule covers experts and appointments");
    assert.equal(JSON.stringify(rule.headers).includes("no-store"), true);
    assert.equal(JSON.stringify(rule.headers).includes("noindex"), true);
    const rewrites = JSON.stringify(vercel.rewrites || []);
    assert.equal(rewrites.includes("/app/experts/book"), false);
    assert.equal(rewrites.includes("/app/appointments"), false);
    assert.equal("buildCommand" in vercel, false);
  });

  test("English and Hindi appointment keys match and every new string is listed for review", () => {
    const en = JSON.parse(read("app/i18n/en.json"));
    const hi = JSON.parse(read("app/i18n/hi.json"));
    const review = read("app/i18n/HI-REVIEW.md");
    const keys = Object.keys(en).filter((k) => k.startsWith("appointments."));
    assert.ok(keys.length >= 40);
    for (const key of keys) {
      assert.equal(typeof hi[key], "string", key);
      assert.ok(hi[key].length > 0, key);
      assert.ok(review.includes("| " + key + " |"), "HI-REVIEW " + key);
    }
    for (const key of Object.keys(hi).filter((k) => k.startsWith("appointments."))) {
      assert.equal(typeof en[key], "string", key);
    }
    assert.equal(en["appointments.emergency"].includes("112"), true);
    assert.equal(hi["appointments.emergency"].includes("112"), true);
    assert.match(review, /DRAFT COPY/);
  });

  test("the booking script writes text only and sends no appointment id to analytics", () => {
    const src = read("js/member-booking.js");
    assert.equal(src.includes("innerHTML"), false);
    assert.equal(/gtag\(|facebook|fbq\(|pixel/i.test(src), false);
    assert.match(src, /textContent/);
  });
});
