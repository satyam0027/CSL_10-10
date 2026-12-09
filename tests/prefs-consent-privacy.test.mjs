/**
 * Preferences, append-only consent history, privacy controls, deletion.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { createConsentService } = require("../api/_lib/consent-service.js");
const { createPrivacyService } = require("../api/_lib/privacy-service.js");
const catalog = require("../api/_lib/consent-catalog.js");

describe("preferences defaults", () => {
  test("all five optional prefs start unchecked", async () => {
    const store = createMemoryAuthStore();
    const created = await store.createUserWithProfileAndContact({
      email: "prefs@example.com",
      display_name: "Prefs"
    });
    const consents = createConsentService({ store });
    const preferences = await consents.getPreferences(created.user.id);
    assert.deepEqual(preferences, {
      wellness_emails: false,
      whatsapp_updates: false,
      daily_practice_reminders: false,
      course_program_offers: false,
      optional_analytics: false
    });
  });

  test("saving a preference appends history and does not overwrite prior events", async () => {
    const store = createMemoryAuthStore();
    const created = await store.createUserWithProfileAndContact({
      email: "hist@example.com",
      display_name: "Hist"
    });
    const consents = createConsentService({ store });
    await consents.setPreferences(
      created.user.id,
      { wellness_emails: true },
      "account_settings"
    );
    await consents.setPreferences(
      created.user.id,
      { wellness_emails: false },
      "account_settings"
    );
    const state = await consents.latestConsentState(created.user.id);
    const wellness = state.events.filter((e) => e.consent_type === "wellness_emails");
    assert.equal(wellness.length, 2);
    assert.equal(wellness[0].action, "withdrawn");
    assert.equal(wellness[1].action, "accepted");
    assert.ok(wellness[0].notice_version);
    assert.ok(wellness[0].source);
    const prefs = await consents.getPreferences(created.user.id);
    assert.equal(prefs.wellness_emails, false);
  });

  test("reserved consent types are listed for later flows", () => {
    assert.deepEqual(catalog.RESERVED_CONSENT_TYPES, [
      "assessment_processing",
      "consultation_data",
      "web_push",
      "call_recording",
      "testimonials",
      "identifiable_research"
    ]);
  });
});

describe("privacy and deletion", () => {
  test("view my data and devices omit secrets", async () => {
    const store = createMemoryAuthStore();
    const created = await store.createUserWithProfileAndContact({
      email: "priv@example.com",
      display_name: "Priv"
    });
    await store.createSession({
      user_id: created.user.id,
      token_hash: "abc",
      expires_at: "2099-01-01T00:00:00.000Z",
      user_agent: "TestAgent"
    });
    const privacy = createPrivacyService({
      store,
      env: { otpPepper: "pepper", deliveryMode: "stub_ok" }
    });
    const data = await privacy.viewMyData(created.user, created.profile);
    assert.equal(data.display_id, created.user.display_id);
    assert.equal(Object.prototype.hasOwnProperty.call(data, "email"), false);
    const devices = await privacy.listDevices(created.user.id, null);
    assert.equal(devices.length, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(devices[0], "token_hash"), false);
  });

  test("deletion verifies, withdraws optional prefs, revokes sessions, shows honest status", async () => {
    const store = createMemoryAuthStore();
    const created = await store.createUserWithProfileAndContact({
      email: "del@example.com",
      display_name: "Del"
    });
    const consents = createConsentService({ store });
    await consents.setPreferences(created.user.id, { whatsapp_updates: true }, "account_settings");
    await store.createSession({
      user_id: created.user.id,
      token_hash: "sess-1",
      expires_at: "2099-01-01T00:00:00.000Z"
    });

    const privacy = createPrivacyService({
      store,
      env: { otpPepper: "pepper", deliveryMode: "stub_ok" },
      digitsFn: () => "654321"
    });

    const started = await privacy.startDeletion(created.user.id);
    assert.equal(started.ok, true);
    assert.ok(started.body.effects.retention.includes("never promised"));

    const codeRes = await privacy.requestDeletionCode(created.user.id);
    assert.equal(codeRes.ok, true);
    assert.equal(codeRes._testCode, "654321");

    const verified = await privacy.verifyDeletionCode(created.user.id, {
      challenge_id: codeRes.body.challenge_id,
      code: "654321"
    });
    assert.equal(verified.ok, true);

    const confirmed = await privacy.confirmDeletion(created.user.id);
    assert.equal(confirmed.ok, true);
    assert.match(confirmed.body.status_message, /not promised as instantly erased/i);
    assert.match(confirmed.body.status_message, /Backups expire/i);

    const prefs = await consents.getPreferences(created.user.id);
    assert.equal(prefs.whatsapp_updates, false);
    const user = await store.findUserById(created.user.id);
    assert.equal(user.status, "closed");
    const sessions = await store.listSessionsForUser(created.user.id);
    assert.ok(sessions.every((s) => s.revoked_at));
  });
});

describe("/app/account/ settings shell", () => {
  test("renders prefs, privacy controls and deletion effects", () => {
    const html = fs.readFileSync(path.join(root, "app/account/index.html"), "utf8");
    assert.match(html, /wellness_emails/);
    assert.match(html, /whatsapp_updates/);
    assert.match(html, /daily_practice_reminders/);
    assert.match(html, /course_program_offers/);
    assert.match(html, /optional_analytics/);
    assert.match(html, /Free access never depends/);
    assert.match(html, /OTP, booking, receipt/);
    assert.match(html, /data-privacy-action="view_my_data"/);
    assert.match(html, /data-privacy-action="request_copy"/);
    assert.match(html, /data-privacy-action="delete_account"/);
    assert.match(html, /Assessment processing/);
    assert.match(html, /never promised as instantly erased/i);
    assert.match(html, /Backups expire on their cycle/i);
  });
});
