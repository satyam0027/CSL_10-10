/**
 * Admin practices GET helpers must send the same device header as getMe.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test, beforeEach, afterEach } from "node:test";

const require = createRequire(import.meta.url);
const AuthApi = require("../js/auth-api.js");

describe("auth-api admin practices device headers", () => {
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

  test("list and get send x-csl-device-id with same-origin credentials", async () => {
    const seen = [];
    globalThis.fetch = async (url, init) => {
      seen.push({
        url: String(url),
        credentials: init && init.credentials,
        device: init && init.headers && init.headers["x-csl-device-id"],
        csrf: init && init.headers && init.headers["x-csrf-token"]
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, items: [] })
      };
    };

    const deviceId = AuthApi.getOrCreateDeviceId();
    await AuthApi.adminPracticesList(true);
    await AuthApi.adminPracticeGet("practice-1");

    assert.equal(seen.length, 2);
    assert.equal(seen[0].url, "/api/admin/practices?include=featured");
    assert.equal(seen[0].credentials, "same-origin");
    assert.equal(seen[0].device, deviceId);
    assert.equal(seen[1].url, "/api/admin/practices?id=practice-1");
    assert.equal(seen[1].credentials, "same-origin");
    assert.equal(seen[1].device, deviceId);
  });

  test("write helper uses post: device header, same-origin, and CSRF", async () => {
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
        credentials: init && init.credentials,
        device: init && init.headers && init.headers["x-csl-device-id"],
        csrf: init && init.headers && init.headers["x-csrf-token"]
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true })
      };
    };

    const deviceId = AuthApi.getOrCreateDeviceId();
    await AuthApi.adminPracticesAction("create", { title: "Quiet" });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "/api/admin/practices");
    assert.equal(seen[0].credentials, "same-origin");
    assert.equal(seen[0].device, deviceId);
    assert.ok(seen[0].csrf);
  });

  test("analytics helpers send device header; CSV downloads a blob", async () => {
    const seen = [];
    const revoked = [];
    const originalCreate = globalThis.URL.createObjectURL;
    const originalRevoke = globalThis.URL.revokeObjectURL;
    globalThis.URL.createObjectURL = function () {
      return "blob:analytics";
    };
    globalThis.URL.revokeObjectURL = function (url) {
      revoked.push(url);
    };
    globalThis.document.body = {
      appendChild() {},
      removeChild() {}
    };
    globalThis.document.createElement = function () {
      return {
        click() {},
        remove() {}
      };
    };
    globalThis.fetch = async (url, init) => {
      seen.push({
        url: String(url),
        credentials: init && init.credentials,
        device: init && init.headers && init.headers["x-csl-device-id"]
      });
      return {
        ok: true,
        status: 200,
        headers: { get() { return 'attachment; filename="practice-analytics-2026-12.csv"'; } },
        json: async () => ({ ok: true, practices: [], totals: {} }),
        blob: async () => ({})
      };
    };

    const deviceId = AuthApi.getOrCreateDeviceId();
    await AuthApi.adminPracticeAnalyticsGet("2026-12");
    await AuthApi.adminPracticeAnalyticsCsv("2026-12");
    assert.equal(seen[0].url, "/api/admin/practices?view=analytics&month=2026-12");
    assert.equal(seen[0].credentials, "same-origin");
    assert.equal(seen[0].device, deviceId);
    assert.equal(seen[1].url, "/api/admin/practices?view=analytics&format=csv&month=2026-12");
    assert.equal(seen[1].credentials, "same-origin");
    assert.equal(seen[1].device, deviceId);
    assert.deepEqual(revoked, ["blob:analytics"]);
    globalThis.URL.createObjectURL = originalCreate;
    globalThis.URL.revokeObjectURL = originalRevoke;
  });
});
