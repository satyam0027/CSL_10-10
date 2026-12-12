import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { createMemoryCheckoutDb } from "../helpers/memory-checkout-db.mjs";

const require = createRequire(import.meta.url);
const { createCheckoutService } = require("../../api/_lib/checkout-service.js");

const KEY_SECRET = "rzp_test_secret_for_hmac";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "55555555-5555-4555-8555-555555555555";
const ATTEMPT_A = "22222222-2222-4222-8222-222222222222";
const PRODUCT_ID = "44444444-4444-4444-8444-444444444444";
const AMOUNT = 29900;
const RZP_ORDER = "order_AbCdEf123456";
const RZP_PAY = "pay_AbCdEf123456";

function seedDb() {
  return createMemoryCheckoutDb({
    report_pricing: [
      {
        id: "pricing-1",
        assessment_key: "life_reset",
        product_sku: "life-reset-detailed-report",
        amount_paise: AMOUNT,
        currency: "INR",
        is_active: true
      }
    ],
    products: [
      { id: PRODUCT_ID, sku: "life-reset-detailed-report", title: "Report", is_published: false }
    ],
    assessment_attempts: [
      {
        id: ATTEMPT_A,
        assessment_key: "life_reset",
        user_id: USER_A,
        status: "completed",
        completed_at: "2026-12-11T10:00:00.000Z"
      }
    ]
  });
}

function build(db, payment) {
  const notifyLog = [];
  const razorpay = {
    keyId: "rzp_test_demo",
    createOrder: async (input) => ({ id: RZP_ORDER, amount: input.amount, currency: input.currency }),
    fetchPayment: async () => {
      if (payment instanceof Error) throw payment;
      return payment;
    }
  };
  const jobs = {
    enqueue: async (input) => {
      const job = { id: crypto.randomUUID(), order_id: input.orderId, status: "queued" };
      db._tables.report_generation_jobs.push(job);
      return job;
    },
    processOne: async () => ({ ok: true })
  };
  const service = createCheckoutService({
    db: db,
    env: { appEnv: "test", isProduction: false },
    rzpEnv: {
      keyId: "rzp_test_demo",
      keySecret: KEY_SECRET,
      webhookSecret: "whsec",
      isProduction: false,
      appEnv: "test"
    },
    razorpay: razorpay,
    jobs: jobs,
    notify: { reportReady: async (i) => notifyLog.push(i) }
  });
  return { service, notifyLog };
}

function goodPayment(over) {
  return Object.assign(
    { id: RZP_PAY, order_id: RZP_ORDER, amount: AMOUNT, currency: "INR", status: "captured" },
    over || {}
  );
}

function handlerSig(orderId, payId) {
  return crypto.createHmac("sha256", KEY_SECRET).update(orderId + "|" + payId).digest("hex");
}

async function newOrder(service) {
  const created = await service.createCheckout({ userId: USER_A, attemptId: ATTEMPT_A });
  assert.equal(created.ok, true);
  return created;
}

function confirmArgs(created, over) {
  return Object.assign(
    {
      userId: USER_A,
      orderId: created.order_id,
      razorpayOrderId: RZP_ORDER,
      razorpayPaymentId: RZP_PAY,
      razorpaySignature: handlerSig(RZP_ORDER, RZP_PAY)
    },
    over || {}
  );
}

function counts(db) {
  return {
    paid: db._tables.orders_payments.filter((o) => o.status === "paid").length,
    entitlements: db._tables.product_entitlements.length
  };
}

test("confirm: verified captured payment grants once; repeating or a late webhook adds nothing", async () => {
  const db = seedDb();
  const { service, notifyLog } = build(db, goodPayment());
  const created = await newOrder(service);

  const first = await service.confirmPayment(confirmArgs(created));
  assert.equal(first.ok, true);
  assert.equal(first.payment_status, "paid");
  assert.equal(first.granted, true);
  assert.deepEqual(counts(db), { paid: 1, entitlements: 1 });

  const again = await service.confirmPayment(confirmArgs(created));
  assert.equal(again.payment_status, "paid");
  assert.equal(again.granted, false);
  assert.deepEqual(counts(db), { paid: 1, entitlements: 1 });
  assert.equal(notifyLog.length, 1);

  const status = await service.getStatus({ userId: USER_A, attemptId: ATTEMPT_A });
  assert.equal(status.payment_status, "paid");
});

test("confirm: bad signature grants nothing", async () => {
  const db = seedDb();
  const { service } = build(db, goodPayment());
  const created = await newOrder(service);
  const res = await service.confirmPayment(
    confirmArgs(created, { razorpaySignature: "0".repeat(64) })
  );
  assert.equal(res.ok, false);
  assert.equal(res.error, "invalid_signature");
  assert.deepEqual(counts(db), { paid: 0, entitlements: 0 });
});

test("confirm: wrong amount, wrong order or non-captured payment grants nothing", async () => {
  for (const payment of [
    goodPayment({ amount: 100 }),
    goodPayment({ currency: "USD" }),
    goodPayment({ order_id: "order_SomeOtherOrder1" }),
    goodPayment({ status: "authorized" }),
    goodPayment({ status: "created" }),
    goodPayment({ status: "failed" })
  ]) {
    const db = seedDb();
    const { service } = build(db, payment);
    const created = await newOrder(service);
    const res = await service.confirmPayment(confirmArgs(created));
    assert.notEqual(res.payment_status, "paid", JSON.stringify(payment));
    assert.equal(counts(db).entitlements, 0, JSON.stringify(payment));
    assert.equal(counts(db).paid, 0, JSON.stringify(payment));
  }
});

test("confirm: Razorpay unreachable answers pending (client keeps polling), grants nothing", async () => {
  const db = seedDb();
  const { service } = build(db, new Error("network down"));
  const created = await newOrder(service);
  const res = await service.confirmPayment(confirmArgs(created));
  assert.equal(res.ok, true);
  assert.equal(res.payment_status, "pending");
  assert.deepEqual(counts(db), { paid: 0, entitlements: 0 });
});

test("confirm: another member cannot confirm someone else's order; junk input is refused", async () => {
  const db = seedDb();
  const { service } = build(db, goodPayment());
  const created = await newOrder(service);

  const other = await service.confirmPayment(confirmArgs(created, { userId: USER_B }));
  assert.equal(other.ok, false);
  assert.equal(other.status, 404);

  const junk = await service.confirmPayment(confirmArgs(created, { razorpayPaymentId: "x" }));
  assert.equal(junk.ok, false);
  assert.equal(junk.status, 400);

  const anon = await service.confirmPayment(confirmArgs(created, { userId: null }));
  assert.equal(anon.status, 401);
  assert.deepEqual(counts(db), { paid: 0, entitlements: 0 });
});

test("confirm: an order that was marked failed can still be paid after a retry in the popup", async () => {
  const db = seedDb();
  const { service } = build(db, goodPayment());
  const created = await newOrder(service);
  await service.markOrderFailed({ userId: USER_A, orderId: created.order_id });

  const res = await service.confirmPayment(confirmArgs(created));
  assert.equal(res.payment_status, "paid");
  assert.deepEqual(counts(db), { paid: 1, entitlements: 1 });
});
