/**
 * Seed TEST project users via Supabase Auth (passwords only in Auth)
 * plus Part 04 shared catalogue and persona-specific rows.
 * Refuses unless APP_ENV=test.
 * Synthetic data only — never production contacts or health payloads.
 *
 * Usage: npm run seed:test
 * Part 7 library modules only (csl-test, after the Part 7 migrations):
 *   npm run seed:test -- --learning-modules --expect-ref=<csl-test project ref>
 * Part 8 test experts only (csl-test, after the Part 8 migrations and one plain run):
 *   npm run seed:test -- --experts --expect-ref=<csl-test project ref>
 */
import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
require("../api/_lib/load-env.js").loadProjectEnv(root);

const { createSupabaseAuthStore } = require("../api/_lib/auth-store-supabase.js");

function refuseUnlessTest() {
  const appEnv = String(process.env.APP_ENV || "").trim().toLowerCase();
  if (appEnv !== "test") {
    throw new Error(
      "Refusing to seed: set APP_ENV=test in .env.local (and do not point at production)."
    );
  }
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
    throw new Error("Refusing to seed: NODE_ENV/VERCEL_ENV is production.");
  }
  const url = process.env.SUPABASE_URL || "";
  if (!url) throw new Error("SUPABASE_URL is required");
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");
  if (serviceKey.startsWith("sb_publishable_")) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY looks like the publishable key. Use the secret / service_role key."
    );
  }
  let host = "";
  try {
    host = new URL(url).host;
  } catch (_e) {
    host = "(invalid SUPABASE_URL)";
  }
  return host;
}

function makePassword() {
  return "Test-" + crypto.randomBytes(9).toString("base64url");
}

function daysAgoIso(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function dateOffsetIsoDate(daysFromToday) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + daysFromToday);
  return d.toISOString().slice(0, 10);
}

/** Ops accounts kept for Part 03 admin/expert flows. */
const OPS_ACCOUNTS = [
  {
    key: "expert",
    email: "test.expert@curesoullife.test",
    display_name: "Meera Expert",
    roles: [{ role: "expert" }],
    persona: null
  },
  {
    key: "admin",
    email: "test.admin@curesoullife.test",
    display_name: "Kabir Admin",
    roles: [{ role: "admin", admin_sub_role: "owner" }],
    persona: null
  }
];

/**
 * Six Part 04 dashboard personas.
 * TEST roles_permissions allows only member|expert|instructor|admin —
 * every persona gets role "member". Differences are data only
 * (enrollment, appointment, membership entitlement, activity, last_login).
 */
const PERSONA_ACCOUNTS = [
  {
    key: "first_time",
    email: "test.first@curesoullife.test",
    display_name: "Nisha First",
    roles: [{ role: "member" }],
    persona: "first_time"
  },
  {
    key: "returning",
    email: "test.returning@curesoullife.test",
    display_name: "Arjun Returning",
    roles: [{ role: "member" }],
    persona: "returning"
  },
  {
    key: "course_customer",
    email: "test.course@curesoullife.test",
    display_name: "Diya Course",
    roles: [{ role: "member" }],
    persona: "course_customer"
  },
  {
    key: "consultation_customer",
    email: "test.consult@curesoullife.test",
    display_name: "Vikram Consult",
    roles: [{ role: "member" }],
    persona: "consultation_customer"
  },
  {
    key: "daily_member",
    email: "test.daily@curesoullife.test",
    display_name: "Isha Daily",
    roles: [{ role: "member" }],
    persona: "daily_member"
  },
  {
    key: "inactive_30d",
    email: "test.inactive@curesoullife.test",
    display_name: "Omar Inactive",
    roles: [{ role: "member" }],
    persona: "inactive_30d"
  }
];

const PRACTICE_SEEDS = [
  { slug: "test-morning-breath", title: "Morning Breath (TEST)", duration_seconds: 600, sort_order: 1, tags: ["breath", "rest", "clarity"] },
  { slug: "test-yoga-nidra-short", title: "Yoga Nidra Short (TEST)", duration_seconds: 1200, sort_order: 2, tags: ["sleep", "rest", "nidra"] },
  { slug: "test-body-scan", title: "Body Scan (TEST)", duration_seconds: 900, sort_order: 3, tags: ["sleep", "rest", "body"] },
  { slug: "test-evening-settle", title: "Evening Settle (TEST)", duration_seconds: 800, sort_order: 4, tags: ["sleep", "rest"] },
  { slug: "test-focus-reset", title: "Focus Reset (TEST)", duration_seconds: 480, sort_order: 5, tags: ["clarity", "stress", "breath"] },
  { slug: "test-gentle-stretch", title: "Gentle Stretch (TEST)", duration_seconds: 720, sort_order: 6, tags: ["fitness", "body"] },
  { slug: "test-gratitude-pause", title: "Gratitude Pause (TEST)", duration_seconds: 300, sort_order: 7, tags: ["emotional", "growth"] },
  { slug: "test-sleep-wind-down", title: "Sleep Wind-Down (TEST)", duration_seconds: 1500, sort_order: 8, tags: ["sleep", "rest"] }
];

const LEARNING_SEEDS = [
  { slug: "test-learn-breath-basics", title: "Breath Basics (TEST)", item_kind: "article", sort_order: 1, tags: ["breath", "learning"] },
  { slug: "test-learn-nidra-intro", title: "Yoga Nidra Intro (TEST)", item_kind: "article", sort_order: 2, tags: ["sleep", "nidra", "learning"] },
  { slug: "test-learn-daily-rhythm", title: "Daily Rhythm (TEST)", item_kind: "article", sort_order: 3, tags: ["growth", "learning"] },
  { slug: "test-learn-ayurveda-start", title: "Ayurveda Start (TEST)", item_kind: "article", sort_order: 4, tags: ["yoga_ayurveda", "learning"] },
  { slug: "test-learn-attention", title: "Attention Skills (TEST)", item_kind: "course_unit", sort_order: 5, tags: ["clarity", "learning"] },
  { slug: "test-learn-rest", title: "Rest Literacy (TEST)", item_kind: "article", sort_order: 6, tags: ["rest", "sleep", "learning"] }
];

async function findAuthUserByEmail(admin, email) {
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (error) throw error;
  const users = (data && data.users) || [];
  const needle = String(email).toLowerCase();
  return (
    users.find(function (u) {
      return String(u.email || "").toLowerCase() === needle;
    }) || null
  );
}

