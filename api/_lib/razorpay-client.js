"use strict";

/**
 * Minimal Razorpay Orders REST client (no SDK). Test mode via rzp_test_ keys.
 */

function basicAuthHeader(keyId, keySecret) {
  const token = Buffer.from(String(keyId) + ":" + String(keySecret), "utf8").toString(
    "base64"
  );
  return "Basic " + token;
}

function createRazorpayClient(deps) {
  const keyId = deps.keyId;
  const keySecret = deps.keySecret;
  const fetchFn = deps.fetch || fetch;
  const baseUrl = deps.baseUrl || "https://api.razorpay.com/v1";

  async function createOrder(input) {
    const amount = Number(input.amount);
    const currency = String(input.currency || "INR").toUpperCase();
    const receipt = String(input.receipt || "").slice(0, 40);
    const notes = input.notes && typeof input.notes === "object" ? input.notes : {};

    if (!Number.isFinite(amount) || amount < 1) {
      const err = new Error("invalid_amount");
      err.code = "invalid_amount";
      throw err;
    }

    const response = await fetchFn(baseUrl + "/orders", {
      method: "POST",
      headers: {
        Authorization: basicAuthHeader(keyId, keySecret),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        amount: Math.round(amount),
        currency: currency,
        receipt: receipt || undefined,
        notes: notes,
        payment_capture: 1
      })
    });

    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_err) {
      data = {};
    }

    if (!response.ok || !data.id) {
      const err = new Error("razorpay_order_failed");
      err.code = "razorpay_order_failed";
      err.status = response.status;
      throw err;
    }

    return {
      id: String(data.id),
      amount: Number(data.amount),
      currency: String(data.currency || currency).toUpperCase(),
      receipt: data.receipt || null,
      status: data.status || null
    };
  }

  /** Read one payment back from Razorpay (server-to-server, uses the secret key). */
  async function fetchPayment(paymentId) {
    const id = String(paymentId || "");
    if (!/^pay_[A-Za-z0-9]{6,40}$/.test(id)) {
      const err = new Error("invalid_payment_id");
      err.code = "invalid_payment_id";
      throw err;
    }
    const response = await fetchFn(baseUrl + "/payments/" + id, {
      method: "GET",
      headers: { Authorization: basicAuthHeader(keyId, keySecret) }
    });
    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_err) {
      data = {};
    }
    if (!response.ok || !data.id) {
      const err = new Error("razorpay_payment_fetch_failed");
      err.code = "razorpay_payment_fetch_failed";
      err.status = response.status;
      throw err;
    }
    return {
      id: String(data.id),
      order_id: data.order_id ? String(data.order_id) : null,
      amount: Number(data.amount),
      currency: String(data.currency || "").toUpperCase(),
      status: String(data.status || "")
    };
  }

  return { createOrder, fetchPayment, keyId };
}

module.exports = { createRazorpayClient, basicAuthHeader };
