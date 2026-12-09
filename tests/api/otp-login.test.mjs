import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createAuthModule } = require("../../api/_lib/auth.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");
const { createRateLimiter } = require("../../api/_lib/rate-limit.js");

function envBase(over) {
  return Object.assign(
    {
      appEnv: "test",
      isProduction: false,
      emailConfirmRequired: false,
      otpLoginEnabled: true,
      sessionSecret: "test-session-secret-xxxxxxxx",
      otpPepper: "test-otp-pepper-xxxxxxxxxxxx",
      csrfSecret: "test-csrf-secret-xxxxxxxxxxxxx",
      sessionDays: 60,
      staffSessionHours: 8,
      minPasswordLength: 8,
      authRedirectBase: "https://example.test",
      supportEmail: "support@example.test",
      supportUrl: "/help"
    },
    over || {}
  );
}

describe("email OTP login", () => {
  test("signInWithOtp refuses when OTP_LOGIN_ENABLED is false", async () => {
    const auth = createAuthModule({
      store: createMemoryAuthStore(),
      env: envBase({ otpLoginEnabled: false }),
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      supabaseClients: { anon: { auth: {} }, admin: null }
    });
    const result = await auth.signInWithOtp({ email: "a@example.test", ip: "1.1.1.1" });
    assert.equal(result.status, 404);
    assert.equal(result.body.error, "otp_disabled");
  });

  test("verifyOtp rejects wrong codes clearly", async () => {
    const auth = createAuthModule({
      store: createMemoryAuthStore(),
      env: envBase(),
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      supabaseClients: {
        anon: {
          auth: {
            verifyOtp: async () => ({ data: { user: null }, error: { message: "Token has expired or is invalid" } }),
            signOut: async () => ({})
          }
        },
        admin: null
      }
    });
    const result = await auth.verifyOtp({
      email: "a@example.test",
      code: "123456",
      ip: "1.1.1.1"
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, 401);
    assert.ok(
      result.body.error === "invalid_code" || result.body.error === "code_expired"
    );
    assert.match(String(result.body.message || ""), /code/i);
  });

  test("verifyOtp issues app session on success", async () => {
    const store = createMemoryAuthStore();
    const authUserId = "22222222-2222-2222-2222-222222222222";
    const auth = createAuthModule({
      store,
      env: envBase(),
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      supabaseClients: {
        anon: {
          auth: {
            verifyOtp: async () => ({
              data: { user: { id: authUserId, email: "otp@example.test", user_metadata: {} } },
              error: null
            }),
            signOut: async () => ({})
          }
        },
        admin: null
      }
    });
    const result = await auth.verifyOtp({
      email: "otp@example.test",
      code: "654321",
      ip: "9.9.9.9"
    });
    assert.equal(result.ok, true);
    assert.ok(result.sessionToken);
    assert.match(result.body.member.display_id, /^CSL-M-\d{6}$/);
  });

  test("signInWithOtp rate-limits per email", async () => {
    let calls = 0;
    const auth = createAuthModule({
      store: createMemoryAuthStore(),
      env: envBase(),
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 100 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 2 }),
      supabaseClients: {
        anon: {
          auth: {
            signInWithOtp: async () => {
              calls += 1;
              return { data: {}, error: null };
            }
          }
        },
        admin: null
      }
    });
    await auth.signInWithOtp({ email: "limit@example.test", ip: "1.1.1.1" });
    await auth.signInWithOtp({ email: "limit@example.test", ip: "1.1.1.2" });
    const third = await auth.signInWithOtp({ email: "limit@example.test", ip: "1.1.1.3" });
    assert.equal(third.status, 429);
    assert.equal(third.body.error, "rate_limited");
    assert.ok(calls <= 2);
  });
});
