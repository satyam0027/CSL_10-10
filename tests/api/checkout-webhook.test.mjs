import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { createMemoryCheckoutDb } from "../helpers/memory-checkout-db.mjs";

const require = createRequire(import.meta.url);
const {
  createCheckoutService,
  verifyRazorpaySignature
} = require("../../api/_lib/checkout-service.js");
const { assertRazorpayCheckoutAllowed } = require("../../api/_lib/razorpay-env.js");

const WEBHOOK_SECRET = "whsec_test_secret_for_hmac";
const USER_A = "11111111-1111-4111-8111-111111111111";
const ATTEMPT_A = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_B = "33333333-3333-4333-8333-333333333333";
const PRODUCT_ID = "44444444-4444-4444-8444-444444444444";
const PRICING_AMOUNT = 29900;

function sign(rawBody) {
  return crypto.createHmac("sha256", WEBHOOK_SECRET).update(rawBody, "utf8").digest("hex");
}

function seedDb(extraAttempts) {
  const attempts = [
    {
      id: ATTEMPT_A,
      assessment_key: "life_reset",
      user_id: USER_A,
      status: "completed",
      completed_at: "2026-12-11T10:00:00.000Z"
    }
  ];
  if (extraAttempts) attempts.push(...extraAttempts);
  return createMemoryCheckoutDb({
    report_pricing: [
      {
        id: "pricing-1",
        assessment_key: "life_reset",
        product_sku: "life-reset-detailed-report",
        amount_paise: PRICING_AMOUNT,
        currency: "INR",
        is_active: true
      }
    ],
    products: [
      {
        id: PRODUCT_ID,
        sku: "life-reset-detailed-report",
        title: "Life Reset Detailed Report",
        is_published: false
      }
    ],
    assessment_attempts: attempts
  });
}

function fakeRazorpay() {
  let n = 0;
  return {
    keyId: "rzp_test_demo",
    createOrder: async function (input) {
      n += 1;
      return {
        id: "order_test_" + n,
        amount: input.amount,
        currency: input.currency
      };
    }
  };
}

function buildService(db, overrides) {
  const jobsLog = [];
  const jobs = {
    enqueue: async function (input) {
      const job = {
        id: crypto.randomUUID(),
        report_id: input.reportId,
        order_id: input.orderId,
        attempt_id: input.attemptId,
        user_id: input.userId,
        status: "queued"
      };
      db._tables.report_generation_jobs.push(job);
      jobsLog.push(job);
      return job;
    },
    processOne: async function () {
      return { ok: true, status: "ready" };
    }
  };
  const notifyLog = [];
  return {
    service: createCheckoutService({
      db: db,
      env: { appEnv: "test", isProduction: false },
      rzpEnv: {
        keyId: "rzp_test_demo",
        keySecret: "test_secret",
        webhookSecret: WEBHOOK_SECRET,
        isProduction: false,
        appEnv: "test"
      },
      razorpay: (overrides && overrides.razorpay) || fakeRazorpay(),
      jobs: (overrides && overrides.jobs) || jobs,
      notify: {
        reportReady: async function (input) {
          notifyLog.push(input);
        }
      }
    }),
    jobsLog,
    notifyLog
  };
}

function paymentPayload(opts) {
  return {
    id: opts.eventId || "evt_" + crypto.randomUUID(),
    event: opts.event || "payment.captured",
    payload: {
      payment: {
        entity: {
          id: opts.paymentId || "pay_" + crypto.randomUUID().replace(/-/g, "").slice(0, 14),
          order_id: opts.razorpayOrderId,
          amount: opts.amount != null ? opts.amount : PRICING_AMOUNT,
          currency: opts.currency || "INR",
          status: opts.status || "captured"
        }
      }
    }
  };
}

async function createPendingOrder(service, attemptId) {
  const created = await service.createCheckout({
    userId: USER_A,
    attemptId: attemptId || ATTEMPT_A
  });
  assert.equal(created.ok, true);
  assert.ok(created.razorpay_order_id);
  return created;
}

test("verifyRazorpaySignature accepts matching HMAC of raw body", () => {
  const raw = '{"event":"payment.captured"}';
  assert.equal(verifyRazorpaySignature(raw, sign(raw), WEBHOOK_SECRET), true);
  assert.equal(verifyRazorpaySignature(raw, "deadbeef", WEBHOOK_SECRET), false);
});

test("refuse live Razorpay key when not production", () => {
  assert.throws(
    () =>
      assertRazorpayCheckoutAllowed({
        keyId: "rzp_live_abc",
        keySecret: "secret",
        isProduction: false,
        appEnv: "test"
      }),
    (err) => err && err.code === "live_key_forbidden"
  );
});

test("valid payment grants once", async () => {
  const db = seedDb();
  const { service, notifyLog, jobsLog } = buildService(db);
  const order = await createPendingOrder(service);
  const payload = paymentPayload({
    eventId: "evt_valid_once",
    razorpayOrderId: order.razorpay_order_id,
    paymentId: "pay_valid_once"
  });
  const raw = JSON.stringify(payload);
  const result = await service.processWebhook({
    rawBody: raw,
    signature: sign(raw),
    eventId: payload.id
  });
  assert.equal(result.ok, true);
  assert.equal(result.granted, true);
  assert.equal(db._tables.orders_payments.filter((o) => o.status === "paid").length, 1);
  assert.equal(db._tables.product_entitlements.length, 1);
  assert.equal(db._tables.product_entitlements[0].purchase_reference, "pay_valid_once");
  assert.equal(db._tables.reports.length, 1);
  assert.equal(db._tables.reports[0].attempt_id, ATTEMPT_A);
  assert.ok(db._tables.reports[0].unlocked_at);
  assert.equal(jobsLog.length, 1);
  assert.equal(notifyLog.length, 1);
  assert.ok(!JSON.stringify(notifyLog[0]).match(/score|answer/i));
});

