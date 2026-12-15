import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  buildEntryCards,
  resolveCta
} = require("../../api/_lib/entry-cards.js");
const {
  buildHomeDashboard,
  applySectionToggles
} = require("../../api/_lib/dashboard-home.js");
const { createAdminSettingsService } = require("../../api/_lib/admin-settings-service.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");

test("CTA: owned is Continue; enquiry; coming soon; never Buy", () => {
  assert.equal(resolveCta({ status: "available", owned: true, href: "/a" }).label, "Continue");
  assert.equal(resolveCta({ status: "enquiry", owned: false, href: "/a", enquiry_href: "/c" }).label, "Enquiry");
  assert.equal(resolveCta({ status: "coming_soon", owned: false, href: "/a" }).enabled, false);
  assert.equal(resolveCta({ status: "available", owned: false, href: "/a" }).label, "Open");
  const cards = buildEntryCards(
    [
      { module_key: "academy", status: "available", label: "Academy" },
      { module_key: "daily", status: "available", label: "Daily" },
      { module_key: "mentorship", status: "enquiry", label: "Mentorship" }
    ],
    { has_course: true, is_daily_member: false, has_mentorship: false, has_program: false }
  );
  const academy = cards.find((c) => c.module_key === "academy");
  const daily = cards.find((c) => c.module_key === "daily");
  const mentorship = cards.find((c) => c.module_key === "mentorship");
  assert.equal(academy.cta.label, "Continue");
  assert.equal(daily.cta.label, "Open");
  assert.equal(mentorship.cta.label, "Enquiry");
  cards.forEach(function (card) {
    assert.equal(card.price, undefined);
    assert.equal(card.fee, undefined);
    assert.notEqual(card.cta.label, "Buy");
  });
});

test("section toggles hide disabled keys but keep welcome", () => {
  const order = applySectionToggles(
    ["welcome", "today_practice", "entry_cards", "recommended"],
    [
      { section_key: "today_practice", is_enabled: false },
      { section_key: "welcome", is_enabled: false }
    ]
  );
  assert.deepEqual(order, ["welcome", "entry_cards", "recommended"]);
});

test("home includes entry_cards without prices", async () => {
  const store = createMemoryAuthStore();
  await store.upsertModuleStatus({
    module_key: "checkin",
    status: "coming_soon",
    label: "Life Reset Check-in"
  });
  await store.upsertModuleStatus({
    module_key: "daily",
    status: "available",
    label: "CureSoulLife Daily"
  });
  const home = await buildHomeDashboard(store, { signed_in: false });
  assert.ok(home.sections.entry_cards);
  assert.ok(home.sections.entry_cards.cards.length >= 6);
  assert.ok(!("checkin" in home.sections) || home.sections.checkin == null);
  assert.ok(!("daily_membership" in home.sections) || home.sections.daily_membership == null);
  const cards = home.sections.entry_cards.cards;
  cards.forEach(function (card) {
    assert.equal(Object.prototype.hasOwnProperty.call(card, "price"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(card, "fee"), false);
    assert.notEqual(card.cta.label, "Buy");
  });
});

test("admin settings can set featured announcement section module and map", async () => {
  const store = createMemoryAuthStore();
  store._practices = new Map([
    [
      "p1",
      {
        id: "p1",
        slug: "morning-breath",
        title: "Morning Breath",
        publication_status: "published",
        is_published: true,
        sort_order: 1
      }
    ]
  ]);
  const service = createAdminSettingsService({ store: store });
  const today = new Date().toISOString().slice(0, 10);
  const featured = await service.setFeatured({
    schedule_date: today,
    practice_id: "p1",
    headline: "Quiet start"
  });
  assert.equal(featured.ok, true);

  const ann = await service.setAnnouncement({
    slug: "home-announcement",
    title: "Quiet note",
    body: "A calm update. No health claims.",
    is_published: true
  });
  assert.equal(ann.ok, true);

  const section = await service.setSection({
    section_key: "recommended",
    title: "Recommended for You",
    is_enabled: false
  });
  assert.equal(section.ok, true);
  assert.equal(section.body.section.is_enabled, false);

  const mod = await service.setModuleStatus({
    module_key: "academy",
    status: "available",
    label: "Academy & Courses"
  });
  assert.equal(mod.ok, true);

  const rec = await service.setRecommendation({
    map_key: "today_default",
    source_kind: "segment",
    source_value: "today_default",
    target_kind: "practice",
    target_ref: "morning-breath",
    weight: 100
  });
  assert.equal(rec.ok, true);

  const overview = await service.overview();
  assert.ok(overview.featured.length >= 1);
  assert.ok(overview.announcements.length >= 1);
});
