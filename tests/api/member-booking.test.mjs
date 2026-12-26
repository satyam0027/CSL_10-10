/**
 * Part 8 Step 3 — member experts, slots, free booking and My Appointments
 * through the real member catch-all (session, CSRF, memory store).
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { httpHarness } from "../helpers/admin-http.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function key(label) {
  return ("bk-" + label + "-000000000000").replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 40);
}

function bookBody(serviceId, startsAt, requestKey, extra) {
  return Object.assign(
    {
      action: "book",
      service_id: serviceId,
      starts_at: startsAt,
      request_key: requestKey,
      member_timezone: "Asia/Kolkata",
      consents: { booking_terms: true, emergency_notice: true },
      intake: {
        preferred_language: "en",
        purpose: "A short purpose",
        experience_level: "beginner",
        safety_flags: ["prefer_to_discuss"]
      }
    },
    extra || {}
  );
}

async function seedWorld(h, opts) {
  const o = opts || {};
  const admin = h.store.expertsAdmin();
  const expertUser = await h.user(o.expertEmail || "zz-expert.book@curesoullife.test");
  const verifier = crypto.randomUUID();
  const expert = await admin.insertExpert({
    user_id: expertUser.id,
    slug: o.slug || "zz-yoga-expert",
    display_name: o.name || "zz Yoga Expert (TEST)",
    professional_title: "Yoga teacher",
    languages: ["en", "hi"],
    categories: ["yoga"],
    timezone: "Asia/Kolkata",
    status: "active",
    is_test: o.isTest !== false,
    verified_by: verifier,
    verified_at: new Date().toISOString(),
    is_registered_practitioner: false
  });
  await admin.insertCredential({
    expert_id: expert.id,
    credential_kind: "qualification",
    title: "zz qualification (TEST)",
    verification_status: "verified",
    verified_by: verifier,
    verified_at: new Date().toISOString()
  });
  const service = await admin.insertService({
    expert_id: expert.id,
    service_code: o.serviceCode || "zz-yoga-free",
    category: "yoga",
    service_kind: "wellness",
    title: "zz Free yoga session (TEST)",
    summary: "Test only",
    duration_minutes: 30,
    buffer_minutes: 10,
    is_free: true,
    is_active: true
  });
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    await admin.insertRule({
      expert_id: expert.id,
      weekday,
      start_local: "07:30",
      end_local: "22:00",
      timezone: "Asia/Kolkata",
      slot_kind: "any",
      is_active: true
    });
  }
  return { expert, service, expertUser, verifier, admin };
}

function expertsGet(h, token, query) {
  const q = Object.assign({ path: ["experts"] }, query || {});
  const search = new URLSearchParams(
    Object.entries(q)
      .filter(([k]) => k !== "path")
      .map(([k, v]) => [k, String(v)])
  ).toString();
  return h.call({
    method: "GET",
    token,
    router: "member",
    url: "/api/member/experts" + (search ? "?" + search : ""),
    query: q
  });
}

function appointmentsGet(h, token, query) {
  const q = Object.assign({ path: ["appointments"] }, query || {});
  const search = q.id ? "?id=" + encodeURIComponent(q.id) : "";
  return h.call({
    method: "GET",
    token,
    router: "member",
    url: "/api/member/appointments" + search,
    query: q
  });
}

function appointmentsBook(h, token, body, extra) {
  return h.call(
    Object.assign(
      {
        method: "POST",
        token,
        router: "member",
        url: "/api/member/appointments",
        query: { path: ["appointments"] },
        body
      },
      extra || {}
    )
  );
}

async function firstSlot(h, token, serviceId) {
  const slots = await expertsGet(h, token, { view: "slots", service: serviceId, tz: "Asia/Kolkata" });
  assert.equal(slots.status, 200, JSON.stringify(slots.body));
  assert.ok(slots.body.slots.length > 0, "at least one free slot");
  return slots.body.slots[0];
}

describe("Part 8 Step 3 member booking API", () => {
  test("unsigned visitors are refused; test experts stay hidden unless APP_ENV=test", async () => {
    const hidden = await httpHarness();
    await seedWorld(hidden);
    const visitor = await hidden.call({
      method: "GET",
      router: "member",
      url: "/api/member/experts",
      query: { path: ["experts"] }
    });
    assert.equal(visitor.status, 401);

    const member = await hidden.user("zz-member.hide@curesoullife.test");
    const listed = await expertsGet(hidden, member.token, {});
    assert.equal(listed.status, 200);
    assert.equal(listed.body.coming_soon, true);
    assert.deepEqual(listed.body.experts, []);

    const shown = await httpHarness({ appEnv: "test" });
    await seedWorld(shown, { expertEmail: "zz-expert.show@curesoullife.test" });
    const viewer = await shown.user("zz-member.show@curesoullife.test");
    const open = await expertsGet(shown, viewer.token, {});
    assert.equal(open.body.coming_soon, false);
    assert.equal(open.body.experts.length, 1);
    assert.equal(open.body.experts[0].display_name, "zz Yoga Expert (TEST)");
    assert.equal(open.body.experts[0].services[0].is_free, true);
    assert.equal(open.body.experts[0].services[0].bookable, true);
    assert.equal(JSON.stringify(open.body).includes("member_user_id"), false);
  });

  test("paid services show no price until the fee is approved, and medical stays hidden", async () => {
    const h = await httpHarness({ appEnv: "test" });
    const world = await seedWorld(h);
    const entityId = crypto.randomUUID();
    h.store._legalEntities = new Map([
      [entityId, { id: entityId, code: "zz-test-entity", legal_name: "zz Test Entity (TEST)", is_active: true }]
    ]);
    const unpaid = await world.admin.insertService({
      expert_id: world.expert.id,
      service_code: "zz-yoga-paid-draft",
      category: "yoga",
      title: "zz Paid yoga draft (TEST)",
      duration_minutes: 30,
      buffer_minutes: 0,
      is_free: false,
      fee_paise: 49900,
      fee_approved: false,
      is_active: false
    });
    await world.admin.updateService(unpaid.id, {
      is_active: true,
      fee_approved: true,
      legal_entity_id: entityId,
      fee_approved_at: new Date().toISOString()
    });
    const member = await h.user("zz-member.paid@curesoullife.test");
    const listed = await expertsGet(h, member.token, {});
    const paid = listed.body.experts[0].services.find((s) => s.id === unpaid.id);
    assert.equal(paid.bookable, false);
    assert.equal(paid.paid_note, "Paid booking opens soon");
    assert.equal(paid.fee_label, "₹499");

    const bookPaid = await appointmentsBook(h, member.token, bookBody(unpaid.id, new Date(Date.now() + 86400000).toISOString(), key("paid")));
    assert.equal(bookPaid.status, 422);
    assert.equal(bookPaid.body.message, "Paid booking opens soon.");
    assert.equal(String(bookPaid.body.message).includes("service_not_free"), false);

    await world.admin.insertCredential({
      expert_id: world.expert.id,
      credential_kind: "registration",
      title: "zz registration (TEST)",
      registration_number: "TEST-REG-1",
      issuing_authority: "zz Test Authority (TEST)",
      verification_status: "verified",
      verified_by: world.verifier,
      verified_at: new Date().toISOString()
    });
    await world.admin.updateExpert(world.expert.id, { is_registered_practitioner: true });
    const medical = await world.admin.insertService({
      expert_id: world.expert.id,
      service_code: "zz-medical",
      category: "ayurveda",
      service_kind: "medical",
      title: "zz Medical (TEST)",
      duration_minutes: 30,
      buffer_minutes: 10,
      is_free: true,
      is_active: true
    });
    const again = await expertsGet(h, member.token, {});
    assert.equal(again.body.experts[0].services.some((s) => s.id === medical.id), false);
    const view = await expertsGet(h, member.token, { view: "service", service: medical.id });
    assert.equal(view.status, 404);
    const slotView = await expertsGet(h, member.token, { view: "slots", service: medical.id, tz: "Asia/Kolkata" });
    assert.equal(slotView.status, 404);
    const bookMed = await appointmentsBook(
      h,
      member.token,
      bookBody(medical.id, new Date(Date.now() + 86400000).toISOString(), key("med"))
    );
    assert.equal(bookMed.status, 404);
  });

  test("slot list returns UTC plus both local times, and an off-grid time is refused", async () => {
    const h = await httpHarness({ appEnv: "test" });
    const world = await seedWorld(h);
    const member = await h.user("zz-member.slots@curesoullife.test");
    await h.store.updateProfile(member.id, { timezone: "Asia/Kolkata" });
    const slots = await expertsGet(h, member.token, { view: "slots", service: world.service.id, tz: "UTC" });
    assert.equal(slots.status, 200, JSON.stringify(slots.body));
    assert.equal(slots.body.member_timezone, "Asia/Kolkata");
    const slot = slots.body.slots[0];
    assert.match(slot.starts_at, /Z$/);
    assert.equal(slot.expert_local.zone, "Asia/Kolkata");
    assert.equal(slot.member_local.zone, "Asia/Kolkata");
    assert.equal("member_user_id" in slot, false);

    const off = new Date(Date.parse(slot.starts_at) + 5 * 60000).toISOString();
    const refused = await appointmentsBook(h, member.token, bookBody(world.service.id, off, key("off")));
    assert.equal(refused.status, 422);
    assert.match(refused.body.message, /not one of the available times/);
    const mine = await appointmentsGet(h, member.token, {});
    assert.equal(mine.body.upcoming.length, 0);
  });

  test("a free booking confirms once, writes a generic notice, and the Home card shows it", async () => {
    const h = await httpHarness({ appEnv: "test" });
    const world = await seedWorld(h);
    const member = await h.user("zz-member.book@curesoullife.test");
    const slot = await firstSlot(h, member.token, world.service.id);
    const body = bookBody(world.service.id, slot.starts_at, key("once"));
    const booked = await appointmentsBook(h, member.token, body);
    assert.equal(booked.status, 201, JSON.stringify(booked.body));
    assert.equal(booked.body.appointment.status, "confirmed");
    assert.match(booked.body.appointment.display_code, /^CSL-AP-\d{6}$/);
    assert.match(booked.body.emergency_notice, /112/);

    const again = await appointmentsBook(h, member.token, body);
    assert.equal(again.status, 200);
    assert.equal(again.body.appointment.id, booked.body.appointment.id);

    const otherSlot = (await expertsGet(h, member.token, { view: "slots", service: world.service.id, tz: "Asia/Kolkata" })).body.slots.find(
      (s) => s.starts_at !== slot.starts_at
    );
    assert.ok(otherSlot);
    const secondKey = await appointmentsBook(
      h,
      member.token,
      bookBody(world.service.id, otherSlot.starts_at, key("second"))
    );
    assert.equal(secondKey.status, 409);
    assert.match(secondKey.body.message, /already have a free session/);

    const notes = await h.store.listNotificationsForUser(member.id, { limit: 10 });
    const confirmations = notes.filter((n) => n.title === "Appointment confirmed");
    assert.equal(confirmations.length, 1);
    assert.match(confirmations[0].body, /confirmed for/);
    assert.equal(/purpose|injury|pregnancy|CSL-AP/i.test(confirmations[0].body), false);

    const home = await h.call({
      method: "GET",
      token: member.token,
      router: "member",
      url: "/api/member/home",
      query: { path: ["home"] }
    });
    assert.equal(home.status, 200);
    const card = home.body.sections && home.body.sections.upcoming_session;
    assert.ok(card, JSON.stringify(home.body.section_order));
    assert.equal(card.status, "confirmed");
    assert.equal(card.id, booked.body.appointment.id);
    assert.match(card.href, /^\/app\/appointments\/detail\/\?id=/);

    const detail = await appointmentsGet(h, member.token, { id: booked.body.appointment.id });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.appointment.display_code, booked.body.appointment.display_code);
    assert.match(detail.body.change_note, /coming soon/);
  });

  test("missing consent creates nothing; CSRF is required", async () => {
    const h = await httpHarness({ appEnv: "test" });
    const world = await seedWorld(h);
    const member = await h.user("zz-member.consent@curesoullife.test");
    const slot = await firstSlot(h, member.token, world.service.id);
    const missing = bookBody(world.service.id, slot.starts_at, key("noconsent"));
    missing.consents = { booking_terms: true, emergency_notice: false };
    const refused = await appointmentsBook(h, member.token, missing);
    assert.equal(refused.status, 422);
    assert.match(refused.body.message, /booking terms and the emergency notice/);
    assert.equal((await appointmentsGet(h, member.token, {})).body.upcoming.length, 0);

    const noCsrf = await appointmentsBook(h, member.token, bookBody(world.service.id, slot.starts_at, key("csrf")), {
      csrf: false
    });
    assert.equal(noCsrf.status, 403);
    assert.equal((await appointmentsGet(h, member.token, {})).body.upcoming.length, 0);
  });

  test("two members booking the same slot: exactly one wins", async () => {
    const h = await httpHarness({ appEnv: "test" });
    const world = await seedWorld(h);
    const a = await h.user("zz-member.race-a@curesoullife.test");
    const b = await h.user("zz-member.race-b@curesoullife.test");
    const slot = await firstSlot(h, a.token, world.service.id);
    const [ra, rb] = await Promise.all([
      appointmentsBook(h, a.token, bookBody(world.service.id, slot.starts_at, key("race-a"))),
      appointmentsBook(h, b.token, bookBody(world.service.id, slot.starts_at, key("race-b")))
    ]);
    const statuses = [ra.status, rb.status].sort();
    assert.deepEqual(statuses, [201, 409]);
    const loser = ra.status === 409 ? ra : rb;
    assert.match(loser.body.message, /just been taken/);
  });

  test("free quota and the expert daily limit return plain messages", async () => {
    const h = await httpHarness({ appEnv: "test" });
    const world = await seedWorld(h);
    const member = await h.user("zz-member.quota@curesoullife.test");
    const slot = await firstSlot(h, member.token, world.service.id);
    const booked = await appointmentsBook(h, member.token, bookBody(world.service.id, slot.starts_at, key("quota1")));
    assert.equal(booked.status, 201, JSON.stringify(booked.body));
    const row = h.store._appointments.get(booked.body.appointment.id);
    row.status = "completed";
    row.completed_at = new Date().toISOString();
    const later = (await expertsGet(h, member.token, { view: "slots", service: world.service.id, tz: "Asia/Kolkata" })).body.slots.find(
      (s) => s.starts_at !== slot.starts_at
    );
    assert.ok(later);
    const quota = await appointmentsBook(h, member.token, bookBody(world.service.id, later.starts_at, key("quota2")));
    assert.equal(quota.status, 409);
    assert.match(quota.body.message, /already used your free session/);
    assert.equal(quota.body.message.includes("free_quota_used"), false);

    await world.admin.updateSettings({ free_daily_limit_per_expert: 1 });
    const other = await h.user("zz-member.daily@curesoullife.test");
    const day = slot.expert_local.date;
    const daySlots = await expertsGet(h, other.token, {
      view: "slots",
      service: world.service.id,
      from: day,
      to: day,
      tz: "Asia/Kolkata"
    });
    assert.equal(daySlots.body.slots.length, 0, "a full free day is hidden");
    const daily = await appointmentsBook(h, other.token, bookBody(world.service.id, slot.starts_at, key("daily")));
    assert.equal(daily.status, 409);
    assert.match(daily.body.message, /no free sessions left on that day/);
  });

  test("an expired hold is free in the slot list; another member's appointment is not found", async () => {
    const h = await httpHarness({ appEnv: "test" });
    const world = await seedWorld(h);
    const member = await h.user("zz-member.hold@curesoullife.test");
    const other = await h.user("zz-member.other@curesoullife.test");
    const slot = await firstSlot(h, member.token, world.service.id);
    const holdId = crypto.randomUUID();
    h.store._appointments = h.store._appointments || new Map();
    h.store._appointments.set(holdId, {
      id: holdId,
      member_user_id: other.id,
      expert_user_id: world.expert.user_id,
      service_id: world.service.id,
      status: "held",
      is_free: false,
      scheduled_start: slot.starts_at,
      scheduled_end: slot.ends_at,
      buffer_minutes: 10,
      hold_expires_at: new Date(Date.now() - 60000).toISOString()
    });
    const slots = await expertsGet(h, member.token, { view: "slots", service: world.service.id, tz: "Asia/Kolkata" });
    assert.equal(slots.body.slots.some((s) => s.starts_at === slot.starts_at), true);

    const booked = await appointmentsBook(h, member.token, bookBody(world.service.id, slot.starts_at, key("holdfree")));
    assert.equal(booked.status, 201, JSON.stringify(booked.body));
    const stolen = await appointmentsGet(h, other.token, { id: booked.body.appointment.id });
    const missing = await appointmentsGet(h, other.token, { id: crypto.randomUUID() });
    assert.equal(stolen.status, 404);
    assert.equal(missing.status, 404);
    assert.deepEqual(stolen.body, missing.body);
  });

  test("preview with NODE_ENV=production still lists test experts; Vercel Production never does", async () => {
    const saved = {
      APP_ENV: process.env.APP_ENV,
      NODE_ENV: process.env.NODE_ENV,
      VERCEL_ENV: process.env.VERCEL_ENV
    };
    const require = (await import("node:module")).createRequire(import.meta.url);
    const { getAuthEnv, mayShowTestExperts } = require("../../api/_lib/env.js");
    try {
      process.env.APP_ENV = "test";
      process.env.NODE_ENV = "production";
      process.env.VERCEL_ENV = "preview";
      const previewEnv = getAuthEnv();
      assert.equal(previewEnv.appEnv, "test");
      assert.equal(previewEnv.isProduction, true);
      assert.equal(mayShowTestExperts(previewEnv), true);

      const preview = await httpHarness({
        appEnv: previewEnv.appEnv,
        isProduction: previewEnv.isProduction,
        vercelEnv: previewEnv.vercelEnv
      });
      const world = await seedWorld(preview, { expertEmail: "zz-expert.preview@curesoullife.test" });
      const member = await preview.user("zz-member.preview@curesoullife.test");
      const listed = await expertsGet(preview, member.token, {});
      assert.equal(listed.status, 200, JSON.stringify(listed.body));
      assert.equal(listed.body.coming_soon, false);
      assert.equal(listed.body.experts.length, 1);
      const service = await expertsGet(preview, member.token, { view: "service", service: world.service.id });
      assert.equal(service.status, 200, JSON.stringify(service.body));
      const slots = await expertsGet(preview, member.token, {
        view: "slots",
        service: world.service.id,
        tz: "Asia/Kolkata"
      });
      assert.equal(slots.status, 200, JSON.stringify(slots.body));
      assert.ok(slots.body.slots.length > 0);
      const booked = await appointmentsBook(
        preview,
        member.token,
        bookBody(world.service.id, slots.body.slots[0].starts_at, key("preview"))
      );
      assert.equal(booked.status, 201, JSON.stringify(booked.body));

      process.env.VERCEL_ENV = "production";
      const productionEnv = getAuthEnv();
      assert.equal(productionEnv.appEnv, "test");
      assert.equal(mayShowTestExperts(productionEnv), false);
      const production = await httpHarness({
        appEnv: productionEnv.appEnv,
        isProduction: productionEnv.isProduction,
        vercelEnv: productionEnv.vercelEnv
      });
      await seedWorld(production, { expertEmail: "zz-expert.prod@curesoullife.test" });
      const prodMember = await production.user("zz-member.prod@curesoullife.test");
      const hidden = await expertsGet(production, prodMember.token, {});
      assert.equal(hidden.status, 200);
      assert.equal(hidden.body.coming_soon, true);
      assert.deepEqual(hidden.body.experts, []);
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value == null) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  test("function count stays 9; experts and appointments need no rewrite", async () => {
    const apiDir = path.join(root, "api");
    const found = [];
    (function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(m?js|ts)$/.test(entry.name)) found.push(path.relative(apiDir, full).replace(/\\/g, "/"));
      }
    })(apiDir);
    assert.equal(found.length, 9, found.join(", "));
    const catchAll = fs.readFileSync(path.join(root, "api/member/[...path].js"), "utf8");
    assert.match(catchAll, /experts: require\("\.\.\/_routes\/member\/experts"\)/);
    assert.match(catchAll, /appointments: require\("\.\.\/_routes\/member\/appointments"\)/);
    const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
    assert.equal(vercel.includes("member/experts"), false);
    assert.equal(vercel.includes("member/appointments"), false);

    const h = await httpHarness({ appEnv: "test" });
    const member = await h.user("zz-member.route@curesoullife.test");
    const deep = await h.call({
      method: "GET",
      token: member.token,
      router: "member",
      url: "/api/member/experts/x",
      query: { path: ["experts", "x"] }
    });
    assert.equal(deep.status, 404);
  });
});
