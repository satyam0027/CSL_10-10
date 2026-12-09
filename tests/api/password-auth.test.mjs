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

function makeClients(handlers) {
  return {
    admin: {
      auth: {
        admin: {
          createUser: handlers.createUser,
          deleteUser: handlers.deleteUser || (async () => ({}))
        }
      }
    },
    anon: {
      auth: {
        signInWithPassword: handlers.signInWithPassword,
        signOut: handlers.signOut || (async () => ({})),
        resetPasswordForEmail: handlers.resetPasswordForEmail || (async () => ({})),
        exchangeCodeForSession: handlers.exchangeCodeForSession,
        verifyOtp: handlers.verifyOtp,
        updateUser: handlers.updateUser
      }
    }
  };
}

describe("password auth module", () => {
  test("signUp creates member id, consents, and session when confirm not required", async () => {
    const store = createMemoryAuthStore();
    const authUserId = "11111111-1111-1111-1111-111111111111";
    const auth = createAuthModule({
      store,
      env: envBase(),
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      supabaseClients: makeClients({
        createUser: async () => ({
          data: { user: { id: authUserId, email: "new@example.test", user_metadata: { full_name: "Ada Member" } } },
          error: null
        })
      })
    });

    const result = await auth.signUp({
      email: "new@example.test",
      password: "password1",
      display_name: "Ada Member",
      consents: { age_18: true, terms: true, privacy_notice: true, marketing: false },
      ip: "1.1.1.1"
    });

    assert.equal(result.ok, true);
    assert.ok(result.sessionToken);
    assert.match(result.body.member.display_id, /^CSL-M-\d{6}$/);
    const user = await store.findUserById(authUserId);
    assert.equal(user.id, authUserId);
  });

  test("signIn returns non-revealing error for bad password", async () => {
    const store = createMemoryAuthStore();
    const auth = createAuthModule({
      store,
      env: envBase(),
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 8 }),
      supabaseClients: makeClients({
        signInWithPassword: async () => ({ data: { user: null }, error: { message: "Invalid login" } })
      })
    });

    const result = await auth.signIn({
      email: "missing@example.test",
      password: "wrong-password",
      ip: "2.2.2.2"
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, 401);
    assert.equal(result.body.error, "invalid_credentials");
    assert.match(result.body.message, /Email or password is incorrect/);
  });

  test("resetPassword request always returns generic ok", async () => {
    const store = createMemoryAuthStore();
    let called = false;
    const auth = createAuthModule({
      store,
      env: envBase(),
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      supabaseClients: makeClients({
        resetPasswordForEmail: async () => {
          called = true;
          return {};
        }
      })
    });
    const result = await auth.resetPassword({
      action: "request",
      email: "anyone@example.test",
      ip: "3.3.3.3"
    });
    assert.equal(result.ok, true);
    assert.equal(called, true);
    assert.match(result.body.message, /If an account exists/);
  });

  test("signUp requires name and rejects short passwords", async () => {
    const store = createMemoryAuthStore();
    const auth = createAuthModule({
      store,
      env: envBase(),
      ipLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      accountLimiter: createRateLimiter({ windowMs: 60000, max: 20 }),
      supabaseClients: makeClients({ createUser: async () => ({ data: null, error: null }) })
    });
    const noName = await auth.signUp({
      email: "x@example.test",
      password: "password1",
      display_name: "",
      consents: { age_18: true, terms: true, privacy_notice: true },
      ip: "4.4.4.4"
    });
    assert.equal(noName.body.field, "name");
    const short = await auth.signUp({
      email: "x@example.test",
      password: "short",
      display_name: "Name",
      consents: { age_18: true, terms: true, privacy_notice: true },
      ip: "4.4.4.4"
    });
    assert.equal(short.body.field, "password");
  });
});
