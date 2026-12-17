/**
 * Player practice-play requests must send the device header and same-origin cookies.
 * Failure text must name the real HTTP reason.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test, beforeEach, afterEach } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AuthApi = require("../js/auth-api.js");
const player = require("../js/practice-player.js");

describe("player practice-play API helpers", () => {
  const originalFetch = globalThis.fetch;
  const originalSessionStorage = globalThis.sessionStorage;
  const originalDocument = globalThis.document;

  beforeEach(() => {
    const store = new Map();
    globalThis.sessionStorage = {
      getItem(key) {
        return store.has(key) ? store.get(key) : null;
      },
      setItem(key, value) {
        store.set(key, String(value));
      },
      removeItem(key) {
        store.delete(key);
      },
      key(index) {
        return Array.from(store.keys())[index] || null;
      },
      get length() {
        return store.size;
      }
    };
    globalThis.document = { cookie: "csl_csrf=csrf-test" };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.sessionStorage = originalSessionStorage;
    globalThis.document = originalDocument;
  });

  test("GET and POST send x-csl-device-id and same-origin credentials", async () => {
    const seen = [];
    globalThis.fetch = async (url, init) => {
      if (String(url) === "/api/csrf") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, csrf_token: "csrf-test" })
        };
      }
      seen.push({
        url: String(url),
        method: init && init.method,
        credentials: init && init.credentials,
        device: init && init.headers && init.headers["x-csl-device-id"],
        csrf: init && init.headers && init.headers["x-csrf-token"]
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, play_url: "https://example.test/listen" }),
        text: async () => "WEBVTT\n"
      };
    };

    const deviceId = AuthApi.getOrCreateDeviceId();
    await AuthApi.memberPracticePlayGet("zz-test-practice");
    await AuthApi.memberPracticeCaptionsGet("zz-test-practice");
    await AuthApi.memberPracticePlayPost({ action: "refresh", slug: "zz-test-practice" });
    await AuthApi.memberPracticePlayPost({
      action: "event",
      slug: "zz-test-practice",
      event_name: "practice_play"
    });

    assert.equal(seen.length, 4);
    assert.equal(seen[0].url, "/api/member/practice-play?slug=zz-test-practice");
    assert.equal(seen[0].method, "GET");
    assert.equal(seen[0].credentials, "same-origin");
    assert.equal(seen[0].device, deviceId);
    assert.equal(seen[1].url, "/api/member/practice-play?slug=zz-test-practice&captions=1");
    assert.equal(seen[1].method, "GET");
    assert.equal(seen[1].credentials, "same-origin");
    assert.equal(seen[1].device, deviceId);
    assert.equal(seen[2].url, "/api/member/practice-play");
    assert.equal(seen[2].method, "POST");
    assert.equal(seen[2].credentials, "same-origin");
    assert.equal(seen[2].device, deviceId);
    assert.ok(seen[2].csrf);
    assert.equal(seen[3].method, "POST");
    assert.equal(seen[3].credentials, "same-origin");
    assert.equal(seen[3].device, deviceId);
    assert.ok(seen[3].csrf);

    const playerSrc = fs.readFileSync(path.join(root, "js/practice-player.js"), "utf8");
    const apiSrc = fs.readFileSync(path.join(root, "js/auth-api.js"), "utf8");
    assert.match(playerSrc, /memberPracticePlayGet/);
    assert.match(playerSrc, /memberPracticePlayPost/);
    assert.match(playerSrc, /memberPracticeCaptionsGet/);
    assert.match(apiSrc, /credentials:\s*"same-origin"/);
    assert.match(apiSrc, /withDeviceHeaders/);
    assert.doesNotMatch(playerSrc, /\bfetch\s*\(/);
  });

  test("401 shows please sign in again", () => {
    assert.equal(player.playErrorMessage(401), "Please sign in again");
  });

  test("403 shows not available for your account", () => {
    assert.equal(player.playErrorMessage(403), "This practice is not available for your account");
  });

  test("404 shows this practice is not available", () => {
    assert.equal(player.playErrorMessage(404), "This practice is not available.");
  });

  test("429 asks the member to wait", () => {
    assert.equal(player.playErrorMessage(429), "Please wait a moment and try again");
  });

  test("other failures show a generic retry message", () => {
    assert.equal(player.playErrorMessage(500), "Something went wrong. Please try again.");
    assert.equal(player.playErrorMessage(0), "Something went wrong. Please try again.");
  });
});
