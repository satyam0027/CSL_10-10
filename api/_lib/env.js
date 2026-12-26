"use strict";

const { loadProjectEnv } = require("./load-env");

// Load .env.local for local scripts / vercel dev. Never logs values.
loadProjectEnv();

function read(name, fallback) {
  const value = process.env[name];
  if (value == null || String(value).trim() === "") return fallback;
  return String(value).trim();
}

function required(name) {
  const value = read(name);
  if (!value) {
    const err = new Error("missing_env");
    err.code = "missing_env";
    err.env = name;
    throw err;
  }
  return value;
}

function getAuthEnv() {
  const deliveryMode = read("OTP_DELIVERY_MODE", "stub_fail");
  const appEnv = read("APP_ENV", read("NODE_ENV", "development")).toLowerCase();
  const isProduction =
    appEnv === "production" ||
    read("NODE_ENV", "") === "production" ||
    read("VERCEL_ENV", "") === "production";

  const emailConfirmRaw = read("EMAIL_CONFIRM_REQUIRED", "").toLowerCase();
  let emailConfirmRequired;
  if (emailConfirmRaw === "true" || emailConfirmRaw === "1") emailConfirmRequired = true;
  else if (emailConfirmRaw === "false" || emailConfirmRaw === "0") emailConfirmRequired = false;
  else emailConfirmRequired = isProduction || appEnv === "production";

  return {
    appEnv: appEnv === "production" ? "production" : appEnv === "test" ? "test" : appEnv,
    supabaseUrl: read("SUPABASE_URL", ""),
    // Anon key is server-config only — never send to the browser (Part 03).
    supabaseAnonKey: read("SUPABASE_ANON_KEY", ""),
    supabaseServiceRoleKey: read("SUPABASE_SERVICE_ROLE_KEY", ""),
    otpPepper: read("OTP_PEPPER", read("SESSION_SECRET", "dev-otp-pepper-change-me")),
    sessionSecret: read("SESSION_SECRET", "dev-session-secret-change-me"),
    csrfSecret: read("CSRF_SECRET", read("SESSION_SECRET", "dev-csrf-secret-change-me")),
    sessionDays: Math.max(1, Number(read("AUTH_SESSION_DAYS", "60")) || 60),
    staffSessionHours: Math.max(1, Number(read("AUTH_STAFF_SESSION_HOURS", "8")) || 8),
    reauthMinutes: Math.max(5, Number(read("AUTH_REAUTH_MINUTES", "15")) || 15),
    cookieSecure: read("COOKIE_SECURE", "true") !== "false",
    // false in test; true in production (override with EMAIL_CONFIRM_REQUIRED)
    emailConfirmRequired: emailConfirmRequired,
    authRedirectBase: read("AUTH_REDIRECT_BASE", read("SITE_URL", "")).replace(/\/$/, ""),
    siteUrl: read("SITE_URL", read("AUTH_REDIRECT_BASE", "")).replace(/\/$/, ""),
    minPasswordLength: Math.max(8, Number(read("AUTH_MIN_PASSWORD_LENGTH", "8")) || 8),
    // Email OTP login via Supabase Auth (SMTP configured in Supabase / Resend).
    otpLoginEnabled:
      read("OTP_LOGIN_ENABLED", "false").toLowerCase() === "true" ||
      read("OTP_LOGIN_ENABLED", "") === "1",
    deliveryMode,
    resendApiKey: read("RESEND_API_KEY", ""),
    otpFromEmail: read("OTP_FROM_EMAIL", ""),
    otpFromName: read("OTP_FROM_NAME", "CureSoulLife"),
    supportEmail: read("SUPPORT_EMAIL", "curesoullife@gmail.com"),
    supportUrl: read("SUPPORT_URL", "/contact"),
    isProduction: isProduction,
    vercelEnv: read("VERCEL_ENV", "").toLowerCase()
  };
}

function assertProductionSecrets(env) {
  if (!env.isProduction && env.appEnv !== "production") return;
  // Names only in messages — never values.
  const missing = [];
  if (!env.supabaseUrl) missing.push("SUPABASE_URL");
  if (!env.supabaseServiceRoleKey) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (missing.length) {
    throw Object.assign(new Error("missing_env: " + missing.join(", ")), {
      code: "missing_env",
      env: "SUPABASE",
      names: missing
    });
  }
  const weak = [];
  if (String(env.otpPepper || "").startsWith("dev-")) weak.push("OTP_PEPPER");
  if (String(env.sessionSecret || "").startsWith("dev-")) weak.push("SESSION_SECRET");
  if (String(env.csrfSecret || "").startsWith("dev-")) weak.push("CSRF_SECRET");
  if (weak.length) {
    throw Object.assign(new Error("weak_secrets: " + weak.join(", ")), {
      code: "weak_secrets",
      names: weak
    });
  }
  if (env.deliveryMode === "stub_ok") {
    throw Object.assign(new Error("unsafe_delivery_mode: OTP_DELIVERY_MODE"), {
      code: "unsafe_delivery_mode",
      names: ["OTP_DELIVERY_MODE"]
    });
  }
}

/** True only for the TEST project workflow (seed + test-password login). */
function isTestAppEnv(env) {
  const e = env || getAuthEnv();
  return e.appEnv === "test" && !e.isProduction;
}

/**
 * Test experts may be shown only when APP_ENV=test, and never on Vercel
 * Production. Vercel Preview sets NODE_ENV=production, so NODE_ENV and the
 * broader isProduction flag must not hide them.
 */
function mayShowTestExperts(env) {
  const e = env || getAuthEnv();
  const fromEnv = e.vercelEnv != null ? String(e.vercelEnv).trim().toLowerCase() : "";
  const fromProcess = read("VERCEL_ENV", "").toLowerCase();
  // Either signal is enough to refuse. A preview-labelled env object must not
  // override a live Vercel Production process.
  if (fromEnv === "production" || fromProcess === "production") return false;
  return String(e.appEnv || "").toLowerCase() === "test";
}

module.exports = {
  read,
  required,
  getAuthEnv,
  assertProductionSecrets,
  isTestAppEnv,
  mayShowTestExperts
};
