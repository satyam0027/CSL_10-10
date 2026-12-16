/**
 * Shared auth UI: return destinations and markup contracts.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AuthReturn = require("../js/auth-return.js");
globalThis.CSLAuthReturn = AuthReturn;
const AuthForms = require("../js/auth-forms.js");

describe("post-auth return destinations", () => {
  test("Join Free / missing return falls back to /app/", () => {
    assert.equal(AuthReturn.sanitizeReturnPath(null), "/app/");
    assert.equal(AuthReturn.sanitizeReturnPath(""), "/app/");
    assert.equal(AuthReturn.sanitizeReturnPath("https://evil.example/"), "/app/");
  });

  test("Yoga Nidra-style practice return stays on allow-list", () => {
    assert.equal(
      AuthReturn.sanitizeReturnPath("/app/practices/"),
      "/app/practices/"
    );
    assert.equal(
      AuthReturn.sanitizeReturnPath("/guided-practices/"),
      "/guided-practices/"
    );
  });

  test("no external redirects", () => {
    assert.equal(AuthReturn.sanitizeReturnPath("//evil.example"), "/app/");
    assert.equal(AuthReturn.sanitizeReturnPath("javascript:alert(1)"), "/app/");
  });

  test("login from the player returns to the same slug path", () => {
    const playerPath = "/app/practices/player/?slug=test-yoga-nidra-short";
    assert.equal(AuthForms.safePostAuthPath(playerPath), playerPath);
    assert.equal(
      AuthReturn.getReturnPathFromSearch(
        "?return=" + encodeURIComponent(playerPath)
      ),
      playerPath
    );
  });

  test("unsafe return values fall back or drop the unsafe part", () => {
    assert.equal(AuthForms.safePostAuthPath("https://evil.example"), "/app/");
    assert.equal(AuthForms.safePostAuthPath("//evil.example"), "/app/");
    assert.equal(AuthForms.safePostAuthPath("/\\evil.example"), "/app/");
    assert.equal(AuthForms.safePostAuthPath("/app/%5cevil"), "/app/");
    assert.equal(AuthForms.safePostAuthPath("/app/../x"), "/app/");
    assert.equal(
      AuthForms.safePostAuthPath("/app/practices/player/?slug=ok&next=https://evil.example"),
      "/app/practices/player/?slug=ok"
    );
    assert.equal(
      AuthReturn.getReturnPathFromSearch("?return=" + encodeURIComponent("https://evil.example")),
      "/app/"
    );
    assert.equal(
      AuthReturn.getReturnPathFromSearch("?return=" + encodeURIComponent("//evil.example")),
      "/app/"
    );
  });
});

describe("shared auth form assets", () => {
  test("auth-forms markup includes password register and login", () => {
    const src = fs.readFileSync(path.join(root, "js/auth-forms.js"), "utf8");
    assert.match(src, /Begin with yourself\./);
    assert.match(src, /Welcome back\./);
    assert.match(src, /Create free account/);
    assert.match(src, /Free to join\. No payment required\./);
    assert.match(src, /Sign in/);
    assert.match(src, /Forgot password\?/);
    assert.match(src, /type="password"/);
    assert.match(src, /data-password-toggle/);
    assert.match(src, /Show password/);
    assert.match(src, /minlength="8"/);
    assert.match(src, /Get Help/);
    assert.match(src, /Create Free Account/);
    assert.match(src, /AuthApi\.signUp/);
    assert.match(src, /AuthApi\.signIn/);
    assert.match(src, /AuthApi\.signInWithOtp/);
    assert.match(src, /AuthApi\.verifyOtp/);
    assert.match(src, /AuthApi\.signOut/);
    assert.match(src, /AuthApi\.resetPassword/);
    assert.match(src, /Email code/);
    assert.match(src, /otp_login_enabled/);
    assert.doesNotMatch(src, /\bAadhaar\b|\bPAN\b|\bmarital\b|\boccupation\b|medical history|\bincome\b/i);
  });

  test("public and app pages mount the shared system", () => {
    for (const file of [
      "login/index.html",
      "register/index.html",
      "forgot-password/index.html",
      "reset-password/index.html",
      "logout/index.html",
      "app/login/index.html",
      "app/register/index.html",
      "app/forgot-password/index.html",
      "app/reset-password/index.html",
      "app/logout/index.html"
    ]) {
      const html = fs.readFileSync(path.join(root, file), "utf8");
      assert.match(html, /data-auth-root/, file);
      assert.match(html, /auth-forms\.js/, file);
      assert.match(html, /auth-api\.js/, file);
      assert.match(html, /auth-forms\.css/, file);
      assert.match(html, /data-auth-page/, file);
    }
    assert.match(
      fs.readFileSync(path.join(root, "register/index.html"), "utf8"),
      /data-auth-mode="register"/
    );
    assert.match(
      fs.readFileSync(path.join(root, "login/index.html"), "utf8"),
      /data-auth-mode="login"/
    );
    assert.match(
      fs.readFileSync(path.join(root, "forgot-password/index.html"), "utf8"),
      /data-auth-mode="forgot"/
    );
    assert.match(
      fs.readFileSync(path.join(root, "reset-password/index.html"), "utf8"),
      /data-auth-mode="reset"/
    );
    assert.match(
      fs.readFileSync(path.join(root, "logout/index.html"), "utf8"),
      /data-auth-mode="logout"/
    );
  });
});
