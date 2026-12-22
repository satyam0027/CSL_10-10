/**
 * Part 6 Step 8 — public practice landing pages.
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
const { resetRuntimeForTests } = require("../../api/_lib/runtime.js");
const memberRouter = require("../../api/member/[...path].js");
const { applyLocalApiRewrites } = require("../../scripts/dev-server.mjs");

const STREAM_KEY = "practices/landing-secret/v1/stream.mp3";
const MASTER_KEY = "masters/landing-secret/v1/master.wav";
const BUCKET = "practice-audio-stream";

const env = {
  otpPepper: "practice-landing-pepper",
  sessionSecret: "practice-landing-session",
  csrfSecret: "practice-landing-csrf",
  sessionDays: 30,
  staffSessionHours: 8,
  cookieSecure: false,
  supportEmail: "curesoullife@gmail.com",
  supportUrl: "/contact",
  deliveryMode: "stub_ok",
  isProduction: false,
  emailConfirmRequired: false,
  minPasswordLength: 8,
  authRedirectBase: "https://curesoullife.org",
  siteUrl: "https://curesoullife.org"
};

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(body) {
      this.body = body == null ? "" : String(body);
    }
  };
}

function listVercelFunctions(dir, acc) {
  const out = acc || [];
  for (const name of fs.readdirSync(dir)) {
    if (name === "_lib" || name === "_routes") continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) listVercelFunctions(full, out);
    else if (name.endsWith(".js")) out.push(path.relative(root, full).replace(/\\/g, "/"));
  }
  return out;
}

function applyRewrites(urlPath) {
  const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
  for (const rule of vercel.rewrites || []) {
    const names = [];
    const pattern = rule.source.replace(/:([A-Za-z_]+)/g, function (_m, n) {
      names.push(n);
      return "([^/]+)";
    });
    const m = new RegExp("^" + pattern + "$").exec(urlPath);
    if (!m) continue;
    let dest = rule.destination;
    names.forEach(function (n, i) {
      dest = dest.replace(":" + n, m[i + 1]);
    });
    return dest;
  }
  return null;
}

async function seedPractice(store, fields) {
  const row = await store.createPractice({
    slug: fields.slug,
    title: fields.title || fields.slug,
    summary: fields.summary || "A short rest practice.",
    duration_seconds: fields.duration_seconds || 600,
    category: fields.category || "Rest & Sleep",
    language: fields.language || "en",
    difficulty: fields.difficulty || "beginner",
    access_level: fields.access_level || "open",
    preparation: fields.preparation || "Sit comfortably.",
    precautions: fields.precautions || "Stop if you feel unwell.",
    publication_status: "draft",
    is_published: false
  });
  await store.upsertPracticeMedia({
    practice_id: row.id,
    streaming_file_key: STREAM_KEY,
    master_file_key: MASTER_KEY,
    rights_confirmed: true,
    rights_notes: "internal rights note",
    approved_by: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
  });
  if (fields.publication_status && fields.publication_status !== "draft") {
    await store.updatePractice(row.id, {
      publication_status: fields.publication_status,
      is_published: fields.publication_status === "published"
    });
  }
  return store.getPracticeBySlug(fields.slug);
}

async function call(url) {
  const res = mockRes();
  const parsed = new URL(url, "https://curesoullife.org");
  const query = { path: "guided-practice" };
  parsed.searchParams.forEach(function (value, key) {
    query[key] = value;
  });
  await memberRouter(
    {
      method: "GET",
      url: parsed.pathname + parsed.search,
      query: query,
      headers: {}
    },
    res
  );
  return res;
}

describe("public practice landing pages", () => {
  let store;

  beforeEach(async () => {
    store = createMemoryAuthStore();
    resetRuntimeForTests({ store: store, env: env });
    await seedPractice(store, {
      slug: "published-rest",
      title: "Published Rest",
      summary: "Calm breathing for rest.",
      publication_status: "published",
      duration_seconds: 480,
      category: "Rest & Sleep",
      language: "en",
      difficulty: "beginner",
      preparation: "Sit with a straight spine.",
      precautions: "Stop if you feel dizzy."
    });
    await seedPractice(store, {
      slug: "draft-rest",
      title: "Draft Rest",
      summary: "Not ready.",
      publication_status: "draft"
    });
  });

  test("published page renders allow-listed fields in HTML", async () => {
    const res = await call("/api/member/guided-practice?slug=published-rest");
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"], /text\/html/);
    assert.match(res.body, /<title>Published Rest \| CureSoulLife<\/title>/);
    assert.match(res.body, /Calm breathing for rest/);
    assert.match(res.body, /8 min/);
    assert.match(res.body, /Rest &amp; Sleep/);
    assert.match(res.body, /beginner/);
    assert.match(res.body, /beginner · en/);
    assert.match(res.body, /Sit with a straight spine/);
    assert.match(res.body, /Safety and precautions/);
    assert.match(res.body, /Stop if you feel dizzy/);
    assert.match(res.body, /guided wellbeing exercise/);
    assert.match(res.body, /If you need urgent help, contact your local emergency services or someone you trust/);
    assert.match(res.body, /lang="hi"/);
    assert.match(res.body, /href="\/contact"/);
    assert.match(res.body, /Sign up free to listen/);
    assert.match(res.body, /Log in/);
    assert.match(
      res.body,
      /\/register\/\?return=%2Fapp%2Fpractices%2Fplayer%2F%3Fslug%3Dpublished-rest/
    );
    assert.match(res.body, /rel="canonical" href="https:\/\/curesoullife.org\/guided-practices\/published-rest\/"/);
    assert.match(res.body, /og:image" content="https:\/\/curesoullife.org\/assets\/logo.png"/);
    assert.match(res.body, /application\/ld\+json/);
    assert.doesNotMatch(res.body, /play_url|audio src|<audio/i);
  });

  test("draft page is noindex Coming Soon", async () => {
    const res = await call("/api/member/guided-practice?slug=draft-rest");
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["x-robots-tag"], "noindex");
    assert.match(res.body, /name="robots" content="noindex"/);
    assert.match(res.body, /Coming Soon/);
    assert.doesNotMatch(res.body, /Sign up free to listen/);
  });

  test("unknown slug is 404 and noindex", async () => {
    const res = await call("/api/member/guided-practice?slug=not-a-real-practice");
    assert.equal(res.statusCode, 404);
    assert.equal(res.headers["x-robots-tag"], "noindex");
    assert.match(res.body, /Coming Soon/);
  });

  test("no media key or bucket name appears in the HTML", async () => {
    const published = await call("/api/member/guided-practice?slug=published-rest");
    const draft = await call("/api/member/guided-practice?slug=draft-rest");
    for (const html of [published.body, draft.body]) {
      assert.equal(html.indexOf(STREAM_KEY), -1);
      assert.equal(html.indexOf(MASTER_KEY), -1);
      assert.equal(html.indexOf(BUCKET), -1);
      assert.equal(html.indexOf("practice-audio-masters"), -1);
      assert.equal(html.indexOf("internal rights note"), -1);
      assert.equal(html.indexOf("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), -1);
    }
  });

  test("database title is escaped", async () => {
    await seedPractice(store, {
      slug: "xss-rest",
      title: "<script>alert(1)</script>",
      summary: "<img src=x onerror=alert(1)>",
      publication_status: "published",
      preparation: "<b>prep</b>",
      precautions: "<iframe src=x>"
    });
    const res = await call("/api/member/guided-practice?slug=xss-rest");
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.indexOf("<script>alert(1)</script>"), -1);
    assert.match(res.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.equal(res.body.indexOf("<img src=x onerror=alert(1)>"), -1);
    assert.match(res.body, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(res.body, /&lt;b&gt;prep&lt;\/b&gt;/);
    assert.match(res.body, /&lt;iframe src=x&gt;/);
  });

  test("list shows Coming Soon only for unpublished practices", async () => {
    const res = await call("/api/member/guided-practice?view=list");
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /Listening is free with a free account|listening is free with a free account/);
    assert.match(res.body, /lang="hi"/);
    assert.match(res.body, /href="\/guided-practices\/published-rest\/"/);
    assert.doesNotMatch(res.body, /\/guided-practices\/yoga-nidra\/ ·|· \/guided-practices\/yoga-nidra\//);
    const publishedBlock = res.body.split("published-rest")[1] || "";
    assert.doesNotMatch(publishedBlock.slice(0, 180), /Coming Soon/);
    assert.match(res.body, /Coming Soon/);
  });

  test("sitemap lists a practice only when it is published", async () => {
    const res = await call("/api/member/guided-practice?view=sitemap");
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"], /xml/);
    assert.match(res.body, /\/guided-practices\/published-rest\//);
    assert.doesNotMatch(res.body, /\/guided-practices\/draft-rest\//);
  });

  test("routing test for public guided-practice rewrites and function count stays 9", () => {
    assert.equal(
      applyRewrites("/guided-practices/published-rest/"),
      "/api/member/guided-practice?path=guided-practice&slug=published-rest"
    );
    assert.equal(
      applyRewrites("/guided-practices/published-rest"),
      "/api/member/guided-practice?path=guided-practice&slug=published-rest"
    );
    assert.equal(
      applyRewrites("/guided-practices/"),
      "/api/member/guided-practice?path=guided-practice&view=list"
    );
    assert.equal(
      applyRewrites("/guided-practices/index.html"),
      "/api/member/guided-practice?path=guided-practice&view=list"
    );
    assert.equal(
      applyRewrites("/guided-practices/yoga-nidra/index.html"),
      "/api/member/guided-practice?path=guided-practice&slug=yoga-nidra"
    );
    assert.equal(
      applyRewrites("/sitemap.xml"),
      "/api/member/guided-practice?path=guided-practice&view=sitemap"
    );
    assert.equal(fs.existsSync(path.join(root, "sitemap.xml")), false);
    assert.equal(
      applyLocalApiRewrites("/guided-practices/published-rest/"),
      "/api/member/guided-practice?path=guided-practice&slug=published-rest"
    );
    assert.equal(
      applyLocalApiRewrites("/guided-practices/yoga-nidra/index.html"),
      "/api/member/guided-practice?path=guided-practice&slug=yoga-nidra"
    );

    const dest = applyRewrites("/guided-practices/published-rest/");
    const pathOnly = dest.split("?")[0];
    assert.equal(pathOnly.split("/").filter(Boolean).length, 3);

    const routerSrc = fs.readFileSync(path.join(root, "api/member/[...path].js"), "utf8");
    assert.match(routerSrc, /"guided-practice":\s*require/);

    const functions = listVercelFunctions(path.join(root, "api"));
    assert.equal(functions.length, 9, functions.join(", "));
  });

  test("sitemap keeps every indexable old URL, drops redirects and adds published practices", async () => {
    const redirected = [
      "https://curesoullife.org/practices/yoga-nidra",
      "https://curesoullife.org/practices/deep-sleep-meditation",
      "https://curesoullife.org/practices/sleep-body-scan",
      "https://curesoullife.org/practices/nervous-system-reset",
      "https://curesoullife.org/practices/grounding",
      "https://curesoullife.org/practices/progressive-muscle-relaxation",
      "https://curesoullife.org/practices/emotional-release",
      "https://curesoullife.org/practices/overthinking-reset",
      "https://curesoullife.org/practices/inner-silence-meditation",
      "https://curesoullife.org/practices/mental-clarity"
    ];
    const oldXml = [
      "https://curesoullife.org/",
      "https://curesoullife.org/curesoullife",
      "https://curesoullife.org/human-transformation",
      "https://curesoullife.org/human-operating-system",
      "https://curesoullife.org/knowledge",
      "https://curesoullife.org/research",
      "https://curesoullife.org/experiences",
      "https://curesoullife.org/experiences/stories",
      "https://curesoullife.org/guided-practices/",
      "https://curesoullife.org/community",
      "https://curesoullife.org/community/global-network",
      "https://curesoullife.org/about",
      "https://curesoullife.org/about/founder",
      "https://curesoullife.org/human-transformation/life-decoding",
      "https://curesoullife.org/experiences/retreats",
      "https://curesoullife.org/personal-guidance",
      "https://curesoullife.org/programs",
      "https://curesoullife.org/programs/life-reset-7",
      "https://curesoullife.org/programs/life-reset-one-day",
      "https://curesoullife.org/programs/inner-balance-transformation",
      "https://curesoullife.org/contact",
      "https://curesoullife.org/blog",
      "https://curesoullife.org/blog/how-to-understand-yourself-better",
      "https://curesoullife.org/blog/how-to-build-an-unbreakable-mindset",
      "https://curesoullife.org/blog/human-transformation-journey-of-self-discovery",
      "https://curesoullife.org/blog/how-to-stop-overthinking-and-find-mental-peace",
      "https://curesoullife.org/blog/how-to-let-go-of-the-past-and-move-forward",
      "https://curesoullife.org/blog/how-to-build-a-healthy-daily-routine",
      "https://curesoullife.org/blog/understanding-conscious-living",
      "https://curesoullife.org/blog/how-silence-can-help-you-understand-yourself-better",
      "https://curesoullife.org/blog/what-is-spiritual-wellness",
      "https://curesoullife.org/blog/mind-body-connection-explained",
      "https://curesoullife.org/blog/how-to-practice-gratitude-every-day",
      "https://curesoullife.org/privacy-policy",
      "https://curesoullife.org/terms-of-use",
      "https://curesoullife.org/wellness-disclaimer",
      "https://curesoullife.org/programs/life-reset-check-in",
      "https://curesoullife.org/practices",
      "https://curesoullife.org/mentorship",
      "https://curesoullife.org/academy",
      "https://curesoullife.org/yoga-ayurveda",
      "https://curesoullife.org/yoga",
      "https://curesoullife.org/meditation",
      "https://curesoullife.org/ayurveda",
      "https://curesoullife.org/guidance/free-expert",
      "https://curesoullife.org/guidance/yoga-expert",
      "https://curesoullife.org/guidance/ayurveda-expert",
      "https://curesoullife.org/academy/learning-pathways",
      "https://curesoullife.org/academy/human-operating-system-education",
      "https://curesoullife.org/membership/daily",
      "https://curesoullife.org/help",
      "https://curesoullife.org/refund-cancellation",
      "https://curesoullife.org/login",
      "https://curesoullife.org/register",
      "https://curesoullife.org/my-account"
    ];
    const res = await call("/api/member/guided-practice?view=sitemap");
    for (const loc of oldXml) {
      assert.match(res.body, new RegExp("<loc>" + loc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "</loc>"));
    }
    for (const loc of redirected) {
      assert.equal(res.body.includes("<loc>" + loc + "</loc>"), false, loc + " redirects and must not be listed");
    }
    assert.match(res.body, /<loc>https:\/\/curesoullife.org\/knowledge\/learning<\/loc>/);
    assert.match(res.body, /https:\/\/curesoullife.org\/guided-practices\/published-rest\//);
  });

  test("script-breakout title cannot escape JSON-LD or HTML", async () => {
    await seedPractice(store, {
      slug: "breakout-rest",
      title: "</script><script>alert(1)</script>",
      summary: "Safe summary.",
      publication_status: "published"
    });
    const res = await call("/api/member/guided-practice?slug=breakout-rest");
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.indexOf("</script><script>alert(1)</script>"), -1);
    assert.match(res.body, /&lt;\/script&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(res.body, /\\u003c\/script\\u003e\\u003cscript\\u003ealert\(1\)\\u003c\/script\\u003e/);
    const escapeSrc = fs.readFileSync(path.join(root, "api/_lib/html-escape.js"), "utf8");
    assert.match(escapeSrc, /JSON\.stringify/);
    assert.match(escapeSrc, /\\\\u003c/);
    assert.match(escapeSrc, /\\\\u2028/);
    assert.match(escapeSrc, /\\\\u2029/);
  });

  test("invalid view or slug returns 404 and is not printed", async () => {
    const badView = await call("/api/member/guided-practice?view=admin");
    assert.equal(badView.statusCode, 404);
    assert.equal(badView.body.indexOf("admin"), -1);
    const badSlug = await call("/api/member/guided-practice?slug=Yoga-Nidra");
    assert.equal(badSlug.statusCode, 404);
    assert.equal(badSlug.body.indexOf("Yoga-Nidra"), -1);
    const longSlug = await call("/api/member/guided-practice?slug=" + "a".repeat(81));
    assert.equal(longSlug.statusCode, 404);
    const mixed = await call("/api/member/guided-practice?view=list&slug=published-rest");
    assert.equal(mixed.statusCode, 404);
  });

  test("published, list and sitemap send public cache headers", async () => {
    const published = await call("/api/member/guided-practice?slug=published-rest");
    const list = await call("/api/member/guided-practice?view=list");
    const sitemap = await call("/api/member/guided-practice?view=sitemap");
    const missing = await call("/api/member/guided-practice?slug=not-a-real-practice");
    const draft = await call("/api/member/guided-practice?slug=draft-rest");
    const cache = "public, s-maxage=300, stale-while-revalidate=3600";
    assert.equal(published.headers["cache-control"], cache);
    assert.equal(list.headers["cache-control"], cache);
    assert.equal(sitemap.headers["cache-control"], cache);
    assert.equal(missing.headers["cache-control"], "no-store");
    assert.equal(draft.headers["cache-control"], "no-store");
  });

  test("database failure returns 503 no-store friendly page", async () => {
    store.getPublishedPracticeLanding = async function () {
      throw new Error("db unavailable");
    };
    store.listPublishedPracticeLandings = async function () {
      throw new Error("db unavailable");
    };
    store.listPublishedPracticeLandingSlugs = async function () {
      throw new Error("db unavailable");
    };
    const landing = await call("/api/member/guided-practice?slug=published-rest");
    const list = await call("/api/member/guided-practice?view=list");
    const sitemap = await call("/api/member/guided-practice?view=sitemap");
    for (const res of [landing, list, sitemap]) {
      assert.equal(res.statusCode, 503);
      assert.equal(res.headers["cache-control"], "no-store");
      assert.equal(res.headers["x-robots-tag"], "noindex");
      assert.match(res.body, /Please try again in a moment/);
      assert.match(res.body, /name="robots" content="noindex"/);
      assert.doesNotMatch(res.body, /db unavailable|stack|Error:/);
    }
  });

  test("public landing route uses the existing API rate limit", async () => {
    resetRuntimeForTests({
      store: store,
      env: env,
      apiLimiter: {
        hit() {
          return { limited: true, retryAfterSeconds: 12 };
        }
      }
    });
    const res = await call("/api/member/guided-practice?slug=published-rest");
    assert.equal(res.statusCode, 429);
  });

  test("landing reads use allow-listed published queries only", () => {
    const serviceSrc = fs.readFileSync(path.join(root, "api/_lib/practice-landing-service.js"), "utf8");
    const supabaseSrc = fs.readFileSync(path.join(root, "api/_lib/auth-store-supabase.js"), "utf8");
    assert.doesNotMatch(serviceSrc, /getPracticeBySlug|listPracticesAdmin|listPublishedLibraryPractices/);
    assert.match(supabaseSrc, /async getPublishedPracticeLanding/);
    assert.match(
      supabaseSrc,
      /slug,title,summary,duration_seconds,category,difficulty,language,preparation,precautions,publication_status,metadata/
    );
    assert.match(supabaseSrc, /\.eq\("publication_status", "published"\)/);
  });
});
