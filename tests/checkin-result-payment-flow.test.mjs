import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = fs.readFileSync(path.join(root, "js/checkin-result.js"), "utf8");
const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

// ---- a very small fake DOM: just enough for js/checkin-result.js ------------

function makeEl(tag) {
  const el = {
    tag: tag || "div",
    textContent: "",
    className: "",
    hidden: false,
    disabled: false,
    href: "",
    type: "",
    children: [],
    parentNode: null,
    listeners: {},
    attrs: {},
    _html: "",
    _cache: {},
    get innerHTML() {
      return el._html;
    },
    set innerHTML(v) {
      el._html = String(v);
      el._cache = {};
      el.children = [];
    },
    setAttribute: function (k, v) {
      el.attrs[k] = v;
    },
    removeAttribute: function (k) {
      delete el.attrs[k];
    },
    addEventListener: function (type, fn) {
      (el.listeners[type] = el.listeners[type] || []).push(fn);
    },
    appendChild: function (c) {
      c.parentNode = el;
      el.children.push(c);
      return c;
    },
    insertBefore: function (c) {
      return el.appendChild(c);
    },
    removeChild: function (c) {
      el.children = el.children.filter(function (x) {
        return x !== c;
      });
    },
    closest: function () {
      return null;
    },
    querySelector: function (sel) {
      const m = /^\[([a-z-]+)\]$/.exec(sel);
      if (!m) return null;
      const attr = m[1];
      if (el._html && el._html.indexOf(attr) === -1) {
        // elements created from innerHTML only exist if the markup has them
        const child = el.children.find(function (c) {
          return c.attrs && attr in c.attrs;
        });
        return child || null;
      }
      if (!el._cache[attr]) {
        el._cache[attr] = makeEl("x");
        el._cache[attr].parentNode = el;
      }
      return el._cache[attr];
    },
    click: async function () {
      for (const fn of el.listeners.click || []) await fn();
    }
  };
  return el;
}

function setup(opts) {
  const server = {
    paid: false,
    confirmStatus: 200,
    confirmPaid: true,
    paidAfterStatusCalls: Infinity,
    calls: []
  };
  Object.assign(server, opts || {});
  let statusCalls = 0;

  const page = makeEl("main");
  const rootEl = makeEl("section");
  rootEl.closest = function () {
    return page;
  };
  const status = makeEl("p");
  page.querySelector = function (sel) {
    return sel === "[data-result-status]" ? status : null;
  };
  status.parentNode = page;

  const doc = {
    querySelector: function (sel) {
      return sel === "[data-checkin-result]" ? rootEl : null;
    },
    createElement: function (t) {
      return makeEl(t);
    },
    head: makeEl("head")
  };

  function reply(code, body) {
    return {
      ok: code >= 200 && code < 300,
      status: code,
      json: async function () {
        return body;
      }
    };
  }

  function resultBody() {
    const offer = { available: true, checkout_enabled: true, price_label: "Rs 299" };
    if (server.paid) {
      offer.detailed = { download_available: true };
      offer.payment = { payment_status: "paid", report_ready: true, job_status: "ready" };
    }
    return {
      ok: true,
      result: { attempt_id: ID, domains: [], observations: [], recommendations: [], report_offer: offer }
    };
  }

  const rzpInstances = [];
  function Razorpay(options) {
    this.options = options;
    this.closed = 0;
    this.handlers = {};
    rzpInstances.push(this);
  }
  Razorpay.prototype.on = function (evt, fn) {
    this.handlers[evt] = fn;
  };
  Razorpay.prototype.open = function () {};
  Razorpay.prototype.close = function () {
    this.closed += 1;
  };

  let clock = 0;
  const win = {
    location: {
      pathname: "/app/assessment/result/" + ID + "/",
      search: "",
      reloads: 0,
      reload: function () {
        win.location.reloads += 1;
      }
    },
    setTimeout: function (fn) {
      setImmediate(fn);
      return 0;
    },
    Razorpay: Razorpay
  };

  async function fetchStub(url, init) {
    const u = String(url);
    const method = (init && init.method) || "GET";
    server.calls.push(method + " " + u.split("?")[0]);
    if (u.indexOf("/api/csrf") === 0) return reply(200, { csrf_token: "t" });
    if (u.indexOf("/api/checkin/result/") === 0) return reply(200, resultBody());
    if (u === "/api/checkout/create") {
      return reply(200, {
        ok: true,
        order_id: ORDER,
        key_id: "rzp_test_x",
        razorpay_order_id: "order_AbCdEf123456",
        amount_paise: 29900,
        currency: "INR"
      });
    }
    if (u === "/api/checkout/confirm") {
      server.confirmBody = JSON.parse(init.body);
      if (server.confirmStatus !== 200) return reply(server.confirmStatus, { ok: false });
      if (server.confirmPaid) server.paid = true;
      return reply(200, { ok: true, payment_status: server.confirmPaid ? "paid" : "pending" });
    }
    if (u.indexOf("/api/checkout/status") === 0) {
      statusCalls += 1;
      if (statusCalls >= server.paidAfterStatusCalls) server.paid = true;
      return reply(200, {
        ok: true,
        payment_status: server.paid ? "paid" : "pending",
        report_ready: server.paid,
        job_status: server.paid ? "ready" : null
      });
    }
    if (u === "/api/checkout/fail") return reply(200, { ok: true });
    return reply(404, { ok: false });
  }

  const context = vm.createContext({
    document: doc,
    window: win,
    fetch: fetchStub,
    Date: { now: () => (clock += 1000) },
    console: console,
    setImmediate: setImmediate,
    URLSearchParams: URLSearchParams,
    encodeURIComponent: encodeURIComponent
  });
  context.window.document = doc;
  vm.runInContext(SOURCE, context);

  async function settle() {
    for (let i = 0; i < 80; i += 1) await new Promise((r) => setImmediate(r));
  }

  return { server, rootEl, status, rzpInstances, win, settle };
}

