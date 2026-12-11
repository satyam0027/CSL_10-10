import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  createNotificationService,
  sanitizePublicCopy
} = require("../../api/_lib/notification-service.js");
const { createMemoryAuthStore } = require("../../api/_lib/auth-store-memory.js");

test("sanitizePublicCopy strips sensitive lock-screen style text", () => {
  assert.equal(
    sanitizePublicCopy("Your Member ID CSL-123456 is ready", "safe"),
    "safe"
  );
  assert.equal(
    sanitizePublicCopy("OTP 482913 expires soon", "safe"),
    "safe"
  );
  assert.equal(
    sanitizePublicCopy("Welcome to CureSoulLife", "safe"),
    "Welcome to CureSoulLife"
  );
});

test("list mark read and unread count", async () => {
  const store = createMemoryAuthStore();
  const sent = [];
  const notifications = createNotificationService({
    store: store,
    sendEmail: async function (p) {
      sent.push(p);
      return { ok: true };
    },
    env: { deliveryMode: "stub_ok" }
  });

  await notifications.createInApp("u1", {
    title: "Welcome to CureSoulLife",
    body: "Your member space is ready."
  });
  await notifications.createInApp("u1", {
    title: "Practice reminder",
    body: "A quiet moment is waiting when you are ready."
  });

  const list = await notifications.listNotifications("u1");
  assert.equal(list.unread_count, 2);
  assert.equal(list.notifications.length, 2);

  const marked = await notifications.markRead("u1", list.notifications[0].id);
  assert.equal(marked.ok, true);
  assert.equal(marked.body.unread_count, 1);

  const all = await notifications.markAllRead("u1");
  assert.equal(all.body.unread_count, 0);
});

test("welcome email is transactional and safe", async () => {
  const store = createMemoryAuthStore();
  const sent = [];
  const notifications = createNotificationService({
    store: store,
    sendEmail: async function (p) {
      sent.push(p);
      return { ok: true };
    }
  });
  const result = await notifications.sendWelcome("u1", {
    email: "nisha@example.test",
    display_name: "Nisha First",
    locale: "en"
  });
  assert.equal(result.ok, true);
  assert.equal(result.email_sent, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /Welcome/i);
  assert.doesNotMatch(sent[0].text, /Member ID|CSL-|OTP|password|diagnos/i);

  const list = await notifications.listNotifications("u1");
  assert.ok(list.notifications.length >= 1);
});

test("marketing blocked without consent; whatsapp unavailable", async () => {
  const store = createMemoryAuthStore();
  const notifications = createNotificationService({
    store: store,
    sendEmail: async function () {
      return { ok: true };
    }
  });
  const blocked = await notifications.sendMarketing("u1", {
    title: "Offer",
    body: "A new course is open for enrolment.",
    channel: "email",
    email: "a@example.test"
  });
  assert.equal(blocked.sent, false);

  await store.appendConsentEvent({
    user_id: "u1",
    consent_type: "marketing",
    action: "accepted",
    notice_version: "v1",
    source: "test"
  });
  const wa = await notifications.sendMarketing("u1", {
    title: "Offer",
    body: "A new course is open for enrolment.",
    channel: "whatsapp"
  });
  assert.equal(wa.error, "whatsapp_unavailable");

  const ok = await notifications.sendMarketing("u1", {
    title: "Offer",
    body: "A new course is open for enrolment.",
    channel: "email",
    email: "a@example.test"
  });
  assert.equal(ok.sent, true);
});

test("reminder preferences reject whatsapp and require valid channel", async () => {
  const store = createMemoryAuthStore();
  const notifications = createNotificationService({ store: store });
  const wa = await notifications.setReminderPreferences("u1", {
    channel: "whatsapp",
    reminder_consent: true
  });
  assert.equal(wa.ok, false);
  assert.equal(wa.body.error, "whatsapp_unavailable");

  const saved = await notifications.setReminderPreferences("u1", {
    channel: "email",
    reminder_time: "07:30",
    language: "en",
    reminder_consent: true
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.body.reminders.channel, "email");
  assert.equal(saved.body.reminders.whatsapp_available, false);
});
