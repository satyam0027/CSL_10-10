import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = fs.readFileSync(path.join(root, "js/checkin-history.js"), "utf8");
const HTML = fs.readFileSync(path.join(root, "app/assessment/history/index.html"), "utf8");
const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const WARNING =
  "You paid for a detailed report for this check-in. Deleting your data permanently removes the answers, scores and the report. You will not be able to download it again, and a new report needs a new payment. Download your report first if you want to keep it.";

// Tiny fake DOM: any "[attr]" selector yields one stable stub element.
function makeEl() {
  let text = "";
  const el = {
    className: "",
    hidden: false,
    disabled: false,
    href: "",
    type: "",
    value: "",
    children: [],
    listeners: {},
    parentNode: null,
    get textContent() {
      return text;
    },
    set textContent(v) {
      text = String(v);
      if (v === "") el.children = [];
    },
    addEventListener(type, fn) {
      (el.listeners[type] = el.listeners[type] || []).push(fn);
    },
    appendChild(c) {
      c.parentNode = el;
      el.children.push(c);
      return c;
    },
    insertBefore(c) {
      return el.appendChild(c);
    }
  };
  return el;
}

const tick = async (n) => {
  for (let i = 0; i < (n || 10); i += 1) await new Promise((r) => setImmediate(r));
};

/** Load the page script with a canned history reply; `later` answers any other fetch. */
async function render(historyBody, later) {
  const stubs = {};
  const stub = (sel) => (stubs[sel] = stubs[sel] || makeEl());
  const rootEl = makeEl();
  rootEl.querySelector = stub;
  const win = { location: { href: "" }, setTimeout };
  const calls = [];
  let first = true;
  const context = {
    window: win,
    document: {
      querySelector: (sel) => (sel === "[data-history]" ? rootEl : stub(sel)),
      createElement: () => makeEl(),
      body: makeEl()
    },
    fetch: async (url) => {
      calls.push(String(url));
      if (first) {
        first = false;
        return { ok: true, status: 200, json: async () => historyBody };
      }
      return { ok: true, status: 200, json: async () => (later ? later(String(url)) : {}) };
    },
    encodeURIComponent,
    URL,
    JSON,
    Promise,
    console
  };
  vm.runInNewContext(SOURCE, context);
  await tick();
  return {
    paid: stub("[data-delete-paid]"),
    downloads: stub("[data-delete-paid-downloads]"),
    calls,
    win
  };
}

function history(paidReports) {
  return {
    ok: true,
    caption: "c",
    attempts: [],
    retake: { can_start_new: true },
    paid_reports: paidReports
  };
}

test("the warning text is in the page, above the typed DELETE box", () => {
  assert.ok(HTML.includes(WARNING));
  assert.ok(HTML.indexOf("data-delete-word") > HTML.indexOf(WARNING));
  assert.ok(HTML.includes("data-delete-paid"));
});

test("no paid report: the warning stays hidden and there is no report button", async () => {
  const page = await render(history([]));
  assert.equal(page.paid.hidden, true);
  assert.equal(page.downloads.children.length, 0);
});

test("paid report: the warning shows and offers 'Download my report first'", async () => {
  const page = await render(history([{ attempt_id: ID, completed_label: "1 Dec", downloadable: true }]));
  assert.equal(page.paid.hidden, false);
  assert.equal(page.downloads.children.length, 1);
  assert.equal(page.downloads.children[0].textContent, "Download my report first");
});

test("paid but not ready: warning shows, no download button yet", async () => {
  const page = await render(history([{ attempt_id: ID, completed_label: "1 Dec", downloadable: false }]));
  assert.equal(page.paid.hidden, false);
  assert.equal(page.downloads.children.length, 0);
});

test("the button uses the normal report route and opens its signed link", async () => {
  const page = await render(
    history([{ attempt_id: ID, completed_label: "1 Dec", downloadable: true }]),
    () => ({ ok: true, download_url: "https://signed.example/r.pdf" })
  );
  for (const fn of page.downloads.children[0].listeners.click) await fn();
  await tick(5);
  assert.deepEqual(page.calls.slice(1), ["/api/checkin/report/" + ID + "?action=download"]);
  assert.equal(page.win.location.href, "https://signed.example/r.pdf");
});
