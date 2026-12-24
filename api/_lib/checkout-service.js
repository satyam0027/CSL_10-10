"use strict";

/**
 * Life Reset detailed-report checkout (Razorpay test mode).
 * Amount always from report_pricing. Entitlement scoped to attempt_id.
 * Grants only after webhook signature + amount/currency match.
 */

const crypto = require("crypto");
const { isTestAppEnv } = require("./env");
const {
  ASSESSMENT_KEY,
  PRODUCT_SKU,
  PROCESSOR,
  REPORT_KIND,
  REPORT_READY_EMAIL_SUBJECT,
  REPORT_READY_EMAIL_TEXT,
  REPORT_READY_INAPP_TITLE,
  REPORT_READY_INAPP_BODY
} = require("./checkout-constants");
const {
  assertRazorpayCheckoutAllowed,
  assertWebhookSecretConfigured
} = require("./razorpay-env");
const { createRazorpayClient } = require("./razorpay-client");
const { safeLog } = require("./safe-log");
const { sanitizePublicCopy } = require("./notification-service");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function timingSafeEqualString(a, b) {
  const left = Buffer.from(String(a || ""), "utf8");
  const right = Buffer.from(String(b || ""), "utf8");
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function verifyRazorpaySignature(rawBody, signature, webhookSecret) {
  const expected = crypto
    .createHmac("sha256", String(webhookSecret))
    .update(String(rawBody || ""), "utf8")
    .digest("hex");
  return timingSafeEqualString(expected, String(signature || "").trim());
}

function createCheckoutService(deps) {
  const db = deps.db;
  const env = deps.env || {};
  const rzpEnv = deps.rzpEnv || {};
  const razorpay =
    deps.razorpay ||
    (rzpEnv.keyId && rzpEnv.keySecret
      ? createRazorpayClient({
          keyId: rzpEnv.keyId,
          keySecret: rzpEnv.keySecret,
          fetch: deps.fetch
        })
      : null);
  const jobs = deps.jobs || null;
  const notify = deps.notify || null;
  const nowFn = deps.now || function () {
    return new Date();
  };

  function isoNow() {
    return nowFn().toISOString();
  }

  async function loadPricing() {
    const { data, error } = await db
      .from("report_pricing")
      .select(
        "id, assessment_key, product_sku, amount_paise, currency, is_active"
      )
      .eq("assessment_key", ASSESSMENT_KEY)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function loadProduct() {
    const { data, error } = await db
      .from("products")
      .select("id, sku, title, is_published")
      .eq("sku", PRODUCT_SKU)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function loadAttempt(attemptId) {
    if (!attemptId || !UUID_RE.test(String(attemptId))) return null;
    const { data, error } = await db
      .from("assessment_attempts")
      .select("id, assessment_key, user_id, status, completed_at")
      .eq("id", attemptId)
      .eq("assessment_key", ASSESSMENT_KEY)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function findOpenOrder(userId, attemptId, productId) {
    const { data, error } = await db
      .from("orders_payments")
      .select("*")
      .eq("user_id", userId)
      .eq("attempt_id", attemptId)
      .eq("product_id", productId)
      .in("status", ["created", "pending"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function findPaidOrderForAttempt(attemptId, productId) {
    const { data, error } = await db
      .from("orders_payments")
      .select("*")
      .eq("attempt_id", attemptId)
      .eq("product_id", productId)
      .eq("status", "paid")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function findOrderByProcessorOrderId(processorOrderId) {
    const { data, error } = await db
      .from("orders_payments")
      .select("*")
      .eq("processor", PROCESSOR)
      .eq("processor_order_id", processorOrderId)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function hasPaidOrderForAttempt(userId, attemptId) {
    if (!userId || !attemptId) return false;
    const product = await loadProduct();
    if (!product) return false;
    const paid = await findPaidOrderForAttempt(attemptId, product.id);
    return !!(paid && String(paid.user_id) === String(userId));
  }

  /**
   * Start checkout. Amount from report_pricing only. Login required.
   */
  async function createCheckout(options) {
    const userId = options.userId;
    const attemptId = options.attemptId;
    if (!userId) {
      return { ok: false, error: "auth_required", status: 401 };
    }
    if (!attemptId || !UUID_RE.test(String(attemptId))) {
      return { ok: false, error: "invalid_attempt", status: 400 };
    }

    try {
      assertRazorpayCheckoutAllowed(rzpEnv);
    } catch (err) {
      return {
        ok: false,
        error: err.code || "razorpay_forbidden",
        status: err.code === "live_key_forbidden" ? 403 : 503
      };
    }
    if (!razorpay) {
      return { ok: false, error: "razorpay_not_configured", status: 503 };
    }

    const attempt = await loadAttempt(attemptId);
    if (!attempt) return { ok: false, error: "not_found", status: 404 };
    if (String(attempt.user_id || "") !== String(userId)) {
      return { ok: false, error: "forbidden", status: 403 };
    }
    if (attempt.status !== "completed") {
      return { ok: false, error: "attempt_not_completed", status: 409 };
    }

    const pricing = await loadPricing();
    if (!pricing || pricing.amount_paise == null) {
      return { ok: false, error: "pricing_unavailable", status: 503 };
    }
    const amountPaise = Number(pricing.amount_paise);
    if (!Number.isFinite(amountPaise) || amountPaise < 1) {
      return { ok: false, error: "pricing_unavailable", status: 503 };
    }
    const currency = String(pricing.currency || "INR").toUpperCase();
    const testEnv = isTestAppEnv(env);
    if (!pricing.is_active && !testEnv) {
      return { ok: false, error: "checkout_closed", status: 403 };
    }

    const product = await loadProduct();
    if (!product) return { ok: false, error: "product_unavailable", status: 503 };

    const alreadyPaid = await findPaidOrderForAttempt(attemptId, product.id);
    if (alreadyPaid) {
      return {
        ok: true,
        already_paid: true,
        order_id: alreadyPaid.id,
        attempt_id: attemptId,
        status: "paid",
        amount_paise: alreadyPaid.amount_minor,
        currency: alreadyPaid.currency
      };
    }

    let order = await findOpenOrder(userId, attemptId, product.id);
    const now = isoNow();

    if (!order) {
      const insert = {
        user_id: userId,
        product_id: product.id,
        attempt_id: attemptId,
        status: "created",
        currency: currency,
        amount_minor: amountPaise,
        processor: PROCESSOR,
        description: "Life Reset detailed report",
        metadata: {
          product_sku: PRODUCT_SKU,
          assessment_key: ASSESSMENT_KEY,
          amount_source: "report_pricing"
        },
        created_at: now,
        updated_at: now
      };
      const { data: created, error: insErr } = await db
        .from("orders_payments")
        .insert(insert)
        .select("*")
        .single();
      if (insErr) throw insErr;
      order = created;
    } else if (
      Number(order.amount_minor) !== amountPaise ||
      String(order.currency).toUpperCase() !== currency
    ) {
      const { data: updated, error: upErr } = await db
        .from("orders_payments")
        .update({
          amount_minor: amountPaise,
          currency: currency,
          updated_at: now
        })
        .eq("id", order.id)
        .select("*")
        .single();
      if (upErr) throw upErr;
      order = updated;
    }

    let processorOrderId = order.processor_order_id;
    if (!processorOrderId) {
      const rzOrder = await razorpay.createOrder({
        amount: amountPaise,
        currency: currency,
        receipt: String(order.id).replace(/-/g, "").slice(0, 40),
        notes: {
          csl_order_id: order.id,
          attempt_id: attemptId,
          product_sku: PRODUCT_SKU
        }
      });
      processorOrderId = rzOrder.id;
      const { data: pending, error: pErr } = await db
        .from("orders_payments")
        .update({
          status: "pending",
          processor: PROCESSOR,
          processor_order_id: processorOrderId,
          amount_minor: amountPaise,
          currency: currency,
          updated_at: isoNow()
        })
        .eq("id", order.id)
        .select("*")
        .single();
      if (pErr) throw pErr;
      order = pending;
    }

    return {
      ok: true,
      already_paid: false,
      order_id: order.id,
      attempt_id: attemptId,
      status: order.status,
      key_id: rzpEnv.keyId,
      razorpay_order_id: order.processor_order_id,
      amount_paise: order.amount_minor,
      currency: order.currency,
      product_sku: PRODUCT_SKU
    };
  }

  async function getStatus(options) {
    const userId = options.userId;
    const attemptId = options.attemptId;
    if (!userId) return { ok: false, error: "auth_required", status: 401 };
    if (!attemptId || !UUID_RE.test(String(attemptId))) {
      return { ok: false, error: "invalid_attempt", status: 400 };
    }
    const attempt = await loadAttempt(attemptId);
    if (!attempt) return { ok: false, error: "not_found", status: 404 };
    if (String(attempt.user_id || "") !== String(userId)) {
      return { ok: false, error: "forbidden", status: 403 };
    }

    const product = await loadProduct();
    if (!product) {
      return {
        ok: true,
        attempt_id: attemptId,
        payment_status: "none",
        order_id: null,
        job_status: null,
        report_ready: false
      };
    }

    const paid = await findPaidOrderForAttempt(attemptId, product.id);
    const open = paid ? null : await findOpenOrder(userId, attemptId, product.id);
    const order = paid || open;

    let jobStatus = null;
    let reportReady = false;
    if (order) {
      const { data: job } = await db
        .from("report_generation_jobs")
        .select("status")
        .eq("order_id", order.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      jobStatus = job ? job.status : null;
    }
    const { data: report } = await db
      .from("reports")
      .select("id, status, storage_key, unlocked_at")
      .eq("attempt_id", attemptId)
      .eq("report_kind", REPORT_KIND)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (report && report.status === "ready" && report.storage_key) {
      reportReady = true;
      if (!jobStatus) jobStatus = "ready";
    }

    let paymentStatus = "none";
    if (paid) paymentStatus = "paid";
    else if (open && open.status === "failed") paymentStatus = "failed";
    else if (open) paymentStatus = open.status === "pending" ? "pending" : "created";

    return {
      ok: true,
      attempt_id: attemptId,
      payment_status: paymentStatus,
      order_id: order ? order.id : null,
      amount_paise: order ? order.amount_minor : null,
      currency: order ? order.currency : null,
      job_status: jobStatus,
      report_ready: reportReady
    };
  }

  async function recordWebhookEvent(row) {
    const { data, error } = await db
      .from("payment_webhook_events")
      .insert({
        event_id: row.event_id,
        payment_id: row.payment_id || null,
        order_id: row.order_id || null,
        amount_minor: row.amount_minor == null ? null : row.amount_minor,
        currency: row.currency || null,
        status: row.status,
        signature_ok: !!row.signature_ok,
        received_at: row.received_at || isoNow()
      })
      .select("id, event_id")
      .single();
    if (error) {
      if (
        error.code === "23505" ||
        /duplicate|unique/i.test(String(error.message || ""))
      ) {
        return { ok: true, duplicate: true };
      }
      throw error;
    }
    return { ok: true, duplicate: false, id: data.id };
  }

  async function findEntitlementByPurchaseRef(userId, productId, purchaseReference) {
    const { data, error } = await db
      .from("product_entitlements")
      .select("id, user_id, product_id, purchase_reference, status")
      .eq("user_id", userId)
      .eq("product_id", productId)
      .eq("purchase_reference", purchaseReference)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  }

  async function ensureReportUnlocked(order) {
    const now = isoNow();
    const { data: existing } = await db
      .from("reports")
      .select("id, status, storage_key, unlocked_at, order_id")
      .eq("attempt_id", order.attempt_id)
      .eq("report_kind", REPORT_KIND)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      const { data: updated, error } = await db
        .from("reports")
        .update({
          order_id: order.id,
          unlocked_at: existing.unlocked_at || now,
          user_id: order.user_id,
          updated_at: now
        })
        .eq("id", existing.id)
        .select("id, status, storage_key, unlocked_at")
        .single();
      if (error) throw error;
      return updated;
    }

    const { data: inserted, error: insErr } = await db
      .from("reports")
      .insert({
        attempt_id: order.attempt_id,
        user_id: order.user_id,
        report_kind: REPORT_KIND,
        status: "pending",
        order_id: order.id,
        unlocked_at: now,
        storage_key: null,
        metadata: { source: "checkout_webhook", ai: false },
        created_at: now,
        updated_at: now
      })
      .select("id, status, storage_key, unlocked_at")
      .single();
    if (insErr) throw insErr;
    return inserted;
  }

  async function grantAfterVerifiedPayment(order, payment) {
    if (!order.attempt_id || !order.product_id) {
      return { ok: false, error: "order_missing_attempt", granted: false };
    }
    if (order.status === "paid") {
      return { ok: true, granted: false, already: true, order_id: order.id };
    }

    const amountOk = Number(payment.amount) === Number(order.amount_minor);
    const currencyOk =
      String(payment.currency || "").toUpperCase() ===
      String(order.currency || "").toUpperCase();
    if (!amountOk || !currencyOk) {
      await db
        .from("orders_payments")
        .update({
          status: "failed",
          metadata: Object.assign({}, order.metadata || {}, {
            fail_reason: "amount_currency_mismatch",
            webhook_amount: payment.amount,
            webhook_currency: payment.currency
          }),
          updated_at: isoNow()
        })
        .eq("id", order.id);
      return { ok: false, error: "amount_currency_mismatch", granted: false };
    }

    const purchaseReference = String(payment.id);
    const now = isoNow();
    const { data: paidOrder, error: payErr } = await db
      .from("orders_payments")
      .update({
        status: "paid",
        processor_payment_id: purchaseReference,
        processor_order_id: payment.order_id || order.processor_order_id,
        updated_at: now
      })
      .eq("id", order.id)
      .eq("status", order.status)
      .select("*")
      .single();
    if (payErr) {
      // Concurrent update — re-read
      const again = await findOrderByProcessorOrderId(
        payment.order_id || order.processor_order_id
      );
      if (again && again.status === "paid") {
        return { ok: true, granted: false, already: true, order_id: again.id };
      }
      throw payErr;
    }

    const existingEnt = await findEntitlementByPurchaseRef(
      paidOrder.user_id,
      paidOrder.product_id,
      purchaseReference
    );
    if (!existingEnt) {
      const { error: entErr } = await db.from("product_entitlements").insert({
        user_id: paidOrder.user_id,
        product_id: paidOrder.product_id,
        source: "order",
        status: "active",
        starts_at: now,
        ends_at: null,
        purchase_reference: purchaseReference,
        usage_limit: 1,
        usage_count: 0
      });
      if (
        entErr &&
        entErr.code !== "23505" &&
        !/duplicate|unique/i.test(String(entErr.message || ""))
      ) {
        throw entErr;
      }
    }

    const report = await ensureReportUnlocked(paidOrder);
    let job = null;
    if (jobs && typeof jobs.enqueue === "function") {
      job = await jobs.enqueue({
        reportId: report.id,
        orderId: paidOrder.id,
        attemptId: paidOrder.attempt_id,
        userId: paidOrder.user_id
      });
      if (jobs.processOne && job && job.id) {
        try {
          await jobs.processOne(job.id);
        } catch (_jobErr) {
          safeLog("report_job_inline_failed", { job_id: job.id });
        }
      }
    }

    if (notify && typeof notify.reportReady === "function") {
      try {
        await notify.reportReady({
          userId: paidOrder.user_id,
          attemptId: paidOrder.attempt_id,
          orderId: paidOrder.id
        });
      } catch (_n) {
        safeLog("checkout_notify_failed", { order_id: paidOrder.id });
      }
    }

    return {
      ok: true,
      granted: true,
      already: false,
      order_id: paidOrder.id,
      attempt_id: paidOrder.attempt_id,
      report_id: report.id,
      job_id: job && job.id ? job.id : null
    };
  }

  function extractPaymentEntity(payload) {
    const event = String((payload && payload.event) || "");
    const payment =
      payload &&
      payload.payload &&
      payload.payload.payment &&
      payload.payload.payment.entity;
    if (payment && payment.id) {
      return {
        event: event,
        id: String(payment.id),
        order_id: payment.order_id ? String(payment.order_id) : null,
        amount: Number(payment.amount),
        currency: String(payment.currency || "").toUpperCase(),
        status: String(payment.status || "")
      };
    }
    const order =
      payload &&
      payload.payload &&
      payload.payload.order &&
      payload.payload.order.entity;
    if (order && order.id && /paid/i.test(String(order.status || ""))) {
      return {
        event: event,
        id: "order:" + String(order.id),
        order_id: String(order.id),
        amount: Number(order.amount),
        currency: String(order.currency || "").toUpperCase(),
        status: String(order.status || "")
      };
    }
    return null;
  }

  /**
   * Process Razorpay webhook. Signature must be computed on RAW body.
   */
  async function processWebhook(options) {
    const rawBody = String(options.rawBody || "");
    const signature = String(options.signature || "").trim();
    const eventIdHeader = String(options.eventId || "").trim();

    let webhookSecret;
    try {
      webhookSecret = assertWebhookSecretConfigured(rzpEnv);
    } catch (err) {
      return { ok: false, error: err.code || "webhook_secret_missing", status: 503 };
    }

    const signatureOk = verifyRazorpaySignature(rawBody, signature, webhookSecret);
    let payload = null;
    try {
      payload = rawBody ? JSON.parse(rawBody) : null;
    } catch (_err) {
      payload = null;
    }

    const payment = payload ? extractPaymentEntity(payload) : null;
    const eventId =
      eventIdHeader ||
      (payload && payload.id ? String(payload.id) : "") ||
      (payment
        ? String(payload.event || "event") + ":" + payment.id
        : crypto.createHash("sha256").update(rawBody).digest("hex"));

    const ledger = await recordWebhookEvent({
      event_id: eventId,
      payment_id: payment ? payment.id : null,
      order_id: payment ? payment.order_id : null,
      amount_minor: payment && Number.isFinite(payment.amount) ? payment.amount : null,
      currency: payment ? payment.currency : null,
      status: signatureOk
        ? payment
          ? payment.status || String(payload.event || "received")
          : "ignored"
        : "signature_invalid",
      signature_ok: signatureOk
    });

    if (!signatureOk) {
      return { ok: false, error: "invalid_signature", status: 400, granted: false };
    }

    if (ledger.duplicate) {
      return { ok: true, duplicate: true, granted: false };
    }

    if (!payment || !payment.order_id) {
      return { ok: true, ignored: true, granted: false };
    }

    const eventName = String((payload && payload.event) || "").toLowerCase();
    const failed =
      /payment\.failed|failed/i.test(eventName) ||
      /failed/i.test(String(payment.status || ""));
    if (failed) {
      const order = await findOrderByProcessorOrderId(payment.order_id);
      if (order && order.status !== "paid") {
        await db
          .from("orders_payments")
          .update({ status: "failed", updated_at: isoNow() })
          .eq("id", order.id);
      }
      return { ok: true, granted: false, failed: true };
    }

    const successEvent =
      eventName === "payment.captured" ||
      eventName === "order.paid" ||
      payment.status === "captured" ||
      payment.status === "paid";
    if (!successEvent) {
      return { ok: true, ignored: true, granted: false };
    }

    const order = await findOrderByProcessorOrderId(payment.order_id);
    if (!order) {
      return { ok: false, error: "order_not_found", status: 404, granted: false };
    }

    const result = await grantAfterVerifiedPayment(order, payment);
    return Object.assign({ status: result.ok ? 200 : 409 }, result);
  }

  /**
   * Browser "payment succeeded" hint -> server-verified confirmation.
   * Nothing the browser sends is trusted: the handler signature is checked with
   * the Razorpay secret, then the payment is read back from Razorpay and its
   * order, amount, currency and "captured" status must match our stored order.
   * Grant goes through the same idempotent path as the webhook, so a webhook
   * arriving before or after this call never double-grants.
   * If Razorpay cannot be reached the answer is "pending" (client keeps polling).
   */
  async function confirmPayment(options) {
    const userId = options.userId;
    if (!userId) return { ok: false, error: "auth_required", status: 401 };
    const orderId = String(options.orderId || "");
    const rzpOrderId = String(options.razorpayOrderId || "");
    const rzpPaymentId = String(options.razorpayPaymentId || "");
    const rzpSignature = String(options.razorpaySignature || "");
    if (
      !UUID_RE.test(orderId) ||
      !/^order_[A-Za-z0-9]{6,40}$/.test(rzpOrderId) ||
      !/^pay_[A-Za-z0-9]{6,40}$/.test(rzpPaymentId) ||
      !/^[0-9a-f]{64}$/i.test(rzpSignature)
    ) {
      return { ok: false, error: "validation", status: 400 };
    }

    try {
      assertRazorpayCheckoutAllowed(rzpEnv);
    } catch (err) {
      return { ok: false, error: err.code || "razorpay_forbidden", status: 503 };
    }

    const { data: order, error } = await db
      .from("orders_payments")
      .select("*")
      .eq("id", orderId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;
    if (!order) return { ok: false, error: "not_found", status: 404 };

    if (order.status === "paid") {
      return { ok: true, payment_status: "paid", granted: false, already: true };
    }
    if (!order.processor_order_id || order.processor_order_id !== rzpOrderId) {
      return { ok: false, error: "order_mismatch", status: 400 };
    }

    // Razorpay handler signature: HMAC-SHA256(order_id|payment_id, key_secret).
    const expected = crypto
      .createHmac("sha256", String(rzpEnv.keySecret))
      .update(rzpOrderId + "|" + rzpPaymentId, "utf8")
      .digest("hex");
    if (!timingSafeEqualString(expected, rzpSignature.toLowerCase())) {
      return { ok: false, error: "invalid_signature", status: 400 };
    }

    if (!razorpay || typeof razorpay.fetchPayment !== "function") {
      return { ok: true, payment_status: "pending", granted: false };
    }
    let payment;
    try {
      payment = await razorpay.fetchPayment(rzpPaymentId);
    } catch (_err) {
      return { ok: true, payment_status: "pending", granted: false };
    }
    if (!payment || payment.order_id !== order.processor_order_id) {
      return { ok: false, error: "order_mismatch", status: 400 };
    }
    if (payment.status === "failed") {
      return { ok: true, payment_status: "failed", granted: false };
    }
    if (payment.status !== "captured") {
      return { ok: true, payment_status: "pending", granted: false };
    }

    const result = await grantAfterVerifiedPayment(order, payment);
    if (!result.ok) {
      return { ok: false, error: result.error || "grant_failed", status: 409 };
    }
    return {
      ok: true,
      payment_status: "paid",
      granted: !!result.granted,
      already: !!result.already
    };
  }

  async function markOrderFailed(options) {
    const userId = options.userId;
    const orderId = options.orderId;
    if (!userId || !orderId) {
      return { ok: false, error: "validation", status: 400 };
    }
    const { data: order } = await db
      .from("orders_payments")
      .select("*")
      .eq("id", orderId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!order) return { ok: false, error: "not_found", status: 404 };
    if (order.status === "paid") {
      return { ok: true, status: "paid", order_id: order.id };
    }
    const { data: updated, error } = await db
      .from("orders_payments")
      .update({ status: "failed", updated_at: isoNow() })
      .eq("id", order.id)
      .select("id, status")
      .single();
    if (error) throw error;
    return { ok: true, status: updated.status, order_id: updated.id };
  }

  function createDefaultNotifier(notificationDeps) {
    const sendEmail = notificationDeps && notificationDeps.sendEmail;
    const store = notificationDeps && notificationDeps.store;
    const getUserEmail = notificationDeps && notificationDeps.getUserEmail;

    return {
      reportReady: async function (input) {
        if (store && store.findUserById) {
          let user = null;
          try {
            user = await store.findUserById(input.userId);
          } catch (_err) {
            user = null;
          }
          if (user && user.status === "closed") return;
        }
        if (store && store.createNotification) {
          await store.createNotification({
            user_id: input.userId,
            channel: "in_app",
            title: sanitizePublicCopy(
              REPORT_READY_INAPP_TITLE,
              "CureSoulLife update"
            ),
            body: sanitizePublicCopy(
              REPORT_READY_INAPP_BODY,
              "Open the app for details."
            ),
            status: "unread",
            related_kind: "report",
            related_id: input.attemptId || null,
            metadata: {
              purpose: "detailed_report_ready",
              safe_copy: true,
              no_scores: true,
              no_answers: true
            }
          });
        }
        if (sendEmail && getUserEmail) {
          const to = await getUserEmail(input.userId);
          if (to) {
            await sendEmail({
              to: to,
              subject: REPORT_READY_EMAIL_SUBJECT,
              text: REPORT_READY_EMAIL_TEXT,
              purpose: "detailed_report_ready"
            });
          }
        }
      }
    };
  }

  return {
    PRODUCT_SKU,
    ASSESSMENT_KEY,
    createCheckout,
    getStatus,
    processWebhook,
    confirmPayment,
    markOrderFailed,
    hasPaidOrderForAttempt,
    verifyRazorpaySignature,
    grantAfterVerifiedPayment,
    createDefaultNotifier,
    findPaidOrderForAttempt,
    loadPricing,
    loadProduct
  };
}

module.exports = {
  createCheckoutService,
  verifyRazorpaySignature,
  timingSafeEqualString
};
