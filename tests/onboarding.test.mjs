/**
 * Rule-based onboarding suggestions + skippable complete/skip API behaviour.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";

const require = createRequire(import.meta.url);
const Suggestions = require("../js/onboarding-suggestions.js");
const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { createOnboardingService } = require("../api/_lib/onboarding-service.js");
const lists = require("../js/onboarding-lists.json");

describe("onboarding suggestion rules", () => {
  test("exposes the required interest labels", () => {
    const labels = Suggestions.INTERESTS.map((i) => i.label);
    for (const needed of [
      "Better Sleep",
      "Mental Clarity",
      "Stress Management",
      "Physical Fitness",
      "Emotional Balance",
      "Yoga & Ayurveda",
      "Relationships",
      "Purpose & Growth"
    ]) {
      assert.ok(labels.includes(needed), needed);
    }
  });

  test("Better Sleep maps to Yoga Nidra and Sleep Body Scan as Coming Soon", () => {
    const items = Suggestions.suggestForInterests(["better_sleep"]);
    const titles = items.map((i) => i.title);
    assert.ok(titles.includes("Yoga Nidra"));
    assert.ok(titles.includes("Sleep Body Scan"));
    items.forEach((item) => {
      assert.equal(item.published, false);
      assert.equal(item.status_label, "Coming Soon");
    });
  });

  test("Clarity maps to Inner Silence and Mental Clarity Practice", () => {
    const titles = Suggestions.suggestForInterests(["mental_clarity"]).map((i) => i.title);
    assert.ok(titles.includes("Inner Silence"));
    assert.ok(titles.includes("Mental Clarity Practice"));
  });

  test("Fitness maps to Beginner Yoga and Daily Movement", () => {
    const titles = Suggestions.suggestForInterests(["physical_fitness"]).map((i) => i.title);
    assert.ok(titles.includes("Beginner Yoga"));
    assert.ok(titles.includes("Daily Movement"));
  });

  test("Emotional Balance maps to reflection and learning modules", () => {
    const titles = Suggestions.suggestForInterests(["emotional_balance"]).map((i) => i.title);
    assert.ok(titles.includes("Reflection modules"));
    assert.ok(titles.includes("Learning modules"));
  });

  test("Yoga & Ayurveda maps to lifestyle library and expert guidance", () => {
    const titles = Suggestions.suggestForInterests(["yoga_ayurveda"]).map((i) => i.title);
    assert.ok(titles.includes("Lifestyle library"));
    assert.ok(titles.includes("Expert guidance"));
  });

  test("disclaimer forbids diagnosis/treatment framing", () => {
    assert.match(Suggestions.DISCLAIMER, /not a diagnosis/i);
    assert.match(Suggestions.DISCLAIMER, /treatment plan/i);
    assert.doesNotMatch(Suggestions.DISCLAIMER, /\bAI\b/);
  });

  test("country and timezone lists are full", () => {
    assert.ok(lists.countries.length >= 200);
    assert.ok(lists.timezones.length >= 400);
    assert.ok(lists.countries.some((c) => c.code === "IN"));
    assert.ok(
      lists.timezones.includes("Asia/Kolkata") || lists.timezones.includes("Asia/Calcutta")
    );
  });
});

describe("onboarding skip and confirm persistence", () => {
  test("skip marks onboarding done without saving interests", async () => {
    const store = createMemoryAuthStore();
    const created = await store.createUserWithProfileAndContact({
      email: "ob1@example.com",
      display_name: "Ob One"
    });
    const service = createOnboardingService({ store });
    const before = await service.getStatus(created.user.id);
    assert.equal(before.needs_onboarding, true);

    const skipped = await service.skip(created.user.id);
    assert.equal(skipped.ok, true);
    const after = await service.getStatus(created.user.id);
    assert.equal(after.needs_onboarding, false);
    assert.equal(after.status, "skipped");
    assert.deepEqual(after.interests, []);
  });

  test("complete saves only confirmed prefs and interests", async () => {
    const store = createMemoryAuthStore();
    const created = await store.createUserWithProfileAndContact({
      email: "ob2@example.com",
      display_name: "Ob Two"
    });
    const service = createOnboardingService({ store });
    const result = await service.complete(created.user.id, {
      interests: ["better_sleep", "yoga_ayurveda", "not_a_real_interest"],
      preferences: {
        locale: "hi",
        country_code: "IN",
        timezone: "Asia/Kolkata",
        city: "Pune"
      }
    });
    assert.equal(result.ok, true);
    const profile = await store.findProfileByUserId(created.user.id);
    assert.equal(profile.locale, "hi");
    assert.equal(profile.country_code, "IN");
    assert.equal(profile.timezone, "Asia/Kolkata");
    assert.equal(profile.city, "Pune");
    const status = await service.getStatus(created.user.id);
    assert.deepEqual(status.interests, ["better_sleep", "yoga_ayurveda"]);
    assert.equal(status.needs_onboarding, false);
  });

  test("complete rejects invalid timezone and does not invent prefs", async () => {
    const store = createMemoryAuthStore();
    const created = await store.createUserWithProfileAndContact({
      email: "ob3@example.com"
    });
    const service = createOnboardingService({ store });
    const result = await service.complete(created.user.id, {
      interests: [],
      preferences: { timezone: "Not/AZone" }
    });
    assert.equal(result.ok, false);
    assert.equal(result.body.error, "validation");
    const profile = await store.findProfileByUserId(created.user.id);
    assert.equal(profile.timezone, null);
  });
});