function reportEl(t) {
  return t.rootEl.querySelector("[data-result-report]");
}

async function clickBuy(t) {
  await t.settle();
  const report = reportEl(t);
  assert.ok(report.innerHTML.indexOf("data-report-buy") !== -1, "Buy card shown first");
  const buy = report.querySelector("[data-report-buy]");
  await buy.click();
  await t.settle();
  assert.equal(t.rzpInstances.length, 1, "checkout opened");
  return { buy, rzp: t.rzpInstances[0] };
}

const SUCCESS = {
  razorpay_order_id: "order_AbCdEf123456",
  razorpay_payment_id: "pay_AbCdEf123456",
  razorpay_signature: "a".repeat(64)
};

test("success: popup closed, confirm called once, card switches to Download without reload", async () => {
  const t = setup();
  const { buy, rzp } = await clickBuy(t);

  rzp.options.handler(SUCCESS);
  rzp.options.modal.ondismiss(); // Razorpay also dismisses after success
  await t.settle();

  assert.equal(rzp.closed >= 1, true, "checkout closed");
  assert.equal(t.server.calls.filter((c) => c === "POST /api/checkout/confirm").length, 1);
  assert.equal(t.server.confirmBody.order_id, ORDER);
  assert.equal(t.server.confirmBody.razorpay_payment_id, SUCCESS.razorpay_payment_id);
  assert.match(reportEl(t).innerHTML, /Download report/);
  assert.equal(t.win.location.reloads, 0, "no manual/forced reload needed");
  assert.equal(buy.disabled, true, "late dismiss did not re-enable Buy");
});

test("confirm fails (500) but the webhook recorded it: polling still switches the card", async () => {
  const t = setup({ confirmStatus: 500, paidAfterStatusCalls: 3 });
  const { rzp } = await clickBuy(t);

  rzp.options.handler(SUCCESS);
  await t.settle();

  const polls = t.server.calls.filter((c) => c === "GET /api/checkout/status").length;
  assert.ok(polls >= 3, "kept polling after confirm failed");
  assert.match(reportEl(t).innerHTML, /Download report/);
});

test("nothing confirms within 20s: clear message, no access, Check again offered", async () => {
  const t = setup({ confirmStatus: 500 });
  const { rzp } = await clickBuy(t);

  rzp.options.handler(SUCCESS);
  await t.settle();

  const card = reportEl(t);
  assert.doesNotMatch(card.innerHTML, /Download report/);
  const msg = card.querySelector("[data-report-msg]");
  assert.match(msg.textContent, /taking longer than usual/);
  assert.match(msg.textContent, /not be charged twice/);
  const again = msg.parentNode.children.find((c) => c.textContent === "Check again");
  assert.ok(again, "Check again button present");

  // the webhook lands later: Check again picks it up and switches the card
  t.server.paid = true;
  await again.click();
  await t.settle();
  assert.match(reportEl(t).innerHTML, /Download report/);
});

test("popup closed without paying: clear message, Buy re-enabled, no access", async () => {
  const t = setup();
  const { buy, rzp } = await clickBuy(t);

  rzp.options.modal.ondismiss();
  await t.settle();

  const msg = reportEl(t).querySelector("[data-report-msg]");
  assert.match(msg.textContent, /Checkout closed\. No access was granted/);
  assert.equal(buy.disabled, false);
  assert.equal(t.server.calls.includes("POST /api/checkout/confirm"), false);
  assert.doesNotMatch(reportEl(t).innerHTML, /Download report/);
});

test("failed payment: reported to the server, no confirm, no access, can retry", async () => {
  const t = setup();
  const { buy, rzp } = await clickBuy(t);

  await rzp.handlers["payment.failed"]();
  rzp.options.modal.ondismiss();
  await t.settle();

  const msg = reportEl(t).querySelector("[data-report-msg]");
  assert.match(msg.textContent, /Payment failed\. No access was granted/);
  assert.equal(buy.disabled, false);
  assert.ok(t.server.calls.includes("POST /api/checkout/fail"));
  assert.equal(t.server.calls.includes("POST /api/checkout/confirm"), false);
  assert.doesNotMatch(reportEl(t).innerHTML, /Download report/);
});