test("duplicate webhook grants once", async () => {
  const db = seedDb();
  const { service } = buildService(db);
  const order = await createPendingOrder(service);
  const payload = paymentPayload({
    eventId: "evt_dup",
    razorpayOrderId: order.razorpay_order_id,
    paymentId: "pay_dup"
  });
  const raw = JSON.stringify(payload);
  const sig = sign(raw);
  const first = await service.processWebhook({
    rawBody: raw,
    signature: sig,
    eventId: payload.id
  });
  const second = await service.processWebhook({
    rawBody: raw,
    signature: sig,
    eventId: payload.id
  });
  assert.equal(first.granted, true);
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, true);
  assert.equal(second.granted, false);
  assert.equal(db._tables.orders_payments.filter((o) => o.status === "paid").length, 1);
  assert.equal(db._tables.product_entitlements.length, 1);
  assert.equal(db._tables.payment_webhook_events.length, 1);
});

test("wrong amount grants nothing", async () => {
  const db = seedDb();
  const { service } = buildService(db);
  const order = await createPendingOrder(service);
  const payload = paymentPayload({
    eventId: "evt_wrong_amt",
    razorpayOrderId: order.razorpay_order_id,
    paymentId: "pay_wrong_amt",
    amount: PRICING_AMOUNT - 1
  });
  const raw = JSON.stringify(payload);
  const result = await service.processWebhook({
    rawBody: raw,
    signature: sign(raw),
    eventId: payload.id
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "amount_currency_mismatch");
  assert.equal(result.granted, false);
  assert.equal(db._tables.orders_payments.filter((o) => o.status === "paid").length, 0);
  assert.equal(db._tables.product_entitlements.length, 0);
  assert.equal(db._tables.orders_payments[0].status, "failed");
});

test("bad signature grants nothing", async () => {
  const db = seedDb();
  const { service } = buildService(db);
  const order = await createPendingOrder(service);
  const payload = paymentPayload({
    eventId: "evt_bad_sig",
    razorpayOrderId: order.razorpay_order_id,
    paymentId: "pay_bad_sig"
  });
  const raw = JSON.stringify(payload);
  const result = await service.processWebhook({
    rawBody: raw,
    signature: "00".repeat(32),
    eventId: payload.id
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "invalid_signature");
  assert.equal(result.granted, false);
  assert.equal(db._tables.orders_payments.filter((o) => o.status === "paid").length, 0);
  assert.equal(db._tables.product_entitlements.length, 0);
  assert.equal(db._tables.payment_webhook_events[0].signature_ok, false);
});

test("failed payment grants nothing", async () => {
  const db = seedDb();
  const { service } = buildService(db);
  const order = await createPendingOrder(service);
  const payload = paymentPayload({
    eventId: "evt_fail",
    event: "payment.failed",
    razorpayOrderId: order.razorpay_order_id,
    paymentId: "pay_fail",
    status: "failed"
  });
  const raw = JSON.stringify(payload);
  const result = await service.processWebhook({
    rawBody: raw,
    signature: sign(raw),
    eventId: payload.id
  });
  assert.equal(result.ok, true);
  assert.equal(result.granted, false);
  assert.equal(result.failed, true);
  assert.equal(db._tables.orders_payments[0].status, "failed");
  assert.equal(db._tables.product_entitlements.length, 0);
});

test("a new attempt needs a new order", async () => {
  const db = seedDb([
    {
      id: ATTEMPT_B,
      assessment_key: "life_reset",
      user_id: USER_A,
      status: "completed",
      completed_at: "2026-12-11T12:00:00.000Z"
    }
  ]);
  const { service } = buildService(db);
  const orderA = await createPendingOrder(service, ATTEMPT_A);
  const payloadA = paymentPayload({
    eventId: "evt_attempt_a",
    razorpayOrderId: orderA.razorpay_order_id,
    paymentId: "pay_attempt_a"
  });
  const rawA = JSON.stringify(payloadA);
  const grantA = await service.processWebhook({
    rawBody: rawA,
    signature: sign(rawA),
    eventId: payloadA.id
  });
  assert.equal(grantA.granted, true);

  const paidForB = await service.hasPaidOrderForAttempt(USER_A, ATTEMPT_B);
  assert.equal(paidForB, false);

  const orderB = await createPendingOrder(service, ATTEMPT_B);
  assert.notEqual(orderB.order_id, orderA.order_id);
  assert.equal(orderB.attempt_id, ATTEMPT_B);
  assert.equal(orderB.already_paid, false);

  // Paying A must not unlock B's report row
  const reportsForB = db._tables.reports.filter((r) => r.attempt_id === ATTEMPT_B);
  assert.equal(reportsForB.length, 0);
  const reportsForA = db._tables.reports.filter((r) => r.attempt_id === ATTEMPT_A);
  assert.equal(reportsForA.length, 1);
});

test("createCheckout refuses live key outside production", async () => {
  const db = seedDb();
  const service = createCheckoutService({
    db: db,
    env: { appEnv: "test", isProduction: false },
    rzpEnv: {
      keyId: "rzp_live_should_block",
      keySecret: "secret",
      webhookSecret: WEBHOOK_SECRET,
      isProduction: false,
      appEnv: "test"
    },
    razorpay: fakeRazorpay()
  });
  const result = await service.createCheckout({
    userId: USER_A,
    attemptId: ATTEMPT_A
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "live_key_forbidden");
});
