/**
 * MFA client helper turns session failure reasons into plain enrollment text.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test, beforeEach, afterEach } from "node:test";

const require = createRequire(import.meta.url);
const AuthApi = require("../js/auth-api.js");

const CASES = [
  ["missing", "You are not signed in. Log in again in this tab."],
  ["invalid", "Your sign-in could not be verified. Log in again in this tab."],
  ["revoked", "This sign-in was ended. Log in again in this tab."],
  ["expired", "Your session has expired. Log in again in this tab."],
  [
    "device_mismatch",
    "Your session does not match this browser. Log in again in this tab."
  ],
  ["suspended", "This account is suspended. Contact support for help signing in again."],
  ["closed", "This account is closed."]
];

describe("auth-api MFA session messages", () => {
  const originalFetch = globalThis.fetch;
  const originalSessionStorage = globalThis.sessionStorage;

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
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.sessionStorage = originalSessionStorage;
  });

  for (const [reason, plain] of CASES) {
    test("enroll start shows " + reason + " in plain words", async () => {
      globalThis.fetch = async (url) => {
        if (String(url) === "/api/csrf") {
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, csrf_token: "csrf-test" })
          };
        }
        return {
          ok: false,
          status: 401,
          json: async () => ({ ok: false, error: reason })
        };
      };
      const start = await AuthApi.mfaEnrollStart();
      assert.equal(start.ok, false);
      assert.equal(start.error, reason);
      assert.equal(start.message, "Enrollment failed. " + plain);
    });
  }
});