async function ensureAccount(admin, store, account, passwordPlain) {
  const existingContact = await store.findVerifiedContactByEmail(account.email);
  const preferredId = existingContact && existingContact.user_id ? existingContact.user_id : null;

  let authUser = await findAuthUserByEmail(admin, account.email);
  let createdAuth = false;
  if (!authUser) {
    const createPayload = {
      email: account.email,
      password: passwordPlain,
      email_confirm: true,
      user_metadata: { full_name: account.display_name }
    };
    if (preferredId) createPayload.id = preferredId;
    const { data, error } = await admin.auth.admin.createUser(createPayload);
    if (error) throw error;
    authUser = data.user;
    createdAuth = true;
  } else {
    if (preferredId && authUser.id !== preferredId) {
      throw new Error(
        "Auth/member id mismatch for " +
          account.email +
          ": auth=" +
          authUser.id +
          " member=" +
          preferredId +
          ". Delete the Auth user or the member row, then re-seed."
      );
    }
    const { error } = await admin.auth.admin.updateUserById(authUser.id, {
      password: passwordPlain,
      email_confirm: true,
      user_metadata: { full_name: account.display_name }
    });
    if (error) throw error;
  }

  let user = await store.findUserById(authUser.id);
  let createdMember = false;
  if (!user) {
    if (existingContact && existingContact.user_id !== authUser.id) {
      throw new Error(
        "Cannot attach " +
          account.email +
          ": contact points at " +
          existingContact.user_id +
          " but Auth id is " +
          authUser.id
      );
    }
    if (existingContact) {
      user = await store.findUserById(existingContact.user_id);
    } else {
      const created = await store.createUserWithProfileAndContact({
        id: authUser.id,
        email: account.email,
        display_name: account.display_name,
        locale: "en",
        registration_source: "test_seed"
      });
      user = created.user;
      createdMember = true;
    }
  }

  const existingRoles = await store.listRoleGrants(user.id);
  for (const grant of account.roles) {
    const already = existingRoles.some(function (row) {
      return (
        row.role === grant.role &&
        (grant.admin_sub_role
          ? row.admin_sub_role === grant.admin_sub_role
          : !row.admin_sub_role)
      );
    });
    if (!already) {
      await store.grantRole(user.id, grant.role, grant.admin_sub_role || null);
    }
  }

  return {
    key: account.key,
    email: account.email,
    password: passwordPlain,
    display_name: account.display_name,
    display_id: user.display_id,
    user_id: user.id,
    created_auth: createdAuth,
    created_member: createdMember,
    roles: account.roles,
    persona: account.persona || null
  };
}

async function upsertBySlug(admin, table, row, conflict) {
  const { data, error } = await admin.from(table).upsert(row, { onConflict: conflict }).select("*").single();
  if (error) throw error;
  return data;
}

async function ensureEntitlement(store, userId, productId) {
  const ents = await store.listEntitlementsForUser(userId);
  const has = ents.some(function (e) {
    return e.product_id === productId && e.status === "active";
  });
  if (has) return { created: false };
  await store.grantEntitlement({
    user_id: userId,
    product_id: productId,
    source: "manual",
    status: "active",
    purchase_reference: null,
    ends_at: null
  });
  return { created: true };
}

async function ensureRecommendationMap(admin, row) {
  const { data: existing, error: findErr } = await admin
    .from("recommendation_map")
    .select("*")
    .eq("map_key", row.map_key)
    .eq("source_kind", row.source_kind)
    .eq("source_value", row.source_value)
    .eq("target_kind", row.target_kind)
    .eq("target_ref", row.target_ref)
    .maybeSingle();
  if (findErr) throw findErr;
  if (existing) return existing;
  const { data, error } = await admin.from("recommendation_map").insert(row).select("*").single();
  if (error) throw error;
  return data;
}

/**
 * Fake practice_media row so test-* practices can pass the Part 6 publish gate.
 * streaming key is synthetic (no real file required for catalogue seed).
 */
function buildTestPracticeMediaRow(practiceId, approverUserId) {
  const now = new Date().toISOString();
  return {
    practice_id: practiceId,
    streaming_file_key: "practices/" + practiceId + "/v1/test-stream.mp3",
    cover_image_key: null,
    transcript_key: null,
    master_file_key: null,
    rights_note: "TEST synthetic rights confirmation (not production).",
    rights_confirmed: true,
    reviewer: approverUserId,
    reviewed_at: now,
    approved_by: approverUserId,
    content_version: 1,
    updated_at: now
  };
}

/**
 * Seed TEST practices as draft → practice_media → published.
 * Requires Part 6 proposed migrations applied (publication_status + practice_media).
 * Do not set is_published=true alone (sync trigger rejects that).
 */
async function seedTestPracticesPublished(admin, approverUserId) {
  if (!approverUserId) {
    throw new Error("seedTestPracticesPublished requires approverUserId (test admin public.users id)");
  }
  const practices = [];
  for (const p of PRACTICE_SEEDS) {
    const stamp = new Date().toISOString();
    // 1) Upsert catalogue fields only — do not touch is_published / publication_status
    // here. Changing one without the other on an existing published row trips the sync trigger.
    const row = await upsertBySlug(
      admin,
      "practices",
      {
        slug: p.slug,
        title: p.title,
        summary: "Synthetic TEST practice stub. No medical claims.",
        duration_seconds: p.duration_seconds,
        access_level: "open",
        language: "en",
        sort_order: p.sort_order,
        metadata: { seed: "part04", synthetic: true, tags: p.tags || [] },
        updated_at: stamp
      },
      "slug"
    );

    // 2) Media + rights + approval (fake streaming key) before any publish.
    const { error: mediaErr } = await admin.from("practice_media").upsert(
      buildTestPracticeMediaRow(row.id, approverUserId),
      { onConflict: "practice_id" }
    );
    if (mediaErr) throw mediaErr;

    // 3) Publish: set status and is_published together so a draft→published
    // update is not rejected by the sync trigger (false+published mid-row).
    const { data: published, error: pubErr } = await admin
      .from("practices")
      .update({
        publication_status: "published",
        is_published: true,
        updated_at: new Date().toISOString()
      })
      .eq("id", row.id)
      .select("*")
      .single();
    if (pubErr) throw pubErr;
    practices.push(published);
  }
  return practices;
}

