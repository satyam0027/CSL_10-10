/**
 * Content access rules: open practices, gated features, data-driven levels.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { access, catalog } = require("../api/_lib/access.js");
const AuthReturn = require("../js/auth-return.js");

describe("content catalogue — first 10 public practices", () => {
  test("lists the ten practices in the required order", () => {
    const titles = catalog.PRACTICES.map((p) => `${p.title} ${p.minutes}`);
    assert.deepEqual(titles, [
      "Yoga Nidra 30",
      "Deep Sleep Meditation 30",
      "Sleep Body Scan 20",
      "Nervous System Reset 20",
      "Grounding 15",
      "Progressive Muscle Relaxation 20",
      "Emotional Release 25",
      "Overthinking Reset 20",
      "Inner Silence Meditation 20",
      "Mental Clarity 20"
    ]);
  });

  test("first ten practices are open, not playable from the static catalogue, and live under /guided-practices/", () => {
    catalog.PRACTICES.forEach((practice) => {
      assert.equal(practice.access_level, "open");
      assert.equal(catalog.isPlayable(practice), false);
      assert.equal(catalog.publicPath(practice), `/guided-practices/${practice.slug}/`);
    });
  });
});

describe("access(member, content)", () => {
  test("open published playable practice is allowed anonymously", () => {
    const decision = access(null, {
      id: "practice:demo",
      access_level: "open",
      published: true,
      verified: true,
      media_url: "/media/demo.mp3"
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.reason, "open");
  });

  test("open but unpublished practice is coming_soon for audio access", () => {
    const decision = access(null, catalog.getById("practice:yoga-nidra"));
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, "coming_soon");
  });

  test("save / history / resume / full library require free member", () => {
    for (const id of [
      "feature:save_practice",
      "feature:practice_history",
      "feature:resume_practice",
      "library:full"
    ]) {
      const anon = access(null, id);
      assert.equal(anon.allowed, false, id);
      assert.equal(anon.reason, "registration_required", id);
      const member = access({ id: "u1", status: "active" }, id);
      assert.equal(member.allowed, true, id);
      assert.equal(member.reason, "free_member", id);
    }
  });

  test("moving a practice between levels is a data change", () => {
    const paid = access(
      { id: "u1", status: "active", entitlements: [] },
      { id: "practice:x", access_level: "paid_product", product_sku: "practice-x" }
    );
    assert.equal(paid.allowed, false);
    assert.equal(paid.reason, "paid_product_required");
    const owned = access(
      { id: "u1", status: "active", entitlements: ["practice-x"] },
      { id: "practice:x", access_level: "paid_product", product_sku: "practice-x" }
    );
    assert.equal(owned.allowed, true);
  });

  test("daily_member checks membership entitlement", () => {
    const denied = access({ id: "u1", status: "active" }, {
      id: "practice:premium",
      access_level: "daily_member"
    });
    assert.equal(denied.allowed, false);
    const allowed = access(
      { id: "u1", status: "active", membership: "daily" },
      { id: "practice:premium", access_level: "daily_member" }
    );
    assert.equal(allowed.allowed, true);
  });
});

describe("public practice pages and return paths", () => {
  test("old /practices/<slug>/ pages are redirect stubs to /guided-practices/<slug>/ without a player", () => {
    catalog.PRACTICES.forEach((practice) => {
      const file = path.join(root, "practices", practice.slug, "index.html");
      assert.ok(fs.existsSync(file), file);
      const html = fs.readFileSync(file, "utf8");
      const target = `/guided-practices/${practice.slug}/`;
      assert.ok(html.includes(`content="0;url=${target}"`), file);
      assert.ok(html.includes(`href="https://curesoullife.org/guided-practices/${practice.slug}"`), file);
      assert.ok(html.includes(`location.replace("${target}"`), file);
      assert.doesNotMatch(html, /<audio\b/i);
      assert.doesNotMatch(html, /autoplay/i);
      assert.doesNotMatch(html, /GTM-WL45HBQ3/);
    });
  });

  test("vercel.json keeps /practices/<slug> as permanent redirects to /guided-practices/<slug>", () => {
    const config = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const redirects = config.redirects || [];
    for (const [source, destination] of [
      ["/practices/:slug", "/guided-practices/:slug"],
      ["/practices/:slug/", "/guided-practices/:slug/"]
    ]) {
      const rule = redirects.find((r) => r.source === source);
      assert.ok(rule, source);
      assert.equal(rule.destination, destination);
      assert.equal(rule.permanent, true);
    }
  });

  test("practice return paths are allow-listed", () => {
    assert.equal(
      AuthReturn.sanitizeReturnPath("/practices/yoga-nidra/"),
      "/practices/yoga-nidra/"
    );
  });

  test("gated CTA copy is exact", () => {
    const src = fs.readFileSync(path.join(root, "js/practice-gate.js"), "utf8");
    assert.match(src, /Make this space your own\./);
    assert.match(src, /Save your favourite practices and join the full library\./);
    assert.match(src, /Create Your Free Account/);
    assert.match(src, /No payment required\./);
  });
});

describe("Life Reset Check-in entry hand-over", () => {
  test("entry page has consent, no-store promises, hand-over, no GTM", () => {
    const html = fs.readFileSync(
      path.join(root, "programs/life-reset-check-in/index.html"),
      "utf8"
    );
    assert.match(html, /33 questions/i);
    assert.match(html, /assessment_processing_consent|assessment processing/i);
    assert.match(html, /Want to keep your result\?/);
    assert.match(html, /Free Registration/);
    assert.match(html, /₹299/);
    assert.match(html, /never saved|not stored|not written to storage/i);
    assert.match(html, /local storage/i);
    assert.doesNotMatch(html, /GTM-WL45HBQ3/);
    assert.doesNotMatch(html, /googletagmanager|hotjar|fullstory|clarity\.ms/i);
  });
});

describe("no first-visit registration popup", () => {
  test("practice gate stays hidden until an action", () => {
    const src = fs.readFileSync(path.join(root, "js/practice-gate.js"), "utf8");
    assert.match(src, /Never auto-open on first visit/);
    assert.match(src, /hidePanel\(panel\)/);
  });

  test("app install remains non-first-visit", () => {
    const src = fs.readFileSync(path.join(root, "app/js/app.js"), "utf8");
    assert.match(src, /no first-visit popup/i);
  });
});
