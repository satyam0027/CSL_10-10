/**
 * Part 7 admin module helpers: same-origin, device header, CSRF on POST.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test, beforeEach, afterEach } from "node:test";

const require = createRequire(import.meta.url);
const AuthApi = require("../js/auth-api.js");

describe("auth-api admin modules helpers", () => {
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

  function recordFetch(seen) {
    return async (url, init) => {
      if (String(url) === "/api/csrf") {
        return { ok: true, status: 200, json: async () => ({ ok: true, csrf_token: "csrf-test" }) };
      }
      seen.push({
        url: String(url),
        method: init && init.method,
        credentials: init && init.credentials,
        device: init && init.headers && init.headers["x-csl-device-id"],
        csrf: init && init.headers && init.headers["x-csrf-token"],
        body: init && init.body
      });
      return { ok: true, status: 200, json: async () => ({ ok: true, modules: [] }) };
    };
  }

  test("adminModulesGet builds the query and sends the device header with same-origin credentials", async () => {
    const seen = [];
    globalThis.fetch = recordFetch(seen);
    const deviceId = AuthApi.getOrCreateDeviceId();
    await AuthApi.adminModulesGet();
    await AuthApi.adminModulesGet({ status: "in_review", domain: "living-well" });
    await AuthApi.adminModulesGet({ id: "a b&c" });
    await AuthApi.adminModulesGet({ view: "link_options", exclude: "m1", member_id: "ignored" });
    assert.deepEqual(
      seen.map((s) => s.url),
      [
        "/api/admin/modules",
        "/api/admin/modules?status=in_review&domain=living-well",
        "/api/admin/modules?id=a%20b%26c",
        "/api/admin/modules?view=link_options&exclude=m1"
      ]
    );
    for (const s of seen) {
      assert.equal(s.method, "GET");
      assert.equal(s.credentials, "same-origin");
      assert.equal(s.device, deviceId);
    }
  });

  test("adminModulesPost sends the action with CSRF, device header and same-origin credentials", async () => {
    const seen = [];
    globalThis.fetch = recordFetch(seen);
    const deviceId = AuthApi.getOrCreateDeviceId();
    await AuthApi.adminModulesPost("save", { id: "m1", fields: { title: "Quiet" }, action: "publish" });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "/api/admin/modules");
    assert.equal(seen[0].method, "POST");
    assert.equal(seen[0].credentials, "same-origin");
    assert.equal(seen[0].device, deviceId);
    assert.ok(seen[0].csrf);
    const body = JSON.parse(seen[0].body);
    assert.equal(body.action, "save", "the action argument wins over a payload key");
    assert.equal(body.id, "m1");
    assert.deepEqual(body.fields, { title: "Quiet" });
  });
});