async function seedSharedCatalog(admin, approverUserId) {
  const practices = await seedTestPracticesPublished(admin, approverUserId);

  const learningItems = [];
  for (const item of LEARNING_SEEDS) {
    learningItems.push(
      await upsertBySlug(
        admin,
        "learning_items",
        {
          slug: item.slug,
          title: item.title,
          summary: "Synthetic TEST learning stub.",
          item_kind: item.item_kind,
          is_published: true,
          sort_order: item.sort_order,
          metadata: { seed: "part04", synthetic: true, tags: item.tags || [] },
          updated_at: new Date().toISOString()
        },
        "slug"
      )
    );
  }

  // One week of featured_schedule (today .. +6), shared by all members.
  const schedule = [];
  for (let i = 0; i < 7; i += 1) {
    const practice = practices[i % practices.length];
    const learning = learningItems[i % learningItems.length];
    const scheduleDate = dateOffsetIsoDate(i);
    const { data: existing, error: findErr } = await admin
      .from("featured_schedule")
      .select("*")
      .eq("schedule_date", scheduleDate)
      .eq("practice_id", practice.id)
      .maybeSingle();
    if (findErr) throw findErr;
    if (existing) {
      schedule.push(existing);
      continue;
    }
    const { data, error } = await admin
      .from("featured_schedule")
      .insert({
        schedule_date: scheduleDate,
        practice_id: practice.id,
        learning_item_id: learning.id,
        headline: "TEST featured · " + practice.title,
        sort_order: i,
        is_published: true,
        metadata: { seed: "part04", synthetic: true }
      })
      .select("*")
      .single();
    if (error) throw error;
    schedule.push(data);
  }

  const sections = [
    { section_key: "welcome", title: "Welcome", sort_order: 0 },
    { section_key: "today_practice", title: "Today's Practice", sort_order: 1 },
    { section_key: "continue_journey", title: "Continue Your Journey", sort_order: 2 },
    { section_key: "upcoming_session", title: "Upcoming Session", sort_order: 3 },
    { section_key: "explore_journey", title: "Explore Your Journey", sort_order: 4 },
    { section_key: "recommended", title: "Recommended for You", sort_order: 5 },
    { section_key: "entry_cards", title: "Journey entry cards", sort_order: 6 },
    { section_key: "weekly_activity", title: "My Weekly Activity", sort_order: 7 },
    { section_key: "my_learning", title: "My Learning", sort_order: 8 },
    { section_key: "upcoming_programs", title: "Upcoming Programs", sort_order: 9 },
    { section_key: "announcement", title: "Announcement", sort_order: 10 },
    { section_key: "install_pwa", title: "Install", sort_order: 11 }
  ];
  for (const s of sections) {
    await upsertBySlug(
      admin,
      "dashboard_sections",
      {
        section_key: s.section_key,
        title: s.title,
        sort_order: s.sort_order,
        is_enabled: true,
        metadata: { seed: "part04" },
        updated_at: new Date().toISOString()
      },
      "section_key"
    );
  }

  const modules = [
    { module_key: "dashboard", status: "available", label: "Dashboard", metadata: { seed: "part04" } },
    { module_key: "payments", status: "coming_soon", label: "Payments", metadata: { seed: "part04" } },
    { module_key: "bookings", status: "coming_soon", label: "Bookings", metadata: { seed: "part04" } },
    {
      module_key: "practice_completion",
      status: "available",
      label: "Practice completion percent",
      metadata: { seed: "part04", completion_percent: 90 }
    },
    { module_key: "checkin", status: "coming_soon", label: "Life Reset Check-in", metadata: { seed: "part04" } },
    { module_key: "experts", status: "coming_soon", label: "Yoga & Ayurveda", metadata: { seed: "part04" } },
    { module_key: "academy", status: "coming_soon", label: "Academy & Courses", metadata: { seed: "part04" } },
    { module_key: "mentorship", status: "enquiry", label: "Personal Mentorship", metadata: { seed: "part04" } },
    { module_key: "programs", status: "coming_soon", label: "Programs", metadata: { seed: "part04" } },
    { module_key: "daily", status: "coming_soon", label: "CureSoulLife Daily", metadata: { seed: "part04" } }
  ];
  for (const m of modules) {
    await upsertBySlug(
      admin,
      "module_status",
      {
        module_key: m.module_key,
        status: m.status,
        label: m.label,
        metadata: m.metadata,
        updated_at: new Date().toISOString()
      },
      "module_key"
    );
  }

  await upsertBySlug(
    admin,
    "announcements",
    {
      slug: "test-welcome-part04",
      title: "TEST welcome",
      body: "Synthetic announcement for dashboard testing. No health claims.",
      is_published: true,
      audience: "all_members",
      starts_at: daysAgoIso(1),
      metadata: { seed: "part04", synthetic: true },
      updated_at: new Date().toISOString()
    },
    "slug"
  );

  const mapSeeds = [
    {
      map_key: "today_default",
      source_kind: "segment",
      source_value: "today_default",
      target_kind: "practice",
      target_ref: practices[0].slug,
      weight: 100
    },
    {
      map_key: "org_general_1",
      source_kind: "segment",
      source_value: "general",
      target_kind: "practice",
      target_ref: practices[0].slug,
      weight: 20
    },
    {
      map_key: "org_general_2",
      source_kind: "segment",
      source_value: "org_pick",
      target_kind: "practice",
      target_ref: practices[2].slug,
      weight: 18
    },
    {
      map_key: "org_general_learn",
      source_kind: "segment",
      source_value: "general",
      target_kind: "learning_item",
      target_ref: learningItems[0].slug,
      weight: 16
    },
    {
      map_key: "interest_rest",
      source_kind: "interest",
      source_value: "rest",
      target_kind: "practice",
      target_ref: practices[1].slug,
      weight: 40
    },
    {
      map_key: "interest_breath",
      source_kind: "interest",
      source_value: "breath",
      target_kind: "practice",
      target_ref: practices[0].slug,
      weight: 38
    },
    {
      map_key: "interest_better_sleep",
      source_kind: "interest",
      source_value: "better_sleep",
      target_kind: "practice",
      target_ref: practices[7].slug,
      weight: 42
    },
    {
      map_key: "tag_sleep",
      source_kind: "tag",
      source_value: "sleep",
      target_kind: "practice",
      target_ref: practices[7].slug,
      weight: 36
    },
    {
      map_key: "tag_sleep_learn",
      source_kind: "tag",
      source_value: "sleep",
      target_kind: "learning_item",
      target_ref: learningItems[1].slug,
      weight: 30
    },
    {
      map_key: "tag_clarity",
      source_kind: "tag",
      source_value: "clarity",
      target_kind: "practice",
      target_ref: practices[4].slug,
      weight: 34
    },
    {
      map_key: "tag_rest_learn",
      source_kind: "tag",
      source_value: "rest",
      target_kind: "learning_item",
      target_ref: learningItems[5].slug,
      weight: 28
    }
  ];
  for (const row of mapSeeds) {
    await ensureRecommendationMap(admin, {
      map_key: row.map_key,
      source_kind: row.source_kind,
      source_value: row.source_value,
      target_kind: row.target_kind,
      target_ref: row.target_ref,
      weight: row.weight,
      is_active: true,
      metadata: { seed: "part04", synthetic: true },
      updated_at: new Date().toISOString()
    });
  }

  return { practices, learningItems, schedule };
}

async function ensureCourseProduct(store) {
  let entity = await store.findLegalEntityByCode("test-placeholder");
  if (!entity) {
    entity = await store.createLegalEntity({
      code: "test-placeholder",
      legal_name: "TEST Placeholder Entity",
      is_active: true
    });
  }
  let product = await store.getProductBySku("test-course-placeholder");
  if (!product) {
    product = await store.upsertProduct({
      sku: "test-course-placeholder",
      title: "TEST Course (placeholder)",
      product_kind: "course",
      is_published: true,
      legal_entity_id: entity.id
    });
  }
  return product;
}

async function ensureDailyMembershipProduct(store) {
  let entity = await store.findLegalEntityByCode("test-placeholder");
  if (!entity) {
    entity = await store.createLegalEntity({
      code: "test-placeholder",
      legal_name: "TEST Placeholder Entity",
      is_active: true
    });
  }
  let product = await store.getProductBySku("test-daily-member-placeholder");
  if (!product) {
    product = await store.upsertProduct({
      sku: "test-daily-member-placeholder",
      title: "TEST Daily Member (placeholder)",
      product_kind: "membership",
      is_published: true,
      legal_entity_id: entity.id
    });
  }
  return product;
}

