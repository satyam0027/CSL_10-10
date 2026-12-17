/**
 * Practice history against a PostgREST-style store double.
 * Memory-store tests cannot catch unknown columns or empty in.() filters.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test, beforeEach } from "node:test";

const require = createRequire(import.meta.url);
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createSupabaseAuthStore } = require("../../api/_lib/auth-store-supabase.js");
const { resetRuntimeForTests, SESSION_COOKIE } = require("../../api/_lib/runtime.js");
const { issueCsrf, CSRF_COOKIE, CSRF_HEADER } = require("../../api/_lib/csrf.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const memberRouter = require("../../api/member/[...path].js");

const UA = "Mozilla/5.0 PracticeHistorySupabaseTest";
const DEVICE = "d_historysupabase01";
const PRACTICE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PRACTICE_SLUG = "sleep-body-scan";

const TABLE_COLUMNS = {
  practices: [
    "id",
    "slug",
    "title",
    "summary",
    "duration_seconds",
    "is_published",
    "sort_order",
    "metadata",
    "created_at",
    "updated_at",
    "category",
    "language",
    "difficulty",
    "access_level",
    "publication_status",
    "publish_date",
    "precautions",
    "preparation"
  ],
  content_progress: [
    "id",
    "user_id",
    "content_kind",
    "content_key",
    "progress_pct",
    "completed_at",
    "last_position",
    "metadata",
    "updated_at",
    "content_id",
    "position_seconds",
    "completed",
    "completed_on",
    "playback_seconds"
  ],
  saved_items: ["id", "user_id", "item_kind", "item_id", "item_key", "saved_at", "metadata"],
  product_entitlements: [
    "id",
    "user_id",
    "product_id",
    "source",
    "starts_at",
    "ends_at",
    "created_at",
    "status",
    "purchase_reference",
    "usage_limit",
    "usage_count"
  ]
};

const env = {
  otpPepper: "practice-history-supabase-pepper",
  sessionSecret: "practice-history-supabase-session",
  csrfSecret: "practice-history-supabase-csrf",
  sessionDays: 30,
  staffSessionHours: 8,
  cookieSecure: false,
  supportEmail: "curesoullife@gmail.com",
  supportUrl: "/contact",
  deliveryMode: "stub_ok",
  isProduction: false,
  emailConfirmRequired: false,
  minPasswordLength: 8
};

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(body) {
      this.body = body;
    }
  };
}

function parseBody(res) {
  return JSON.parse(res.body || "{}");
}

function unknownColumns(table, select) {
  if (!select || select === "*") return [];
  const allowed = TABLE_COLUMNS[table] || [];
  return String(select)
    .split(",")
    .map(function (part) {
      return part.trim();
    })
    .filter(function (col) {
      return col && allowed.indexOf(col) === -1;
    });
}

function parseInValues(filter, column) {
  const marker = column + ".in.(";
  const start = String(filter || "").indexOf(marker);
  if (start === -1) return null;
  const from = start + marker.length;
  const end = String(filter).indexOf(")", from);
  if (end === -1) return { empty: false, values: [], raw: "" };
  const raw = String(filter).slice(from, end);
  if (!raw.trim()) return { empty: true, values: [], raw: raw };
  const values = [];
  const re = /"((?:\\.|[^"\\])*)"|([^,]+)/g;
  let match;
  while ((match = re.exec(raw))) {
    if (match[1] != null) {
      values.push(match[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
    } else {
      values.push(String(match[2] || "").trim());
    }
  }
  return { empty: false, values: values, raw: raw };
}

function createPostgrestDouble(seed) {
  const tables = {
    practices: (seed && seed.practices) || [],
    content_progress: (seed && seed.content_progress) || [],
    saved_items: (seed && seed.saved_items) || [],
    product_entitlements: (seed && seed.product_entitlements) || []
  };
  const recorded = {
    selects: [],
    orFilters: [],
    fromTables: []
  };

  function from(table) {
    recorded.fromTables.push(table);
    const state = {
      table: table,
      select: "*",
      filters: [],
      orFilter: null,
      limit: null,
      error: null
    };

    function execute() {
      if (state.error) return { data: null, error: state.error };
      let rows = (tables[table] || []).slice();
      state.filters.forEach(function (filter) {
        rows = rows.filter(function (row) {
          return row[filter.col] === filter.val;
        });
      });
      if (state.orFilter) {
        const ids = parseInValues(state.orFilter, "id");
        const slugs = parseInValues(state.orFilter, "slug");
        rows = rows.filter(function (row) {
          const idHit = ids && ids.values.indexOf(String(row.id)) !== -1;
          const slugHit = slugs && slugs.values.indexOf(String(row.slug)) !== -1;
          return !!(idHit || slugHit);
        });
      }
      if (state.limit != null) rows = rows.slice(0, state.limit);
      if (state.select && state.select !== "*") {
        const cols = state.select.split(",").map(function (part) {
          return part.trim();
        });
        rows = rows.map(function (row) {
          const out = {};
          cols.forEach(function (col) {
            out[col] = row[col];
          });
          return out;
        });
      }
      return { data: rows, error: null };
    }

    const api = {
      select(cols) {
        recorded.selects.push({ table: table, cols: cols });
        const unknown = unknownColumns(table, cols);
        if (unknown.length) {
          state.error = {
            code: "42703",
            message: "column " + table + "." + unknown[0] + " does not exist"
          };
        }
        state.select = cols;
        return api;
      },
      eq(col, val) {
        state.filters.push({ col: col, val: val });
        return api;
      },
      or(filter) {
        recorded.orFilters.push(filter);
        if (/\.in\.\(\s*\)/.test(String(filter || ""))) {
          state.error = {
            code: "PGRST100",
            message: "failed to parse filter (empty in.())"
          };
        }
        state.orFilter = filter;
        return api;
      },
      order() {
        return api;
      },
      limit(n) {
        state.limit = n;
        return api;
      },
      then(resolve, reject) {
        return Promise.resolve(execute()).then(resolve, reject);
      }
    };
    return api;
  }

  return {
    recorded: recorded,
    tables: tables,
    from: from
  };
}

describe("practice history supabase store double", () => {
  test("ids only, slugs only, both, and neither against PostgREST rules", async () => {
    const fake = createPostgrestDouble({
      practices: [
        {
          id: PRACTICE_ID,
          slug: PRACTICE_SLUG,
          title: "Sleep Body Scan",
          duration_seconds: 720,
          access_level: "open",
          publication_status: "published"
        }
      ]
    });
    const store = createSupabaseAuthStore(fake);

    const neither = await store.listPracticesByIdsOrSlugs({ ids: [], slugs: [] });
    assert.deepEqual(neither, []);
    assert.equal(fake.recorded.orFilters.length, 0);
    assert.equal(fake.recorded.fromTables.indexOf("practices"), -1);

    const idsOnly = await store.listPracticesByIdsOrSlugs({
      ids: [PRACTICE_ID],
      slugs: []
    });
    assert.equal(idsOnly.length, 1);
    assert.equal(idsOnly[0].slug, PRACTICE_SLUG);
    assert.equal(fake.recorded.orFilters.length, 1);
    assert.match(fake.recorded.orFilters[0], new RegExp('id\\.in\\.\\("' + PRACTICE_ID + '"\\)'));
    assert.doesNotMatch(fake.recorded.orFilters[0], /slug\.in\./);
    assert.doesNotMatch(fake.recorded.orFilters[0], /in\.\(\)/);

    const slugsOnly = await store.listPracticesByIdsOrSlugs({
      ids: [],
      slugs: [PRACTICE_SLUG]
    });
    assert.equal(slugsOnly.length, 1);
    assert.equal(slugsOnly[0].id, PRACTICE_ID);
    assert.equal(fake.recorded.orFilters.length, 2);
    assert.match(fake.recorded.orFilters[1], /slug\.in\.\("sleep-body-scan"\)/);
    assert.doesNotMatch(fake.recorded.orFilters[1], /id\.in\./);
    assert.doesNotMatch(fake.recorded.orFilters[1], /slug\.in\.\(sleep-body-scan\)/);

    const both = await store.listPracticesByIdsOrSlugs({
      ids: [PRACTICE_ID],
      slugs: [PRACTICE_SLUG]
    });
    assert.equal(both.length, 1);
    assert.equal(fake.recorded.orFilters.length, 3);
    assert.match(
      fake.recorded.orFilters[2],
      /id\.in\.\("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"\),slug\.in\.\("sleep-body-scan"\)/
    );

    fake.recorded.selects.forEach(function (entry) {
      if (entry.table !== "practices") return;
      assert.equal(
        entry.cols,
        "id,slug,title,duration_seconds,access_level,publication_status"
      );
      assert.equal(String(entry.cols).indexOf("product_sku"), -1);
    });
  });

  test("unknown practices column and empty in.() fail like PostgREST", async () => {
    const fake = createPostgrestDouble({ practices: [] });
    const missing = await fake
      .from("practices")
      .select("id,slug,product_sku");
    assert.equal(missing.error.code, "42703");
    assert.match(missing.error.message, /practices\.product_sku does not exist/);

    const emptyIn = await fake.from("practices").select("id,slug").or("slug.in.()");
    assert.equal(emptyIn.error.code, "PGRST100");
  });
});

describe("practice history GET through supabase store double", () => {
  let memory;
  let lastCode;
  let member;
  let fake;

  async function register(email, name) {
    const runtime = require("../../api/_lib/runtime.js").getRuntime();
    const start = await runtime.auth.requestCode({ email, intent: "register", ip: "1.1.1.1" });
    await runtime.auth.verifyCode({
      email,
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: name,
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    const login = await runtime.auth.requestCode({ email, intent: "login", ip: "1.1.1.1" });
    const verified = await runtime.auth.verifyCode({
      email,
      intent: "login",
      code: lastCode,
      challenge_id: login.body.challenge_id,
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    const contact = await memory.findVerifiedContactByEmail(email);
    return {
      userId: contact.user_id,
      sessionToken: verified.sessionToken,
      csrf: issueCsrf(env.csrfSecret)
    };
  }

  function headersFor(row) {
    return {
      cookie:
        SESSION_COOKIE +
        "=" +
        row.sessionToken +
        "; " +
        CSRF_COOKIE +
        "=" +
        encodeURIComponent(row.csrf),
      "user-agent": UA,
      "x-csl-device-id": DEVICE,
      [CSRF_HEADER]: row.csrf
    };
  }

  async function call(req) {
    const res = mockRes();
    await memberRouter(req, res);
    return res;
  }

  beforeEach(async () => {
    memory = createMemoryAuthStore();
    lastCode = "";
    resetRuntimeForTests({
      env,
      store: memory,
      skipProductionAssert: true,
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      },
      randomDigits: () => "424242"
    });
    member = await register("history-supabase@example.test", "History Member");
    fake = createPostgrestDouble({
      practices: [
        {
          id: PRACTICE_ID,
          slug: PRACTICE_SLUG,
          title: "Sleep Body Scan",
          duration_seconds: 720,
          access_level: "open",
          publication_status: "published"
        }
      ],
      content_progress: [
        {
          user_id: member.userId,
          content_kind: "practice",
          content_key: PRACTICE_SLUG,
          content_id: PRACTICE_ID,
          progress_pct: 20,
          playback_seconds: 120,
          completed: false,
          updated_at: "2026-12-16T10:00:00.000Z"
        }
      ],
      saved_items: []
    });
    const supabase = createSupabaseAuthStore(fake);
    memory.listContentProgressForUser = supabase.listContentProgressForUser.bind(supabase);
    memory.listSavedItemsForUser = supabase.listSavedItemsForUser.bind(supabase);
    memory.listPracticesByIdsOrSlugs = supabase.listPracticesByIdsOrSlugs.bind(supabase);
  });

  test("GET practice-history loads a hyphenated slug through the real supabase store", async () => {
    const res = await call({
      method: "GET",
      url: "/api/member/activity?view=practice-history",
      query: { path: ["activity"], view: "practice-history" },
      headers: headersFor(member)
    });
    assert.equal(res.statusCode, 200, res.body);
    const body = parseBody(res);
    assert.equal(body.ok, true);
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].title, "Sleep Body Scan");
    assert.equal(body.items[0].slug, PRACTICE_SLUG);
    assert.ok(fake.recorded.orFilters.length >= 1);
    const filter = fake.recorded.orFilters[fake.recorded.orFilters.length - 1];
    assert.match(filter, /id\.in\.\("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"\)/);
    assert.match(filter, /slug\.in\.\("sleep-body-scan"\)/);
    assert.doesNotMatch(filter, /in\.\(\)/);
    const practiceSelects = fake.recorded.selects.filter(function (entry) {
      return entry.table === "practices";
    });
    assert.ok(practiceSelects.length >= 1);
    practiceSelects.forEach(function (entry) {
      assert.equal(String(entry.cols).indexOf("product_sku"), -1);
    });
  });
});
