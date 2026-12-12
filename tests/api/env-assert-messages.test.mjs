import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { assertProductionSecrets } = require("../../api/_lib/env.js");

function prodEnv(overrides) {
  return Object.assign(
    {
      isProduction: true,
      appEnv: "production",
      supabaseUrl: "https://example.supabase.co",
      supabaseServiceRoleKey: "sb_secret_value_not_logged",
      otpPepper: "real-otp-pepper",
      sessionSecret: "real-session-secret",
      csrfSecret: "real-csrf-secret",
      deliveryMode: "resend"
    },
    overrides || {}
  );
}

test("missing_env message names the missing variables (no values)", () => {
  assert.throws(
    () =>
      assertProductionSecrets(
        prodEnv({ supabaseUrl: "", supabaseServiceRoleKey: "" })
      ),
    (err) => {
      assert.equal(err.code, "missing_env");
      assert.equal(err.message, "missing_env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY");
      assert.ok(!/sb_secret|example\.supabase/.test(err.message));
      return true;
    }
  );
});

test("missing_env names only the one that is missing", () => {
  assert.throws(
    () => assertProductionSecrets(prodEnv({ supabaseServiceRoleKey: "" })),
    (err) => err.message === "missing_env: SUPABASE_SERVICE_ROLE_KEY"
  );
});

test("weak_secrets message names weak variables", () => {
  assert.throws(
    () =>
      assertProductionSecrets(
        prodEnv({
          otpPepper: "dev-otp-pepper-change-me",
          sessionSecret: "dev-session-secret-change-me"
        })
      ),
    (err) => {
      assert.equal(err.code, "weak_secrets");
      assert.equal(err.message, "weak_secrets: OTP_PEPPER, SESSION_SECRET");
      return true;
    }
  );
});

test("unsafe_delivery_mode names OTP_DELIVERY_MODE", () => {
  assert.throws(
    () => assertProductionSecrets(prodEnv({ deliveryMode: "stub_ok" })),
    (err) => err.message === "unsafe_delivery_mode: OTP_DELIVERY_MODE"
  );
});

test("non-production env does not throw", () => {
  assert.doesNotThrow(() =>
    assertProductionSecrets({
      isProduction: false,
      appEnv: "test",
      supabaseUrl: "",
      supabaseServiceRoleKey: "",
      otpPepper: "dev-x",
      sessionSecret: "dev-x",
      csrfSecret: "dev-x",
      deliveryMode: "stub_ok"
    })
  );
});