async function seedPersonaRows(admin, store, accountRow, catalog, expertUserId) {
  const userId = accountRow.user_id;
  const persona = accountRow.persona;
  const practice = catalog.practices[0];
  const practiceB = catalog.practices[1];
  const learning = catalog.learningItems[0];

  // Baseline preferences row (extended columns).
  const { error: prefErr } = await admin.from("preferences").upsert(
    {
      user_id: userId,
      preference_key: "dashboard",
      preference_value: { seed: "part04" },
      language: "en",
      interests: ["rest", "breath"],
      country: "IN",
      updated_at: new Date().toISOString()
    },
    { onConflict: "user_id,preference_key" }
  );
  if (prefErr) throw prefErr;

  const { error: notifErr } = await admin.from("notification_preferences").upsert(
    {
      user_id: userId,
      channel: "email",
      reminder_time: "07:00:00",
      language: "en",
      reminder_consent: false,
      updated_at: new Date().toISOString()
    },
    { onConflict: "user_id" }
  );
  if (notifErr) throw notifErr;

  if (persona === "first_time") {
    return { seeded: "first_time" };
  }

  if (persona === "returning") {
    const { error: progressErr } = await admin.from("content_progress").upsert(
      {
        user_id: userId,
        content_kind: "practice",
        content_key: practice.slug,
        content_id: practice.id,
        progress_pct: 45,
        position_seconds: Math.floor((practice.duration_seconds || 600) / 2),
        completed: false,
        completed_on: null,
        last_position: "halfway",
        metadata: { seed: "part04", persona: "returning" },
        updated_at: new Date().toISOString()
      },
      { onConflict: "user_id,content_kind,content_key" }
    );
    if (progressErr) throw progressErr;

    const { error: savedErr } = await admin.from("saved_items").upsert(
      {
        user_id: userId,
        item_kind: "practice",
        item_id: practiceB.id,
        item_key: practiceB.slug,
        metadata: { seed: "part04" }
      },
      { onConflict: "user_id,item_kind,item_id" }
    );
    if (savedErr) throw savedErr;

    const { error: savedLearnErr } = await admin.from("saved_items").upsert(
      {
        user_id: userId,
        item_kind: "learning_item",
        item_id: learning.id,
        item_key: learning.slug,
        metadata: { seed: "part04" }
      },
      { onConflict: "user_id,item_kind,item_id" }
    );
    if (savedLearnErr) throw savedLearnErr;

    const { error: actErr } = await admin.from("member_activity_events").upsert(
      {
        user_id: userId,
        event_type: "practice_progress",
        subject_kind: "practice",
        subject_id: practice.id,
        subject_key: practice.slug,
        dedupe_key: "seed:returning:practice_progress:" + practice.slug,
        metadata: { seed: "part04" }
      },
      { onConflict: "user_id,dedupe_key" }
    );
    if (actErr) throw actErr;
    return { seeded: "returning" };
  }

  if (persona === "course_customer") {
    const product = await ensureCourseProduct(store);
    const { data: existing } = await admin
      .from("course_enrollments")
      .select("id")
      .eq("user_id", userId)
      .eq("product_id", product.id)
      .maybeSingle();
    if (!existing) {
      const { error } = await admin.from("course_enrollments").insert({
        user_id: userId,
        product_id: product.id,
        status: "active",
        enrolled_at: new Date().toISOString()
      });
      if (error) throw error;
    }
    await ensureEntitlement(store, userId, product.id);
    return { seeded: "course_customer", product_sku: product.sku };
  }

  if (persona === "consultation_customer") {
    if (!expertUserId) throw new Error("Expert user required for consultation seed");
    const start = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 45 * 60 * 1000);
    const { data: existing } = await admin
      .from("expert_appointments")
      .select("id")
      .eq("member_user_id", userId)
      .eq("expert_user_id", expertUserId)
      .eq("status", "scheduled")
      .maybeSingle();
    if (!existing) {
      const { error } = await admin.from("expert_appointments").insert({
        member_user_id: userId,
        expert_user_id: expertUserId,
        status: "scheduled",
        scheduled_start: start.toISOString(),
        scheduled_end: end.toISOString(),
        timezone: "Asia/Kolkata"
      });
      if (error) throw error;
    }
    return { seeded: "consultation_customer" };
  }

  if (persona === "daily_member") {
    // Daily Member is membership data only — role stays "member".
    const product = await ensureDailyMembershipProduct(store);
    await ensureEntitlement(store, userId, product.id);
    const { data: subExisting } = await admin
      .from("subscriptions")
      .select("id")
      .eq("user_id", userId)
      .eq("product_id", product.id)
      .maybeSingle();
    if (!subExisting) {
      const { error } = await admin.from("subscriptions").insert({
        user_id: userId,
        product_id: product.id,
        status: "active",
        processor: "test_placeholder",
        processor_subscription_id: "test-sub-" + userId.slice(0, 8),
        current_period_start: new Date().toISOString(),
        current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      });
      if (error) throw error;
    }
    return { seeded: "daily_member", product_sku: product.sku, role: "member" };
  }

  if (persona === "inactive_30d") {
    const { error } = await admin
      .from("users")
      .update({ last_login_at: daysAgoIso(35), updated_at: new Date().toISOString() })
      .eq("id", userId);
    if (error) throw error;
    return { seeded: "inactive_30d", last_login_at: daysAgoIso(35) };
  }

  return { seeded: null };
}

/**
 * Part 7 Step 4: five synthetic published modules for the member library.
 * zz- slugs and sequence numbers 902–906 only. Never 1–60 (the real topics),
 * 901 or 911–915 (other test ranges).
 */
const LIBRARY_MODULE_SEQUENCES = [902, 903, 904, 905, 906];
const LIBRARY_MODULE_SEEDS = [
  { slug: "zz-lib-understanding", sequence: 902, domain: "understanding-the-human-being", language: "en", minutes: 8, dimensions: ["body", "mind"] },
  { slug: "zz-lib-living", sequence: 903, domain: "living-well", language: "hi", minutes: 12, dimensions: ["energy"] },
  { slug: "zz-lib-meaning", sequence: 904, domain: "meaning-and-inner-development", language: "en", minutes: 15, dimensions: ["consciousness"] },
  { slug: "zz-lib-relationships", sequence: 905, domain: "relationships-and-society", language: "en", minutes: 22, dimensions: ["relationships"] },
  { slug: "zz-lib-future", sequence: 906, domain: "future-and-contribution", language: "en", minutes: 30, dimensions: ["work", "legacy"] }
];

/** Refuses unless the Supabase URL is the csl-test project named by --expect-ref or CSL_TEST_SUPABASE_REF. */
function refuseUnlessCslTest(host, argv, env, what) {
  const label = what || "learning modules";
  const flag = (argv || []).find(function (a) {
    return String(a).startsWith("--expect-ref=");
  });
  const expected = String((flag ? flag.slice("--expect-ref=".length) : (env || {}).CSL_TEST_SUPABASE_REF) || "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9]{20}$/.test(expected)) {
    throw new Error(
      "Refusing to seed " + label + ": pass --expect-ref=<csl-test project ref> or set CSL_TEST_SUPABASE_REF."
    );
  }
  const actual = String(host || "").toLowerCase();
  if (actual !== expected + ".supabase.co") {
    throw new Error("Refusing to seed " + label + ": SUPABASE_URL is not the csl-test project named by the ref.");
  }
  return expected;
}

function buildLibraryModuleDraft(seed, domainId, approverUserId, nowIso) {
  if (LIBRARY_MODULE_SEQUENCES.indexOf(seed.sequence) === -1 || !/^zz-/.test(seed.slug)) {
    throw new Error("library module seeds must use zz- slugs and sequences 902-906");
  }
  const hindi = seed.language === "hi";
  return {
    slug: seed.slug,
    title: hindi ? "zz परीक्षण मॉड्यूल " + seed.sequence + " (TEST)" : "zz Test Module " + seed.sequence + " (TEST)",
    summary: hindi
      ? "लाइब्रेरी जाँच के लिए कृत्रिम परीक्षण मॉड्यूल। वास्तविक सामग्री नहीं।"
      : "Synthetic TEST module for checking the member library. Not real content.",
    item_kind: "module",
    module_code: "CSL-KM-" + seed.sequence,
    sequence_number: seed.sequence,
    sort_order: seed.sequence,
    language: seed.language,
    knowledge_domain_id: domainId,
    publication_status: "draft",
    access_level: "free_member",
    estimated_minutes: seed.minutes,
    main_media_kind: "none",
    written_content: hindi
      ? "कृत्रिम परीक्षण पाठ। यह वास्तविक अधिगम सामग्री नहीं है।"
      : "Synthetic TEST text. This is not real learning content.",
    knowledge_types: ["practical_exercise"],
    author_name: "zz Test Author",
    reviewer_name: "zz Test Reviewer",
    expert_review_required: false,
    last_reviewed_at: nowIso,
    rights_confirmed: true,
    approved_by: approverUserId,
    approved_at: nowIso,
    content_version: 1,
    metadata: { seed: "part07-step4", synthetic: true },
    updated_at: nowIso
  };
}

