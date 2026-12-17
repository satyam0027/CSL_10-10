"use strict";

/**
 * Part 6 Step 10 Piece 2 — video player, admin MP4 upload, MP4 + VTT publish gate.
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
const { actorFromResolved } = require("../../api/_lib/authorize.js");
const storage = require("../../api/_lib/practice-media-storage.js");
const { resetRuntimeForTests, SESSION_COOKIE } = require("../../api/_lib/runtime.js");
const { issueCsrf, CSRF_COOKIE, CSRF_HEADER } = require("../../api/_lib/csrf.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");
const { createRefreshLimiters } = require("../../api/_lib/practice-play-service.js");
const memberRouter = require("../../api/member/[...path].js");
const player = require("../../js/practice-player.js");

const UA = "Mozilla/5.0 PracticeVideoTest";
const DEVICE = "d_practicevideo01";
const SAMPLE_VTT = fs.readFileSync(path.join(root, "tests/fixtures/sample-captions.vtt"), "utf8");
const STAFF_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const env = {
  otpPepper: "practice-video-pepper",
  sessionSecret: "practice-video-session",
  csrfSecret: "practice-video-csrf",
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

function actor(userId, roleRows, mfa) {
  return actorFromResolved(
    {
      signed_in: true,
      user: { id: userId },
      session: { mfa_verified_at: mfa ? "2026-12-17T00:00:00.000Z" : null }
    },
    roleRows
  );
}

function makeService() {
  const store = createMemoryAuthStore();
  const objects = new Map();
  const service = createAdminPracticesService({
    store: store,
    writeAudit: async (_s, row) => store.writeAuditLog(row),
    createUploadUrl: async (key) => ({
      key: key,
      upload_url: "https://example.test/upload/" + encodeURIComponent(key),
      token: "t",
      expires_in: 120
    }),
    getObjectInfo: async (key) => objects.get(key) || null
  });
  return { store, service, objects };
}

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

describe("video storage and publish helpers", () => {
  test("MP4 is allowed for video and rejected over 50 MB", () => {
    const ok = storage.assertAllowedStreamUpload("video", "video/mp4", 2048);
    assert.equal(ok.contentType, "video/mp4");
    assert.throws(
      () => storage.assertAllowedStreamUpload("video", "video/webm", 2048),
      /MP4|not allowed/i
    );
    assert.throws(
      () => storage.assertAllowedStreamUpload("video", "video/mp4", storage.STREAM_MAX_BYTES + 1),
      /50 MB|file_too_large/i
    );
    assert.equal(storage.STREAM_MIME.indexOf("video/mp4") !== -1, true);
    assert.equal(storage.STREAM_MIME.indexOf("text/vtt") !== -1, true);
  });

  test("video publish needs MP4 and .vtt; audio publish does not need a transcript", () => {
    const approved = {
      streaming_file_key: "practices/x/v1/clip.mp4",
      transcript_key: "practices/x/v1/captions.vtt",
      rights_confirmed: true,
      approved_by: STAFF_ID
    };
    assert.equal(
      storage.isPracticeReadyToPublish({ metadata: { content_type: "video" } }, approved),
      true
    );
    assert.equal(
      storage.isPracticeReadyToPublish(
        { metadata: { content_type: "video" } },
        Object.assign({}, approved, { transcript_key: null })
      ),
      false
    );
    assert.equal(
      storage.isPracticeReadyToPublish(
        { metadata: { content_type: "video" } },
        Object.assign({}, approved, { transcript_key: "practices/x/v1/notes.txt" })
      ),
      false
    );
    assert.equal(
      storage.isPracticeReadyToPublish(
        { metadata: { content_type: "audio" } },
        {
          streaming_file_key: "practices/x/v1/a.mp3",
          rights_confirmed: true,
          approved_by: STAFF_ID
        }
      ),
      true
    );
    assert.equal(storage.isWebVttText(SAMPLE_VTT), true);
    assert.equal(storage.isWebVttText("\n\n" + SAMPLE_VTT), true);
    assert.equal(storage.isWebVttText("  \n\uFEFFWEBVTT\n"), true);
    assert.equal(storage.normalizeWebVttText("\n\n" + SAMPLE_VTT), SAMPLE_VTT);
    assert.equal(storage.isWebVttText("NOTE not captions"), false);
  });
});

describe("admin video upload and publish gate", () => {
  test("confirm saves streaming_file_bytes and video cannot publish without VTT", async () => {
    const { service, objects, store } = makeService();
    const staff = actor(STAFF_ID, [{ role: "staff" }], true);
    const created = await service.createPractice(staff, {
      title: "Video Gate",
      slug: "video-gate",
      language: "hi",
      media_kind: "video",
      preparation: "Stand comfortably.",
      precautions: "Stop if you feel unwell."
    });
    assert.equal(created.ok, true, JSON.stringify(created.body));
    assert.equal(created.body.practice.content_type, "video");
    assert.equal(created.body.practice.content_type_locked, false);
    const id = created.body.practice.id;

    const audioDenied = await service.createUploadUrl(staff, {
      practice_id: id,
      kind: "audio",
      filename: "nope.mp3",
      content_type: "audio/mpeg",
      size_bytes: 100
    });
    assert.equal(audioDenied.ok, false);
    assert.equal(audioDenied.body.error, "content_type_mismatch");

    const videoKey = "practices/" + id + "/v1/clip.mp4";
    objects.set(videoKey, { key: videoKey, size: 4096, contentType: "video/mp4" });
    const url = await service.createUploadUrl(staff, {
      practice_id: id,
      kind: "video",
      filename: "clip.mp4",
      content_type: "video/mp4",
      size_bytes: 4096
    });
    assert.equal(url.ok, true, JSON.stringify(url.body));
    assert.match(url.body.storage_key, /\.mp4$/);

    const confirmed = await service.confirmUpload(staff, {
      practice_id: id,
      kind: "video",
      storage_key: videoKey,
      content_type: "video/mp4",
      size_bytes: 4096,
      duration_seconds: 80
    });
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed.body));
    const media = await store.getPracticeMedia(id);
    assert.equal(media.streaming_file_bytes, 4096);
    assert.equal(confirmed.body.practice.media.streaming_file_bytes, 4096);
    assert.equal(confirmed.body.practice.content_type_locked, true);

    const locked = await service.updatePractice(staff, id, {
      title: "Video Gate",
      slug: "video-gate",
      language: "hi",
      media_kind: "audio"
    });
    assert.equal(locked.ok, false);
    assert.equal(locked.status, 400);
    assert.equal(locked.body.error, "content_type_locked");
    assert.equal(
      locked.body.message,
      "Content type cannot be changed after a file is uploaded. Create a new practice instead."
    );

    const submitBlocked = await service.submitForReview(staff, id);
    assert.equal(submitBlocked.ok, false);
    assert.match(submitBlocked.body.message, /caption|\.vtt/i);

    await service.recordReview(staff, id, { rights_confirmed: true, rights_note: "ok" });
    let blocked = await service.publish(staff, id);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.body.error, "publish_blocked");
    assert.match(blocked.body.message, /caption|\.vtt/i);

    const txtDenied = await service.confirmUpload(staff, {
      practice_id: id,
      kind: "transcript",
      storage_key: "practices/" + id + "/v1/notes.txt",
      content_type: "text/plain",
      size_bytes: 20
    });
    assert.equal(txtDenied.ok, false);

    const captionKey = "practices/" + id + "/v1/captions.vtt";
    objects.set(captionKey, { key: captionKey, size: 80, contentType: "text/vtt" });
    const captions = await service.confirmUpload(staff, {
      practice_id: id,
      kind: "transcript",
      storage_key: captionKey,
      content_type: "text/vtt",
      size_bytes: 80
    });
    assert.equal(captions.ok, true, JSON.stringify(captions.body));

    const published = await service.publish(staff, id);
    assert.equal(published.ok, true, JSON.stringify(published.body));
    assert.equal(published.body.practice.publication_status, "published");
    assert.equal(published.body.practice.media.media_ready, true);
  });

  test("audio confirm still saves bytes and publishes without a transcript", async () => {
    const { service, objects, store } = makeService();
    const staff = actor(STAFF_ID, [{ role: "staff" }], true);
    const created = await service.createPractice(staff, {
      title: "Audio Bytes",
      slug: "audio-bytes",
      language: "hi",
      media_kind: "audio",
      preparation: "Sit quietly.",
      precautions: "Stop if you feel unwell."
    });
    const id = created.body.practice.id;
    const key = "practices/" + id + "/v1/a.mp3";
    objects.set(key, { key: key, size: 1500, contentType: "audio/mpeg" });
    const confirmed = await service.confirmUpload(staff, {
      practice_id: id,
      kind: "audio",
      storage_key: key,
      content_type: "audio/mpeg",
      size_bytes: 1500,
      duration_seconds: 60
    });
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed.body));
    const media = await store.getPracticeMedia(id);
    assert.equal(media.streaming_file_bytes, 1500);
    await service.recordReview(staff, id, { rights_confirmed: true, rights_note: "ok" });
    const published = await service.publish(staff, id);
    assert.equal(published.ok, true, JSON.stringify(published.body));
    const lockedPublished = await service.updatePractice(staff, id, {
      title: "Audio Bytes",
      slug: "audio-bytes",
      language: "hi",
      media_kind: "video"
    });
    assert.equal(lockedPublished.ok, false);
    assert.equal(lockedPublished.body.error, "content_type_locked");
  });

  test("video cannot be submitted or published without an MP4 streaming file", async () => {
    const { service } = makeService();
    const staff = actor(STAFF_ID, [{ role: "staff" }], true);
    const created = await service.createPractice(staff, {
      title: "Video Missing MP4",
      slug: "video-missing-mp4",
      language: "en",
      media_kind: "video",
      preparation: "Stand comfortably.",
      precautions: "Stop if you feel unwell."
    });
    const id = created.body.practice.id;
    const submitted = await service.submitForReview(staff, id);
    assert.equal(submitted.ok, false);
    assert.match(submitted.body.message, /MP4/i);
    await service.recordReview(staff, id, { rights_confirmed: true, rights_note: "ok" });
    const published = await service.publish(staff, id);
    assert.equal(published.ok, false);
    assert.match(published.body.message, /MP4/i);
  });
});

describe("video play API and player markup", () => {
  let store;
  let lastCode;
  let sessionToken;
  let csrf;

  beforeEach(async () => {
    store = createMemoryAuthStore();
    lastCode = "";
    store._moduleStatus = new Map([
      [
        "practice_completion",
        {
          module_key: "practice_completion",
          status: "available",
          metadata: { completion_percent: 90 }
        }
      ]
    ]);

    const video = await store.createPractice({
      slug: "published-video",
      title: "Published Video",
      duration_seconds: 90,
      category: "Move",
      access_level: "open",
      language: "hi",
      preparation: "Stand comfortably.",
      precautions: "Stop if you feel unwell.",
      publication_status: "draft",
      is_published: false,
      metadata: { content_type: "video" }
    });
    await store.upsertPracticeMedia({
      practice_id: video.id,
      streaming_file_key: "practices/" + video.id + "/v1/clip.mp4",
      transcript_key: "practices/" + video.id + "/v1/captions.vtt",
      rights_confirmed: true,
      approved_by: STAFF_ID,
      streaming_file_bytes: 4096
    });
    await store.updatePractice(video.id, {
      publication_status: "published",
      is_published: true
    });

    resetRuntimeForTests({
      env,
      store,
      skipProductionAssert: true,
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 200 }),
      apiLimiter: createRateLimiter({ windowMs: 60000, max: 400 }),
      playRefreshLimiters: createRefreshLimiters(),
      createPracticeSignedUrl: async (_key, seconds) => ({
        url: "https://example.test/watch/1",
        expires_in: seconds
      }),
      downloadPracticeCaptionText: async () => SAMPLE_VTT,
      deliverOtp: async (payload) => {
        lastCode = payload.code;
        return { ok: true };
      },
      randomDigits: () => "424242"
    });

    const runtimeAuth = require("../../api/_lib/runtime.js").getRuntime().auth;
    const email = "video.member@curesoullife.test";
    const start = await runtimeAuth.requestCode({ email, intent: "register", ip: "1.1.1.1" });
    await runtimeAuth.verifyCode({
      email,
      intent: "register",
      code: lastCode,
      challenge_id: start.body.challenge_id,
      display_name: "Video Member",
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    const login = await runtimeAuth.requestCode({ email, intent: "login", ip: "1.1.1.1" });
    const verified = await runtimeAuth.verifyCode({
      email,
      intent: "login",
      code: lastCode,
      challenge_id: login.body.challenge_id,
      ip: "1.1.1.1",
      userAgent: UA,
      clientDeviceId: DEVICE
    });
    sessionToken = verified.sessionToken;
    csrf = issueCsrf(env.csrfSecret);
  });

  function memberHeaders(extra) {
    return Object.assign(
      {
        cookie:
          SESSION_COOKIE +
          "=" +
          sessionToken +
          "; " +
          CSRF_COOKIE +
          "=" +
          encodeURIComponent(csrf),
        "user-agent": UA,
        "x-csl-device-id": DEVICE,
        [CSRF_HEADER]: csrf
      },
      extra || {}
    );
  }

  async function call(req) {
    const res = mockRes();
    await memberRouter(req, res);
    return res;
  }

  test("member gets a duration-sized video link and a same-origin captions path", async () => {
    const res = await call({
      method: "GET",
      url: "/api/member/practice-play?slug=published-video",
      query: { path: ["practice-play"], slug: "published-video" },
      headers: memberHeaders()
    });
    assert.equal(res.statusCode, 200, res.body);
    const body = parseBody(res);
    assert.equal(body.ok, true);
    assert.equal(body.media_kind, "video");
    assert.equal(body.language, "hi");
    assert.equal(body.play_url, "https://example.test/watch/1");
    assert.equal(body.expires_in, storage.playbackSignedTtl(90));
    assert.equal(body.captions_url, "/api/member/practice-play?slug=published-video&captions=1");
    assert.doesNotMatch(String(res.body), /streaming_file_key|transcript_key|practice-audio-stream/);
  });

  test("captions are session protected WebVTT and Vercel-style query still works", async () => {
    const guest = await call({
      method: "GET",
      url: "/api/member/practice-play?slug=published-video&captions=1",
      query: { path: ["practice-play"], slug: "published-video", captions: "1" },
      headers: { "user-agent": UA, "x-csl-device-id": DEVICE }
    });
    assert.equal(guest.statusCode, 401);

    const res = await call({
      method: "GET",
      url: "/api/member/practice-play?slug=published-video&captions=1",
      query: { path: ["practice-play"], slug: "published-video", captions: "1" },
      headers: memberHeaders()
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers["content-type"], "text/vtt; charset=utf-8");
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.body, SAMPLE_VTT);
    assert.doesNotMatch(String(res.body), /practice-audio-stream|streaming_file_key/);
  });

  test("leading blank lines are accepted and served as trimmed WebVTT", async () => {
    const runtime = require("../../api/_lib/runtime.js").getRuntime();
    runtime.downloadPracticeCaptionText = async () => "\n\n" + SAMPLE_VTT;
    const res = await call({
      method: "GET",
      url: "/api/member/practice-play?slug=published-video&captions=1",
      query: { path: ["practice-play"], slug: "published-video", captions: "1" },
      headers: memberHeaders()
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.body, SAMPLE_VTT);
  });

  test("non-WEBVTT caption text is rejected as not_webvtt", async () => {
    const runtime = require("../../api/_lib/runtime.js").getRuntime();
    runtime.downloadPracticeCaptionText = async () => "This is not a caption file.";
    const logs = [];
    const original = console.error;
    console.error = function () {
      logs.push(Array.from(arguments));
    };
    try {
      const res = await call({
        method: "GET",
        url: "/api/member/practice-play?slug=published-video&captions=1",
        query: { path: ["practice-play"], slug: "published-video", captions: "1" },
        headers: memberHeaders()
      });
      assert.equal(res.statusCode, 404, res.body);
      const body = parseBody(res);
      assert.equal(body.error, "not_webvtt");
      assert.equal(logs.length, 1);
      assert.deepEqual(logs[0], ["[csl-captions] failed", "not_webvtt"]);
      assert.doesNotMatch(JSON.stringify(logs), /published-video|practices\/|example\.test|captions\.vtt/);
    } finally {
      console.error = original;
    }
  });

  test("caption failures log one safe reason code for each case", async () => {
    const runtime = require("../../api/_lib/runtime.js").getRuntime();
    const original = console.error;

    async function expectFail(req, status, reason) {
      const logs = [];
      console.error = function () {
        logs.push(Array.from(arguments));
      };
      try {
        const res = await call(req);
        assert.equal(res.statusCode, status, res.body);
        const body = parseBody(res);
        assert.equal(body.error, reason);
        assert.equal(logs.length, 1);
        assert.deepEqual(logs[0], ["[csl-captions] failed", reason]);
        assert.doesNotMatch(
          JSON.stringify(logs),
          /published-video|daily-video|no-vtt-video|practices\/|example\.test|captions\.vtt|clip\.mp4/
        );
      } finally {
        console.error = original;
      }
    }

    await expectFail(
      {
        method: "GET",
        url: "/api/member/practice-play?slug=missing-video&captions=1",
        query: { path: ["practice-play"], slug: "missing-video", captions: "1" },
        headers: memberHeaders()
      },
      404,
      "not_published"
    );

    const locked = await store.createPractice({
      slug: "daily-video",
      title: "Daily Video",
      duration_seconds: 40,
      access_level: "daily_member",
      language: "en",
      publication_status: "published",
      is_published: true,
      metadata: { content_type: "video" }
    });
    await store.upsertPracticeMedia({
      practice_id: locked.id,
      streaming_file_key: "practices/" + locked.id + "/v1/clip.mp4",
      transcript_key: "practices/" + locked.id + "/v1/captions.vtt",
      rights_confirmed: true,
      approved_by: STAFF_ID
    });
    await expectFail(
      {
        method: "GET",
        url: "/api/member/practice-play?slug=daily-video&captions=1",
        query: { path: ["practice-play"], slug: "daily-video", captions: "1" },
        headers: memberHeaders()
      },
      403,
      "no_access"
    );

    const noVtt = await store.createPractice({
      slug: "no-vtt-video",
      title: "No VTT Video",
      duration_seconds: 40,
      access_level: "open",
      language: "en",
      publication_status: "published",
      is_published: true,
      metadata: { content_type: "video" }
    });
    await store.upsertPracticeMedia({
      practice_id: noVtt.id,
      streaming_file_key: "practices/" + noVtt.id + "/v1/clip.mp4",
      rights_confirmed: true,
      approved_by: STAFF_ID
    });
    await expectFail(
      {
        method: "GET",
        url: "/api/member/practice-play?slug=no-vtt-video&captions=1",
        query: { path: ["practice-play"], slug: "no-vtt-video", captions: "1" },
        headers: memberHeaders()
      },
      404,
      "no_caption_key"
    );

    runtime.downloadPracticeCaptionText = async () => {
      throw new Error("storage down");
    };
    await expectFail(
      {
        method: "GET",
        url: "/api/member/practice-play?slug=published-video&captions=1",
        query: { path: ["practice-play"], slug: "published-video", captions: "1" },
        headers: memberHeaders()
      },
      502,
      "storage_error"
    );

    runtime.downloadPracticeCaptionText = async () => "plain text without a header";
    await expectFail(
      {
        method: "GET",
        url: "/api/member/practice-play?slug=published-video&captions=1",
        query: { path: ["practice-play"], slug: "published-video", captions: "1" },
        headers: memberHeaders()
      },
      404,
      "not_webvtt"
    );

    runtime.downloadPracticeCaptionText = async () => {
      const err = new Error("caption_too_large");
      err.code = "caption_too_large";
      throw err;
    };
    await expectFail(
      {
        method: "GET",
        url: "/api/member/practice-play?slug=published-video&captions=1",
        query: { path: ["practice-play"], slug: "published-video", captions: "1" },
        headers: memberHeaders()
      },
      502,
      "too_large"
    );
  });

  test("player page has a video element, captions track, no autoplay, and still counts real time", () => {
    const html = fs.readFileSync(path.join(root, "app/practices/player/index.html"), "utf8");
    const js = fs.readFileSync(path.join(root, "js/practice-player.js"), "utf8");
    assert.match(html, /<video[^>]*data-player-video/);
    assert.match(html, /playsinline/);
    assert.match(html, /kind="captions"/);
    assert.doesNotMatch(html, /autoplay/);
    assert.doesNotMatch(html, /<video[^>]+src=/);
    assert.match(js, /pauseOtherMedia/);
    assert.match(js, /querySelectorAll\("audio, video"\)/);
    assert.match(js, /countRealPlaybackDelta/);
    assert.match(js, /memberPracticeCaptionsGet/);
    assert.match(js, /URL\.createObjectURL/);
    assert.match(js, /URL\.revokeObjectURL/);
    assert.match(js, /Captions could not load/);
    assert.match(js, /pagehide/);
    assert.doesNotMatch(js, /captionsTrack\.src = captionsUrl/);
    assert.doesNotMatch(js, /captionsTrack\.src = data\.captions_url/);
    const loadCaptions = js.slice(js.indexOf("async function loadCaptions"));
    const catchBlock = loadCaptions.slice(loadCaptions.indexOf("catch"), loadCaptions.indexOf("function applyMediaKind"));
    assert.match(catchBlock, /showCaptionNote\(true\)/);
    assert.doesNotMatch(catchBlock, /media\.pause|handleLinkFailure|ready = false/);
    assert.equal(player.captionLanguage("hi"), "hi");
    assert.equal(player.captionLanguage("en"), "en");
    assert.equal(player.captionLabel("hi"), "Hindi");
    assert.equal(player.captionLabel("en"), "English");
    assert.equal(player.countRealPlaybackDelta(4, 5, false, true), 1);
    const htmlNote = fs.readFileSync(path.join(root, "app/practices/player/index.html"), "utf8");
    assert.match(htmlNote, /data-player-captions-note/);
    const css = fs.readFileSync(path.join(root, "app/css/app.css"), "utf8");
    assert.match(css, /\.player-page\s*\{[^}]*min-width:\s*0/);
    assert.match(css, /\.aplay\s*\{[^}]*min-width:\s*0/);
    assert.match(css, /\.aplay-live\s*\{[^}]*max-width:\s*100%/);
    assert.match(css, /\.aplay-video-stage\s*\{[^}]*overflow:\s*hidden/);
    assert.match(css, /\.aplay-video-stage video\s*\{[^}]*object-fit:\s*contain/);
    assert.match(css, /max-height:\s*min\(70vh,\s*480px\)/);
    assert.match(css, /max-height:\s*min\(60vh,\s*420px\)/);
    const adminJs = fs.readFileSync(path.join(root, "js/admin-practices.js"), "utf8");
    assert.match(adminJs, /form\.media_kind\.disabled = !!practice\.content_type_locked/);
    const headers = fs.readFileSync(path.join(root, "api/_lib/security-headers.js"), "utf8");
    const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
    assert.doesNotMatch(headers, /Content-Security-Policy/);
    assert.doesNotMatch(vercel, /Content-Security-Policy/);
    const functions = listVercelFunctions(path.join(root, "api"));
    assert.equal(functions.length, 9, functions.join(", "));
  });
});
