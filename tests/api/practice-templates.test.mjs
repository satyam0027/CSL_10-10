"use strict";

/**
 * Part 6 Step 10 Piece 4 — Yoga / Ayurveda template extras.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createAdminPracticesService } = require("../../api/_lib/admin-practices-service.js");
const { createPracticeLandingService } = require("../../api/_lib/practice-landing-service.js");
const { renderPublishedLanding } = require("../../api/_lib/practice-landing-html.js");
const templates = require("../../api/_lib/practice-template-fields.js");
const { resetRuntimeForTests, SESSION_COOKIE } = require("../../api/_lib/runtime.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const { createRefreshLimiters } = require("../../api/_lib/practice-play-service.js");
const memberRouter = require("../../api/member/[...path].js");

function actor(id) {
  return { user: { id: id }, roles: ["staff"], mfa_ok: true };
}

describe("practice templates", () => {
  test("allow-list strips unknown metadata and clips lengths", () => {
    const merged = templates.mergeTemplateMetadata(
      { tags: ["rest"], content_type: "audio", secret: "nope", instructor: "old" },
      {
        template: "yoga",
        instructor: "A".repeat(140),
        equipment: "B".repeat(320),
        modifications: "C".repeat(1100),
        evidence_note: "should drop",
        extra: "drop"
      }
    );
    assert.equal(merged.template, "yoga");
    assert.equal(merged.instructor.length, 120);
    assert.equal(merged.equipment.length, 300);
    assert.equal(merged.modifications.length, 1000);
    assert.equal(merged.evidence_note, undefined);
    assert.equal(merged.secret, undefined);
    assert.equal(merged.extra, undefined);
    assert.deepEqual(merged.tags, ["rest"]);
  });

  test("yoga and ayurveda need precautions before review", async () => {
    const store = createMemoryAuthStore();
    const service = createAdminPracticesService({ store });
    const staff = actor("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    const created = await service.createPractice(staff, {
      title: "Yoga Draft",
      slug: "yoga-draft",
      template: "yoga",
      instructor: "Typed credit",
      precautions: "",
      language: "en"
    });
    assert.equal(created.ok, true);
    const id = created.body.practice.id;
    await store.upsertPracticeMedia({
      practice_id: id,
      streaming_file_key: "practices/" + id + "/v1/a.mp3",
      content_version: 1
    });
    const blocked = await service.submitForReview(staff, id);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.body.error, "precautions_required");

    await service.updatePractice(staff, id, {
      title: "Yoga Draft",
      template: "yoga",
      precautions: "Stop if a joint hurts."
    });
    const submitted = await service.submitForReview(staff, id);
    assert.equal(submitted.ok, true, submitted.body && submitted.body.message);
  });

  test("saving a practice keeps catalogue metadata keys", async () => {
    const store = createMemoryAuthStore();
    const service = createAdminPracticesService({ store });
    const staff = actor("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    const created = await store.createPractice({
      slug: "seeded-keep",
      title: "Seeded Keep",
      language: "en",
      metadata: {
        seed: "part06_step3",
        synthetic: true,
        catalog_id: "practice:yoga-nidra",
        catalog_category: "Rest & Sleep",
        catalog_minutes: 30,
        tags: ["rest"],
        content_type: "audio",
        description: "A short note",
        product_sku: "practice-keep",
        content_tags: ["sleep"],
        secret: "drop-me"
      }
    });
    const saved = await service.updatePractice(staff, created.id, {
      title: "Seeded Keep Updated"
    });
    assert.equal(saved.ok, true, saved.body && saved.body.message);
    const row = await store.getPracticeById(created.id);
    assert.equal(row.metadata.seed, "part06_step3");
    assert.equal(row.metadata.synthetic, true);
    assert.equal(row.metadata.catalog_id, "practice:yoga-nidra");
    assert.equal(row.metadata.catalog_category, "Rest & Sleep");
    assert.equal(row.metadata.catalog_minutes, 30);
    assert.deepEqual(row.metadata.tags, ["rest"]);
    assert.equal(row.metadata.content_type, "audio");
    assert.equal(row.metadata.description, "A short note");
    assert.equal(row.metadata.product_sku, "practice-keep");
    assert.deepEqual(row.metadata.content_tags, ["sleep"]);
    assert.equal(row.metadata.secret, undefined);
  });

  test("publish refuses yoga or ayurveda with empty precautions", async () => {
    const store = createMemoryAuthStore();
    const service = createAdminPracticesService({ store });
    const staff = actor("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    const created = await service.createPractice(staff, {
      title: "Yoga Publish Gate",
      slug: "yoga-publish-gate",
      template: "yoga",
      precautions: "Stop if a joint hurts.",
      language: "en"
    });
    assert.equal(created.ok, true, created.body && created.body.message);
    const id = created.body.practice.id;
    await store.upsertPracticeMedia({
      practice_id: id,
      streaming_file_key: "practices/" + id + "/v1/a.mp3",
      content_version: 1,
      rights_confirmed: true,
      approved_by: staff.user.id
    });
    const submitted = await service.submitForReview(staff, id);
    assert.equal(submitted.ok, true, submitted.body && submitted.body.message);
    const reviewed = await service.recordReview(staff, id, {
      rights_confirmed: true,
      rights_note: "ok"
    });
    assert.equal(reviewed.ok, true, reviewed.body && reviewed.body.message);

    const cleared = await service.updatePractice(staff, id, {
      title: "Yoga Publish Gate",
      template: "yoga",
      precautions: ""
    });
    assert.equal(cleared.ok, true, cleared.body && cleared.body.message);

    const blocked = await service.publish(staff, id);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.body.error, "publish_blocked");
    assert.match(blocked.body.message, /precautions/i);
    assert.ok(blocked.body.missing.indexOf("precautions") !== -1);

    await service.updatePractice(staff, id, {
      title: "Yoga Publish Gate",
      template: "yoga",
      precautions: "Stop if a joint hurts."
    });
    const published = await service.publish(staff, id);
    assert.equal(published.ok, true, JSON.stringify(published.body));
  });

  test("play and landing expose only the template fields that belong", async () => {
    const store = createMemoryAuthStore();
    const practice = await store.createPractice({
      slug: "chair-ease",
      title: "Chair Ease",
      summary: "A seated practice.",
      duration_seconds: 90,
      access_level: "open",
      language: "en",
      publication_status: "published",
      is_published: true,
      precautions: "Stop if you feel pain.",
      metadata: {
        template: "yoga",
        instructor: "Typed credit",
        equipment: "Chair",
        modifications: "Stay seated",
        evidence_note: "should not show",
        secret: "nope"
      }
    });
    await store.upsertPracticeMedia({
      practice_id: practice.id,
      streaming_file_key: "practices/" + practice.id + "/v1/a.mp3",
      content_version: 1,
      rights_confirmed: true
    });

    const landing = createPracticeLandingService(store);
    const resolved = await landing.resolveLanding("chair-ease");
    assert.equal(resolved.kind, "published");
    assert.equal(resolved.practice.template, "yoga");
    assert.equal(resolved.practice.instructor, "Typed credit");
    assert.equal(resolved.practice.evidence_note, undefined);
    const html = renderPublishedLanding("https://curesoullife.org", {
      ...resolved.practice,
      instructor: '<script>alert(1)</script>'
    });
    assert.match(html, /Typed credit|&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.match(html, /Chair/);
    assert.match(html, /Stay seated/);
  });

  test("ayurveda landing shows the fixed education line and escaped note", async () => {
    const store = createMemoryAuthStore();
    await store.createPractice({
      slug: "morning-dinacharya",
      title: "Morning Dinacharya",
      summary: "Education.",
      category: "Dinacharya",
      duration_seconds: 60,
      language: "en",
      publication_status: "published",
      is_published: true,
      precautions: "This is education only.",
      metadata: {
        template: "ayurveda",
        evidence_note: "Belief and evidence can differ.",
        instructor: "should not show"
      }
    });
    const landing = createPracticeLandingService(store);
    const resolved = await landing.resolveLanding("morning-dinacharya");
    const html = renderPublishedLanding("https://curesoullife.org", resolved.practice);
    assert.match(html, /Education only\. Not treatment or a personal plan\./);
    assert.match(html, /Belief and evidence can differ\./);
    assert.doesNotMatch(html, /should not show/);
  });

  test("player paints template fields with textContent", () => {
    const src = fs.readFileSync(path.join(root, "js/practice-player.js"), "utf8");
    assert.match(src, /function paintTemplateFields/);
    assert.match(src, /el\.textContent = text/);
    assert.doesNotMatch(src, /data-player-instructor[\s\S]{0,80}innerHTML/);
    const html = fs.readFileSync(path.join(root, "app/practices/player/index.html"), "utf8");
    assert.match(html, /data-player-template/);
    assert.match(html, /Education only\. Not treatment or a personal plan\./);
  });
});

describe("practice template play route", () => {
  let store;
  let token;
  const UA = "Mozilla/5.0 TemplatePlayTest";
  const DEVICE = "d_templateplay01";
  const env = {
    otpPepper: "template-play-pepper",
    sessionSecret: "template-play-session",
    csrfSecret: "template-play-csrf",
    sessionDays: 30,
    staffSessionHours: 8,
    cookieSecure: false,
    deliveryMode: "stub_ok",
    isProduction: false,
    emailConfirmRequired: false,
    minPasswordLength: 8
  };

  beforeEach(async () => {
    store = createMemoryAuthStore();
    const practice = await store.createPractice({
      slug: "chair-ease",
      title: "Chair Ease",
      duration_seconds: 90,
      access_level: "open",
      language: "en",
      publication_status: "published",
      is_published: true,
      precautions: "Stop if you feel pain.",
      metadata: {
        template: "yoga",
        instructor: "Typed credit",
        equipment: "Chair",
        modifications: "Stay seated"
      }
    });
    await store.upsertPracticeMedia({
      practice_id: practice.id,
      streaming_file_key: "practices/" + practice.id + "/v1/a.mp3",
      content_version: 1
    });
    let lastCode = "";
    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      playRefreshLimiters: createRefreshLimiters(),
      createPracticeSignedUrl: async (_key, seconds) => ({
        url: "https://example.test/listen/1",
        expires_in: seconds
      }),
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      },
      randomDigits: () => "424242"
    });
    const auth = require("../../api/_lib/runtime.js").getRuntime().auth;
    const start = await auth.requestCode({
      email: "member.template@curesoullife.test",
      intent: "register",
      ip: "1.1.1.1"
    });
    await auth.verifyCode({
      email: "member.template@curesoullife.test",
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: "Member",
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    const login = await auth.requestCode({
      email: "member.template@curesoullife.test",
      intent: "login",
      ip: "1.1.1.1"
    });
    const verified = await auth.verifyCode({
      email: "member.template@curesoullife.test",
      intent: "login",
      code: lastCode,
      challenge_id: login.body.challenge_id,
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    token = verified.sessionToken;
  });

  test("practice-play returns yoga fields and hides unused extras", async () => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v;
      },
      end(body) {
        this.body = body;
      }
    };
    await memberRouter(
      {
        method: "GET",
        url: "/api/member/practice-play?slug=chair-ease",
        query: { path: ["practice-play"], slug: "chair-ease" },
        headers: {
          cookie: SESSION_COOKIE + "=" + token,
          "user-agent": UA,
          "x-csl-device-id": DEVICE
        }
      },
      res
    );
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.template, "yoga");
    assert.equal(body.instructor, "Typed credit");
    assert.equal(body.equipment, "Chair");
    assert.equal(body.modifications, "Stay seated");
    assert.equal(body.evidence_note, undefined);
    assert.equal(body.streaming_file_key, undefined);
  });
});