/**
 * Insert as draft, link dimensions, then publish (status and flag together),
 * so the database publish gate runs exactly as it does for staff.
 * Already-published seeds are left alone; a clash with another row is refused.
 */
async function seedLibraryTestModules(admin, approverUserId) {
  if (!approverUserId) throw new Error("seedLibraryTestModules requires the test admin public.users id");
  const domainsRes = await admin.from("knowledge_domains").select("id,slug");
  const dimsRes = await admin.from("hos_dimensions").select("id,key");
  if (domainsRes.error || dimsRes.error) {
    throw new Error("Part 7 tables are missing on this project. Apply the Part 7 migrations to csl-test first.");
  }
  const domainBySlug = new Map((domainsRes.data || []).map((d) => [d.slug, d.id]));
  const dimensionByKey = new Map((dimsRes.data || []).map((d) => [d.key, d.id]));

  const existingRes = await admin
    .from("learning_items")
    .select("id,slug,item_kind,sequence_number,publication_status")
    .in("sequence_number", LIBRARY_MODULE_SEQUENCES);
  if (existingRes.error) throw existingRes.error;
  const bySlugRes = await admin
    .from("learning_items")
    .select("id,slug,item_kind,sequence_number,publication_status")
    .in("slug", LIBRARY_MODULE_SEEDS.map((s) => s.slug));
  if (bySlugRes.error) throw bySlugRes.error;

  for (const seed of LIBRARY_MODULE_SEEDS) {
    const bySeq = (existingRes.data || []).find((r) => Number(r.sequence_number) === seed.sequence);
    const bySlug = (bySlugRes.data || []).find((r) => r.slug === seed.slug);
    if (bySeq && bySeq.slug !== seed.slug) {
      throw new Error("Refusing: sequence " + seed.sequence + " is already used by another learning item.");
    }
    if (bySlug && (bySlug.item_kind !== "module" || Number(bySlug.sequence_number) !== seed.sequence)) {
      throw new Error("Refusing: " + seed.slug + " exists with a different kind or sequence.");
    }
    if (!domainBySlug.has(seed.domain)) throw new Error("knowledge domain missing: " + seed.domain);
    seed.dimensions.forEach((key) => {
      if (!dimensionByKey.has(key)) throw new Error("HOS dimension missing: " + key);
    });
  }

  const out = [];
  for (const seed of LIBRARY_MODULE_SEEDS) {
    const existing = (bySlugRes.data || []).find((r) => r.slug === seed.slug);
    if (existing && existing.publication_status === "published") {
      out.push({ slug: seed.slug, sequence_number: seed.sequence, status: "already_published" });
      continue;
    }
    const nowIso = new Date().toISOString();
    const draft = buildLibraryModuleDraft(seed, domainBySlug.get(seed.domain), approverUserId, nowIso);
    let itemId = existing ? existing.id : null;
    if (!itemId) {
      const ins = await admin.from("learning_items").insert(draft).select("id").single();
      if (ins.error) throw ins.error;
      itemId = ins.data.id;
    } else {
      const { slug: _s, module_code: _c, sequence_number: _n, publication_status: _p, ...fields } = draft;
      const upd = await admin.from("learning_items").update(fields).eq("id", itemId).select("id").single();
      if (upd.error) throw upd.error;
    }

    const links = seed.dimensions.map((key) => ({ learning_item_id: itemId, dimension_id: dimensionByKey.get(key) }));
    const linkRes = await admin
      .from("learning_item_dimensions")
      .upsert(links, { onConflict: "learning_item_id,dimension_id", ignoreDuplicates: true });
    if (linkRes.error) throw linkRes.error;

    const pub = await admin
      .from("learning_items")
      .update({ publication_status: "published", is_published: true, updated_at: new Date().toISOString() })
      .eq("id", itemId)
      .select("id,slug,sequence_number,publication_status,is_published")
      .single();
    if (pub.error) throw pub.error;
    out.push({ slug: pub.data.slug, sequence_number: pub.data.sequence_number, status: "published" });
  }
  return out;
}

/**
 * Part 7 Step 5: synthetic module-page content for the five zz-lib modules.
 * Content columns only: slug, code, sequence, status and approval are never
 * written. No YouTube id is set (a real one is added through the admin screen).
 */
const LEARNING_CONTENT_TYPES = {
  902: ["established_science", "practical_exercise"],
  903: ["ancient_wisdom"],
  904: ["emerging_research", "expert_experience"],
  905: ["philosophical_interpretation"],
  906: ["practical_exercise"]
};
const LEARNING_CONTENT_EXPERT_SEQUENCE = 904;
const REAL_PRACTICE_SLUGS = require("../api/_lib/practice-landing-service.js").CATALOG.map(function (p) {
  return p.slug;
});

function buildLearningContent(seed) {
  if (LIBRARY_MODULE_SEQUENCES.indexOf(seed.sequence) === -1 || !/^zz-lib-/.test(seed.slug)) {
    throw new Error("learning content seeds must use zz-lib- slugs and sequences 902-906");
  }
  const n = seed.sequence;
  const hindi = seed.language === "hi";
  const expert = n === LEARNING_CONTENT_EXPERT_SEQUENCE;
  const written = hindi
    ? [
        "## zz परीक्षण शीर्षक " + n,
        "",
        "यह मॉड्यूल पृष्ठ की जाँच के लिए **कृत्रिम परीक्षण पाठ** है। यह वास्तविक अधिगम सामग्री नहीं है।",
        "",
        "- zz परीक्षण बिंदु एक",
        "- zz परीक्षण बिंदु दो",
        "- zz परीक्षण बिंदु तीन",
        "",
        "यह [zz परीक्षण लिंक](https://example.com/zz-test-" + n + ") सुरक्षित रूप से खुलना चाहिए।"
      ]
    : [
        "## zz Test heading " + n,
        "",
        "This is **synthetic TEST text** for checking the module page. It is not real learning content.",
        "",
        "- zz test point one",
        "- zz test point two",
        "- zz test point three",
        "",
        "This [zz test link](https://example.com/zz-test-" + n + ") should open safely in a new tab."
      ];
  return {
    written_content: written.join("\n"),
    key_insights: hindi
      ? ["zz परीक्षण अंतर्दृष्टि एक (TEST)", "zz परीक्षण अंतर्दृष्टि दो (TEST)", "zz परीक्षण अंतर्दृष्टि तीन (TEST)"]
      : ["zz Test insight one (TEST).", "zz Test insight two (TEST).", "zz Test insight three (TEST)."],
    reflection_questions: hindi
      ? ["zz परीक्षण प्रश्न एक? (TEST)", "zz परीक्षण प्रश्न दो? (TEST)"]
      : ["zz Test question one? (TEST)", "zz Test question two? (TEST)"],
    daily_action: hindi ? "zz परीक्षण दैनिक क्रिया (TEST)।" : "zz Test daily action for checking the page (TEST).",
    references_list: hindi
      ? ["zz परीक्षण संदर्भ एक (TEST) https://example.com/zz-reference-" + n, "zz परीक्षण संदर्भ दो, केवल पाठ (TEST)"]
      : ["zz Test reference one (TEST) https://example.com/zz-reference-" + n, "zz Test reference two, text only (TEST)."],
    knowledge_types: LEARNING_CONTENT_TYPES[n].slice(),
    expert_review_required: expert,
    expert_type: expert ? "other" : null,
    expert_reviewer_name: expert ? "zz Test Expert Reviewer" : null
  };
}

/**
 * Fills the zz-lib modules with content and adds two link rows. Refuses unless
 * all five exist as zz-lib modules on 902–906. Safe to re-run: the same values
 * are written again and links use ON CONFLICT DO NOTHING.
 */
async function seedLearningContent(admin) {
  const slugs = LIBRARY_MODULE_SEEDS.map((s) => s.slug);
  const found = await admin
    .from("learning_items")
    .select("id,slug,item_kind,sequence_number,publication_status")
    .in("slug", slugs);
  if (found.error) {
    throw new Error("Part 7 tables are missing on this project. Apply the Part 7 migrations to csl-test first.");
  }
  const bySlug = new Map((found.data || []).map((r) => [r.slug, r]));
  for (const seed of LIBRARY_MODULE_SEEDS) {
    const row = bySlug.get(seed.slug);
    if (!row) throw new Error("Refusing: " + seed.slug + " is missing. Run --learning-modules first.");
    if (row.item_kind !== "module" || Number(row.sequence_number) !== seed.sequence) {
      throw new Error("Refusing: " + seed.slug + " exists with a different kind or sequence.");
    }
  }

  const modules = [];
  for (const seed of LIBRARY_MODULE_SEEDS) {
    const row = bySlug.get(seed.slug);
    const upd = await admin
      .from("learning_items")
      .update(Object.assign(buildLearningContent(seed), { updated_at: new Date().toISOString() }))
      .eq("id", row.id)
      .eq("slug", seed.slug)
      .eq("item_kind", "module")
      .eq("sequence_number", seed.sequence)
      .select("id,slug,publication_status")
      .single();
    if (upd.error) throw upd.error;
    modules.push({ slug: upd.data.slug, publication_status: upd.data.publication_status, content: "filled" });
  }

  const practicesRes = await admin
    .from("practices")
    .select("id,slug,publication_status,is_published")
    .eq("publication_status", "published")
    .eq("is_published", true)
    .order("slug", { ascending: true })
    .limit(500);
  if (practicesRes.error) throw practicesRes.error;
  const practice = (practicesRes.data || []).find(function (p) {
    return /^test-/.test(String(p.slug || "")) && REAL_PRACTICE_SLUGS.indexOf(p.slug) === -1;
  });
  const understanding = bySlug.get("zz-lib-understanding");
  let practiceLink = null;
  if (practice) {
    const link = await admin
      .from("learning_item_practices")
      .upsert(
        { learning_item_id: understanding.id, practice_id: practice.id },
        { onConflict: "learning_item_id,practice_id", ignoreDuplicates: true }
      );
    if (link.error) throw link.error;
    practiceLink = { module: understanding.slug, practice: practice.slug };
  }

  const related = await admin
    .from("learning_item_related")
    .upsert(
      { learning_item_id: bySlug.get("zz-lib-living").id, related_item_id: bySlug.get("zz-lib-meaning").id },
      { onConflict: "learning_item_id,related_item_id", ignoreDuplicates: true }
    );
  if (related.error) throw related.error;

  return {
    modules: modules,
    practice_link: practiceLink,
    practice_link_note: practiceLink
      ? null
      : "No published test- practice found on this project, so zz-lib-understanding is not linked to a practice.",
    related_link: { module: "zz-lib-living", related: "zz-lib-meaning" }
  };
}

// ---------------------------------------------------------------------------
// Part 8 test experts (--experts). APP_ENV=test and the csl-test ref only.
// Every row is "zz ... (TEST)". Fees here are approved only because these are
// zz test rows; they are not real prices. Nothing is booked.
// ---------------------------------------------------------------------------

const EXPERT_SEED_ACCOUNTS = [
  {
    key: "expert_yoga",
    email: "test.expert.yoga@curesoullife.test",
    display_name: "zz Yoga Expert (TEST)",
    roles: [{ role: "expert" }],
    persona: null
  },
  {
    key: "expert_ayurveda",
    email: "test.expert.ayurveda@curesoullife.test",
    display_name: "zz Ayurveda Educator (TEST)",
    roles: [{ role: "expert" }],
    persona: null
  },
  {
    key: "expert_doctor",
    email: "test.expert.doctor@curesoullife.test",
    display_name: "zz Ayurveda Doctor (TEST)",
    roles: [{ role: "expert" }],
    persona: null
  }
];

const TEST_LEGAL_ENTITY = { code: "zz-test-entity", legal_name: "zz Test Entity (TEST)", country_code: "IN" };
const TEST_FEE_PAISE = 49900;
const TEST_SERVICE_NOTE = "zz test row (TEST). Fee approved for testing only; not a real price.";
const TEST_FREE_NOTE = "zz test row (TEST).";
const EXPERT_RULE_DAYS = [1, 2, 3, 4, 5, 6];
const EXPERT_RULES = [
  { slot_kind: "free", start_local: "10:30:00", end_local: "11:50:00" },
  { slot_kind: "paid", start_local: "14:00:00", end_local: "15:20:00" }
];

const EXPERT_SEEDS = [
  {
    account: "expert_yoga",
    slug: "zz-yoga-expert",
    display_name: "zz Yoga Expert (TEST)",
    professional_title: "zz Yoga guide (TEST)",
    languages: ["en", "hi"],
    categories: ["yoga"],
    credentials: [
      { credential_kind: "qualification", title: "zz Yoga teaching qualification (TEST)", issuing_authority: "zz Test Board (TEST)", registration_number: null }
    ],
    services: [
      { service_code: "zz-yoga-initial-guidance", title: "Initial Yoga Guidance (TEST)", category: "yoga", service_kind: "wellness", duration_minutes: 15, buffer_minutes: 5, is_free: true },
      { service_code: "zz-yoga-personalized-session", title: "Personalized Yoga Session (TEST)", category: "yoga", service_kind: "wellness", duration_minutes: 30, buffer_minutes: 10, is_free: false }
    ]
  },
  {
    account: "expert_ayurveda",
    slug: "zz-ayurveda-educator",
    display_name: "zz Ayurveda Educator (TEST)",
    professional_title: "zz Ayurveda lifestyle educator (TEST)",
    languages: ["en", "hi"],
    categories: ["ayurveda"],
    credentials: [
      { credential_kind: "qualification", title: "zz Ayurveda lifestyle qualification (TEST)", issuing_authority: "zz Test Board (TEST)", registration_number: null }
    ],
    services: [
      { service_code: "zz-ayurveda-initial-lifestyle-guidance", title: "Initial Ayurveda Lifestyle Guidance (TEST)", category: "ayurveda", service_kind: "wellness", duration_minutes: 15, buffer_minutes: 5, is_free: true },
      { service_code: "zz-ayurveda-personalized-session", title: "Personalized Ayurveda Session (TEST)", category: "ayurveda", service_kind: "wellness", duration_minutes: 30, buffer_minutes: 10, is_free: false }
    ]
  },
  {
    account: "expert_doctor",
    slug: "zz-ayurveda-doctor",
    display_name: "zz Ayurveda Doctor (TEST)",
    professional_title: "zz Ayurveda practitioner (TEST)",
    languages: ["en"],
    categories: ["ayurveda"],
    practitioner: true,
    credentials: [
      {
        credential_kind: "registration",
        title: "zz Ayurveda practitioner registration (TEST)",
        issuing_authority: "zz Test Registration Board (TEST)",
        registration_number: "ZZ-TEST-0001"
      }
    ],
    services: [
      // Stays unbookable: the medical switch in appointment_settings is OFF.
      { service_code: "zz-ayurveda-medical-consultation", title: "Ayurveda Medical Consultation (TEST)", category: "ayurveda", service_kind: "medical", duration_minutes: 30, buffer_minutes: 10, is_free: false }
    ]
  }
];

const EXPERT_COLUMNS_SEED = "id,user_id,slug,display_name,status,is_registered_practitioner,is_test";
const CREDENTIAL_COLUMNS_SEED = "id,expert_id,title,verification_status";
const SERVICE_COLUMNS_SEED = "id,service_code,expert_id";
const RULE_COLUMNS_SEED = "id,expert_id,weekday,slot_kind,start_local,end_local";

function assertTestSeedRow(seed) {
  if (!/^zz .+ \(TEST\)$/.test(seed.display_name) || !/^zz-/.test(seed.slug)) {
    throw new Error("Refusing: expert seeds must be zz ... (TEST) with a zz- slug.");
  }
  seed.services.forEach(function (s) {
    if (!/^zz-/.test(s.service_code) || !/\(TEST\)$/.test(s.title)) {
      throw new Error("Refusing: expert service seeds must be zz- codes with (TEST) titles.");
    }
  });
}

async function ensureTestLegalEntity(admin) {
  const found = await admin.from("legal_entities").select("id,code,legal_name").eq("code", TEST_LEGAL_ENTITY.code).maybeSingle();
  if (found.error) throw found.error;
  if (found.data) return found.data;
  const created = await admin.from("legal_entities").insert(Object.assign({ is_active: true }, TEST_LEGAL_ENTITY)).select("id,code,legal_name").single();
  if (created.error) throw created.error;
  return created.data;
}

async function ensureTestExpert(admin, seed, userId, verifierUserId, nowIso) {
  const found = await admin.from("experts").select(EXPERT_COLUMNS_SEED).eq("slug", seed.slug).maybeSingle();
  if (found.error) {
    if (found.error.code === "42P01") throw new Error("Part 8 tables are missing on this project. Apply the Part 8 migrations to csl-test first.");
    throw found.error;
  }
  let expert = found.data;
  if (expert && expert.user_id !== userId) {
    throw new Error("Refusing: " + seed.slug + " is linked to a different member account.");
  }
  if (expert && !expert.is_test) throw new Error("Refusing: " + seed.slug + " exists and is not a test expert.");
  const profile = {
    display_name: seed.display_name,
    professional_title: seed.professional_title,
    bio_markdown: "zz Test profile for automated and manual testing only (TEST). Not a real person.",
    languages: seed.languages,
    categories: seed.categories,
    timezone: "Asia/Kolkata"
  };
  if (!expert) {
    const created = await admin
      .from("experts")
      .insert(Object.assign({ user_id: userId, slug: seed.slug, status: "draft", is_test: true, created_by: verifierUserId }, profile))
      .select(EXPERT_COLUMNS_SEED)
      .single();
    if (created.error) throw created.error;
    expert = created.data;
  } else {
    const updated = await admin.from("experts").update(profile).eq("id", expert.id).select(EXPERT_COLUMNS_SEED).single();
    if (updated.error) throw updated.error;
    expert = updated.data;
  }

  for (const cred of seed.credentials) {
    const existing = await admin
      .from("expert_credentials")
      .select(CREDENTIAL_COLUMNS_SEED)
      .eq("expert_id", expert.id)
      .eq("title", cred.title)
      .maybeSingle();
    if (existing.error) throw existing.error;
    let row = existing.data;
    if (!row) {
      const created = await admin
        .from("expert_credentials")
        .insert(Object.assign({ expert_id: expert.id, verification_status: "pending", show_on_profile: false }, cred))
        .select(CREDENTIAL_COLUMNS_SEED)
        .single();
      if (created.error) throw created.error;
      row = created.data;
    }
    if (row.verification_status !== "verified") {
      const verified = await admin
        .from("expert_credentials")
        .update({ verification_status: "verified", verified_by: verifierUserId, verified_at: nowIso, show_on_profile: true })
        .eq("id", row.id)
        .select(CREDENTIAL_COLUMNS_SEED)
        .single();
      if (verified.error) throw verified.error;
    }
  }

  const patch = {};
  if (seed.practitioner && !expert.is_registered_practitioner) patch.is_registered_practitioner = true;
  if (expert.status !== "active") Object.assign(patch, { status: "active", verified_by: verifierUserId, verified_at: nowIso });
  if (Object.keys(patch).length) {
    const updated = await admin.from("experts").update(patch).eq("id", expert.id).select(EXPERT_COLUMNS_SEED).single();
    if (updated.error) throw updated.error;
    expert = updated.data;
  }
  return expert;
}

async function ensureTestServices(admin, seed, expert, legalEntityId) {
  const out = [];
  for (const s of seed.services) {
    const existing = await admin.from("expert_services").select(SERVICE_COLUMNS_SEED).eq("service_code", s.service_code).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data && existing.data.expert_id !== expert.id) {
      throw new Error("Refusing: service " + s.service_code + " belongs to another expert.");
    }
    const row = Object.assign({}, s, {
      expert_id: expert.id,
      summary: s.is_free ? TEST_FREE_NOTE : TEST_SERVICE_NOTE,
      fee_paise: s.is_free ? null : TEST_FEE_PAISE,
      fee_approved: !s.is_free,
      legal_entity_id: s.is_free ? null : legalEntityId,
      requires_intake: true,
      is_active: true
    });
    const saved = await admin.from("expert_services").upsert(row, { onConflict: "service_code" }).select(SERVICE_COLUMNS_SEED).single();
    if (saved.error) throw saved.error;
    out.push(saved.data.service_code);
  }
  return out;
}

async function ensureTestRules(admin, expert) {
  let created = 0;
  for (const weekday of EXPERT_RULE_DAYS) {
    for (const rule of EXPERT_RULES) {
      const existing = await admin
        .from("expert_availability_rules")
        .select(RULE_COLUMNS_SEED)
        .eq("expert_id", expert.id)
        .eq("weekday", weekday)
        .eq("slot_kind", rule.slot_kind)
        .eq("start_local", rule.start_local)
        .limit(1);
      if (existing.error) throw existing.error;
      if ((existing.data || []).length) continue;
      const inserted = await admin
        .from("expert_availability_rules")
        .insert({
          expert_id: expert.id,
          weekday: weekday,
          start_local: rule.start_local,
          end_local: rule.end_local,
          timezone: "Asia/Kolkata",
          slot_kind: rule.slot_kind,
          is_active: true
        })
        .select(RULE_COLUMNS_SEED)
        .single();
      if (inserted.error) throw inserted.error;
      created += 1;
    }
  }
  return created;
}

/**
 * Creates or refreshes the three test experts. accountIds maps the seed account
 * key to its users.id. The verifier is the test admin, never the expert.
 * Safe to run twice: looks up by slug, title, service code and rule slot first.
 */
async function seedTestExperts(admin, accountIds, verifierUserId, nowIso) {
  if (!verifierUserId) throw new Error("Test admin account not found. Run npm run seed:test once first.");
  EXPERT_SEEDS.forEach(assertTestSeedRow);
  const entity = await ensureTestLegalEntity(admin);
  const results = [];
  for (const seed of EXPERT_SEEDS) {
    const userId = accountIds[seed.account];
    if (!userId) throw new Error("Missing test account for " + seed.account);
    if (userId === verifierUserId) throw new Error("Refusing: an expert cannot verify themselves.");
    const expert = await ensureTestExpert(admin, seed, userId, verifierUserId, nowIso || new Date().toISOString());
    const services = await ensureTestServices(admin, seed, expert, entity.id);
    const rulesCreated = await ensureTestRules(admin, expert);
    results.push({
      key: seed.account,
      expert_id: expert.id,
      slug: expert.slug,
      status: expert.status,
      registered_practitioner: !!expert.is_registered_practitioner,
      services: services,
      rules_created: rulesCreated
    });
  }
  return { legal_entity: { id: entity.id, code: entity.code }, experts: results };
}

function mergeTestUsersFile(outFile, rows, summary, host) {
  let payload = {};
  if (fs.existsSync(outFile)) {
    try {
      payload = JSON.parse(fs.readFileSync(outFile, "utf8")) || {};
    } catch (_err) {
      payload = {};
    }
  }
  const keys = rows.map(function (r) {
    return r.key;
  });
  payload.ok = true;
  payload.app_env = "test";
  payload.supabase_host = host;
  payload.accounts = (payload.accounts || []).filter(function (a) {
    return keys.indexOf(a.key) === -1;
  }).concat(rows);
  payload.experts_seed = Object.assign({ generated_at: new Date().toISOString() }, summary, {
    two_step: "Not pre-enrolled, as with the existing staff seeds: each expert account sets up two-step sign-in at its first sign-in."
  });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), "utf8");
}

async function mainExperts() {
  const host = refuseUnlessTest();
  const ref = refuseUnlessCslTest(host, process.argv.slice(2), process.env, "test experts");
  const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const store = createSupabaseAuthStore(admin);
  const adminAccount = OPS_ACCOUNTS.find((a) => a.key === "admin");
  const adminContact = await store.findVerifiedContactByEmail(adminAccount.email);
  if (!adminContact || !adminContact.user_id) {
    throw new Error("Test admin account not found. Run npm run seed:test once first.");
  }
  const rows = [];
  const accountIds = {};
  for (const account of EXPERT_SEED_ACCOUNTS) {
    const row = await ensureAccount(admin, store, account, makePassword());
    rows.push(row);
    accountIds[account.key] = row.user_id;
  }
  const summary = await seedTestExperts(admin, accountIds, adminContact.user_id);
  const outFile = path.join(root, "tmp", "test-users.json");
  mergeTestUsersFile(outFile, rows, summary, host);
  // Logins (emails and passwords) are only in tmp/test-users.json, never printed.
  console.log(
    JSON.stringify(
      {
        ok: true,
        supabase_ref: ref,
        credentials_file: path.relative(root, outFile),
        legal_entity: summary.legal_entity.code,
        experts: summary.experts
      },
      null,
      2
    )
  );
}

async function mainLearningContent() {
  const host = refuseUnlessTest();
  const ref = refuseUnlessCslTest(host, process.argv.slice(2), process.env);
  const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const result = await seedLearningContent(admin);
  console.log(JSON.stringify(Object.assign({ ok: true, supabase_ref: ref }, result), null, 2));
}

async function mainLibraryModules() {
  const host = refuseUnlessTest();
  const ref = refuseUnlessCslTest(host, process.argv.slice(2), process.env);
  const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const store = createSupabaseAuthStore(admin);
  const adminAccount = OPS_ACCOUNTS.find((a) => a.key === "admin");
  const contact = await store.findVerifiedContactByEmail(adminAccount.email);
  if (!contact || !contact.user_id) {
    throw new Error("Test admin account not found. Run npm run seed:test once first.");
  }
  const modules = await seedLibraryTestModules(admin, contact.user_id);
  console.log(JSON.stringify({ ok: true, supabase_ref: ref, learning_modules: modules }, null, 2));
}

async function main() {
  const host = refuseUnlessTest();
  const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const store = createSupabaseAuthStore(admin);

  // Ops accounts first so test.admin exists in public.users for practice_media.approved_by.
  const results = [];
  for (const account of OPS_ACCOUNTS) {
    const password = makePassword();
    const row = await ensureAccount(admin, store, account, password);
    results.push(row);
  }
  const adminRow = results.find(function (r) {
    return r.key === "admin";
  });
  if (!adminRow || !adminRow.user_id) {
    throw new Error("test admin account missing after seed");
  }

  // Shared catalogue so all six personas reference the same rows.
  const catalog = await seedSharedCatalog(admin, adminRow.user_id);

  for (const account of PERSONA_ACCOUNTS) {
    const password = makePassword();
    const row = await ensureAccount(admin, store, account, password);
    results.push(row);
  }

  const expert = results.find(function (r) {
    return r.key === "expert";
  });
  for (const row of results) {
    if (!row.persona) continue;
    row.persona_seed = await seedPersonaRows(admin, store, row, catalog, expert && expert.user_id);
  }

  const outDir = path.join(root, "tmp");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "test-users.json");
  const payload = {
    ok: true,
    app_env: "test",
    supabase_host: host,
    generated_at: new Date().toISOString(),
    login: {
      password: "POST /api/auth/sign-in with email + password (passwords live in Supabase Auth only)"
    },
    catalog: {
      practices: catalog.practices.map(function (p) {
        return { id: p.id, slug: p.slug, title: p.title };
      }),
      learning_items: catalog.learningItems.map(function (p) {
        return { id: p.id, slug: p.slug, title: p.title };
      }),
      featured_schedule_days: catalog.schedule.length
    },
    accounts: results
  };
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), "utf8");

  // Part 05: import DRAFT question bank and activate only in APP_ENV=test.
  let checkinBank = null;
  try {
    const { spawnSync } = await import("node:child_process");
    const importResult = spawnSync(
      process.execPath,
      [path.join(root, "scripts/import-checkin-question-bank.mjs"), "--activate-for-test"],
      { cwd: root, env: process.env, encoding: "utf8" }
    );
    if (importResult.status === 0) {
      try {
        checkinBank = JSON.parse(String(importResult.stdout || "").trim() || "null");
      } catch (_err) {
        checkinBank = { ok: true, raw: true };
      }
    } else {
      checkinBank = {
        ok: false,
        error: String(importResult.stderr || importResult.stdout || "import_failed").slice(0, 300)
      };
    }
  } catch (err) {
    checkinBank = { ok: false, error: String(err && err.message ? err.message : err).slice(0, 300) };
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        supabase_host: host,
        credentials_file: path.relative(root, outFile),
        checkin_question_bank: checkinBank,
        catalog: payload.catalog,
        accounts: results.map(function (r) {
          return {
            key: r.key,
            email: r.email,
            password: r.password,
            display_name: r.display_name,
            display_id: r.display_id,
            roles: r.roles,
            persona: r.persona,
            persona_seed: r.persona_seed || null
          };
        })
      },
      null,
      2
    )
  );
}

export {
  PRACTICE_SEEDS,
  buildTestPracticeMediaRow,
  seedTestPracticesPublished,
  seedSharedCatalog,
  LIBRARY_MODULE_SEEDS,
  LIBRARY_MODULE_SEQUENCES,
  refuseUnlessTest,
  refuseUnlessCslTest,
  buildLibraryModuleDraft,
  seedLibraryTestModules,
  LEARNING_CONTENT_TYPES,
  REAL_PRACTICE_SLUGS,
  buildLearningContent,
  seedLearningContent,
  EXPERT_SEED_ACCOUNTS,
  EXPERT_SEEDS,
  EXPERT_RULES,
  EXPERT_RULE_DAYS,
  TEST_LEGAL_ENTITY,
  seedTestExperts,
  mergeTestUsersFile
};

const isDirectRun =
  process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
if (isDirectRun) {
  const run = process.argv.includes("--experts")
    ? mainExperts
    : process.argv.includes("--learning-content")
      ? mainLearningContent
      : process.argv.includes("--learning-modules")
        ? mainLibraryModules
        : main;
  run().catch(function (err) {
    console.error(String(err && err.message ? err.message : err));
    process.exit(1);
  });
}
