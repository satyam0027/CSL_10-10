/**
 * Part 8 Step 2 — /app/admin/experts/ run in a vm against a fake DOM built from
 * the real HTML. CSLAuthApi calls go through the real /api/admin catch-all (real
 * session, MFA, permissions) over the memory store.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildDocument, makeEvent, tick } from "./helpers/fake-dom.mjs";
import { httpHarness } from "./helpers/admin-http.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HTML = fs.readFileSync(path.join(root, "app/admin/experts/index.html"), "utf8");
const SRC = fs.readFileSync(path.join(root, "js/admin-experts.js"), "utf8");
const CSS = fs.readFileSync(path.join(root, "css/admin-experts.css"), "utf8");
const AUTH_SRC = fs.readFileSync(path.join(root, "js/auth-api.js"), "utf8");
const page = require("../js/admin-experts.js");
const { SETTINGS_RANGES } = require("../api/_lib/admin-experts-service.js");

const HOSTILE = "<img src=x onerror=alert(1)>";
const ADMIN_DIR = path.join(root, "app/admin");
const ADMIN_PAGES = fs.readdirSync(ADMIN_DIR).filter((n) => fs.existsSync(path.join(ADMIN_DIR, n, "index.html")));

function bridge(h, token, opts) {
  const o = opts || {};
  const sent = [];
  return {
    sent,
    getMe: async () => o.me || { ok: true, status: 200, data: { ok: true, signed_in: true, mfa_required: true, mfa_verified: true } },
    async adminExpertsGet(params) {
      const query = { path: ["experts"] };
      ["id", "view"].forEach((k) => {
        if (params && params[k]) query[k] = params[k];
      });
      sent.push(["GET", Object.assign({}, params)]);
      const search = new URLSearchParams(Object.entries(query).filter(([k]) => k !== "path")).toString();
      const r = await h.call({ method: "GET", token, url: "/api/admin/experts" + (search ? "?" + search : ""), query });
      return { ok: r.status < 400, status: r.status, data: r.body || {} };
    },
    async adminExpertsPost(action, payload) {
      sent.push(["POST", action, payload]);
      const r = await h.call({ method: "POST", token, url: "/api/admin/experts", query: { path: ["experts"] }, body: Object.assign({}, payload, { action }) });
      return { ok: r.status < 400, status: r.status, data: r.body || {} };
    }
  };
}

async function mountPage(api) {
  const doc = buildDocument(HTML);
  const context = {
    document: doc,
    CSLAuthApi: api,
    console: { log() {}, info() {}, warn() {}, error() {} },
    Promise,
    fetch: () => {
      throw new Error("no direct fetch expected");
    }
  };
  vm.runInNewContext(SRC, context, { filename: "admin-experts.js" });
  await tick(80);
  const q = (sel) => doc.querySelector(sel);
  return {
    doc,
    q,
    qa: (sel) => doc.querySelectorAll(sel),
    text: (sel) => q(sel).textContent,
    settle: () => tick(80),
    click: async (el) => {
      el.dispatchEvent(makeEvent("click"));
      await tick(80);
    },
    submit: async (sel) => {
      q(sel).dispatchEvent(makeEvent("submit"));
      await tick(80);
    },
    tab: async (name) => {
      q('[data-tab="' + name + '"]').dispatchEvent(makeEvent("click"));
      await tick(80);
    }
  };
}

function cellTexts(tbody) {
  return tbody.children.map((tr) => tr.children.map((td) => td.textContent));
}

function buttonIn(container, text) {
  return container.querySelectorAll("button").find((b) => b.textContent === text);
}

/** One expert with a paid service whose fee is entered but not approved, and a free one. */
async function seed(h) {
  const member = await h.user("zz-member.page.experts@curesoullife.test", null, false);
  const ex = h.store.expertsAdmin();
  const expert = await ex.insertExpert({
    user_id: member.id,
    slug: "asha-example",
    display_name: HOSTILE,
    languages: ["en"],
    categories: ["yoga"],
    timezone: "Asia/Kolkata",
    status: "draft",
    is_registered_practitioner: false,
    is_test: false
  });
  await ex.insertService({ expert_id: expert.id, service_code: "asha-paid", category: "yoga", service_kind: "wellness", title: "Paid session", duration_minutes: 30, buffer_minutes: 10, is_free: false, fee_paise: 49900, currency: "INR", fee_approved: false, is_active: false });
  await ex.insertService({ expert_id: expert.id, service_code: "asha-free", category: "yoga", service_kind: "wellness", title: "Free session", duration_minutes: 15, buffer_minutes: 5, is_free: true, fee_paise: null, currency: "INR", fee_approved: false, is_active: false });
  await h.store.createLegalEntity({ code: "zz-entity", legal_name: "zz Entity (TEST)" });
  return { expert, member };
}

describe("admin experts page", () => {
  test("an owner sees every tab; names are text; fees carry 'Proposed, not approved'; medical and retention are read-only", async () => {
    const h = await httpHarness();
    await seed(h);
    const owner = await h.user("zz-owner.page.experts@curesoullife.test", "admin:owner", true);
    const p = await mountPage(bridge(h, owner.token));
    assert.equal(p.q("[data-admin-console]").hidden, false);
    assert.equal(p.q("[data-forbidden]").hidden, true);
    for (const tab of ["experts", "credentials", "services", "availability", "blocks", "settings"]) {
      assert.equal(p.q('[data-tab="' + tab + '"]').hidden, false, tab);
    }
    const nameCell = p.q("[data-expert-rows]").children[0].children[0];
    assert.equal(nameCell.textContent, HOSTILE);
    assert.equal(nameCell.querySelectorAll("img").length, 0, "a hostile name is never parsed into elements");

    await p.tab("services");
    assert.equal(p.q('[data-section="services"]').hidden, false);
    assert.equal(p.text("[data-medical-notice]"), "Medical consultation: OFF. Needs legal sign-off and a verified practitioner.");
    assert.match(p.text("[data-medical-reason]"), /^Medical is not available: .*verified registered practitioner/);
    const medicalOption = p.q('[data-svc-form] [name="service_kind"]').querySelectorAll("option").find((o) => o.getAttribute("value") === "medical");
    assert.equal(medicalOption.disabled, true, "medical is disabled and the reason is shown");
    const rows = cellTexts(p.q("[data-svc-rows]"));
    const paid = rows.find((r) => r[0].startsWith("Paid session"));
    const free = rows.find((r) => r[0].startsWith("Free session"));
    assert.equal(paid[4], "₹499Proposed, not approved");
    assert.equal(free[4], "Free");
    assert.ok(buttonIn(p.q("[data-svc-rows]"), "Approve fee"), "the owner gets Approve fee");
    const entities = p.q("[data-legal-entities]").querySelectorAll("option").map((o) => o.textContent);
    assert.ok(entities.includes("zz Entity (TEST) (zz-entity)"), "legal entities are picked from the list");

    await p.tab("settings");
    assert.equal(p.text("[data-settings-medical]"), "Medical consultation: OFF. Needs legal sign-off and a verified practitioner.");
    assert.equal(p.text("[data-retention-notice]"), "No automatic deletion.");
    const inputs = p.q("[data-settings-fields]").querySelectorAll("input");
    assert.equal(inputs.length, Object.keys(page.SETTINGS_LABELS).length);
    assert.equal(inputs.some((i) => /medical|retention|auto_delete/.test(i.name)), false, "no medical or retention input");
    const hold = inputs.find((i) => i.name === "hold_minutes");
    assert.deepEqual([Number(hold.getAttribute("min")), Number(hold.getAttribute("max"))], SETTINGS_RANGES.hold_minutes);
    const retention = cellTexts(p.q("[data-retention-rows]"));
    assert.equal(retention.length, 14);
    assert.ok(retention.every((r) => r[2] === "Off" && r.length === 3), "retention rows have no action buttons");
    assert.deepEqual(p.doc.innerHTMLWrites, []);
  });

  test("approving the fee from the page changes the label to Approved", async () => {
    const h = await httpHarness();
    await seed(h);
    const owner = await h.user("zz-owner2.page.experts@curesoullife.test", "admin:owner", true);
    const p = await mountPage(bridge(h, owner.token));
    await p.tab("services");
    await p.click(buttonIn(p.q("[data-svc-rows]"), "Approve fee"));
    assert.equal(p.text("[data-admin-status]"), "Fee approved.");
    const paid = cellTexts(p.q("[data-svc-rows]")).find((r) => r[0].startsWith("Paid session"));
    assert.equal(paid[4], "₹499Approved");
    assert.equal(buttonIn(p.q("[data-svc-rows]"), "Approve fee"), undefined);
  });

  test("expert_ops: no Blocks or Settings tab, no Approve fee; adding a credential and a rule works from the forms", async () => {
    const h = await httpHarness();
    await seed(h);
    const ops = await h.user("zz-ops.page.experts@curesoullife.test", "admin:expert_ops", true);
    const api = bridge(h, ops.token);
    const p = await mountPage(api);
    assert.equal(p.q('[data-tab="blocks"]').hidden, true);
    assert.equal(p.q('[data-tab="settings"]').hidden, true);
    assert.equal(p.q('[data-tab="services"]').hidden, false);
    assert.equal(api.sent.some((s) => s[0] === "GET" && s[1].view === "settings"), false);

    await p.tab("services");
    assert.equal(buttonIn(p.q("[data-svc-rows]"), "Approve fee"), undefined);
    assert.ok(cellTexts(p.q("[data-svc-rows]")).some((r) => r[4] === "₹499Proposed, not approved"));

    await p.tab("credentials");
    const credForm = p.q("[data-cred-form]");
    credForm.querySelector('[name="credential_kind"]').value = "registration";
    credForm.querySelector('[name="title"]').value = "Registration";
    await p.submit("[data-cred-form]");
    assert.match(p.text("[data-admin-error]"), /registration number and issuing authority/);
    credForm.querySelector('[name="credential_kind"]').value = "qualification";
    credForm.querySelector('[name="title"]').value = "Teaching qualification";
    await p.submit("[data-cred-form]");
    assert.equal(p.text("[data-admin-status]"), "Credential added as pending.");
    const cred = cellTexts(p.q("[data-cred-rows]"))[0];
    assert.deepEqual([cred[1], cred[5], cred[6]], ["Teaching qualification", "Pending", "No"]);

    await p.tab("availability");
    const ruleForm = p.q("[data-rule-form]");
    ruleForm.querySelector('[name="weekday"]').value = "1";
    ruleForm.querySelector('[name="start_local"]').value = "10:30";
    ruleForm.querySelector('[name="end_local"]').value = "11:50";
    ruleForm.querySelector('[name="slot_kind"]').value = "free";
    await p.submit("[data-rule-form]");
    assert.equal(p.text("[data-admin-status]"), "Rule added.");
    assert.deepEqual(cellTexts(p.q("[data-rule-rows]"))[0].slice(0, 4), ["Monday", "10:30–11:50", "Asia/Kolkata", "Free"]);
    assert.deepEqual(p.doc.innerHTMLWrites, []);
  });

  test("scheduling: only Experts and Blocks; a block over confirmed appointments shows the count and cancels nothing", async () => {
    const h = await httpHarness();
    const { member } = await seed(h);
    const sched = await h.user("zz-sched.page.experts@curesoullife.test", "admin:scheduling", true);
    const map = h.store._appointments || (h.store._appointments = new Map());
    map.set("a1", { id: "a1", expert_user_id: member.id, member_user_id: sched.id, status: "confirmed", scheduled_start: "2027-01-04T05:00:00.000Z", scheduled_end: "2027-01-04T05:30:00.000Z" });
    const p = await mountPage(bridge(h, sched.token));
    for (const tab of ["credentials", "services", "availability", "settings"]) assert.equal(p.q('[data-tab="' + tab + '"]').hidden, true, tab);
    assert.equal(p.q("[data-new-expert]").hidden, true);
    await p.tab("blocks");
    const form = p.q("[data-block-form]");
    form.querySelector('[name="block_kind"]').value = "leave";
    form.querySelector('[name="starts_at"]').value = "2027-01-04T10:00";
    form.querySelector('[name="ends_at"]').value = "2027-01-04T12:00";
    await p.submit("[data-block-form]");
    assert.equal(p.q("[data-block-warning]").hidden, false);
    assert.match(p.text("[data-block-warning]"), /overlaps 1 confirmed appointment\. Nothing was cancelled\./);
    assert.equal(map.get("a1").status, "confirmed");
    const row = cellTexts(p.q("[data-block-rows]"))[0];
    assert.deepEqual([row[0], row[1], row[3]], ["Leave", "2027-01-04 04:30 UTC", "Requested"]);
  });

  test("support, marketing (content), finance, plain staff and expert accounts see the no-access block and no data", async () => {
    const h = await httpHarness();
    await seed(h);
    for (const [email, role] of [
      ["zz-support.page.experts@curesoullife.test", "admin:support"],
      ["zz-content.page.experts@curesoullife.test", "admin:content"],
      ["zz-finance.page.experts@curesoullife.test", "admin:finance"],
      ["zz-staff.page.experts@curesoullife.test", "staff"],
      ["zz-expert.page.experts@curesoullife.test", "expert"],
      ["zz-expert-owner.page.experts@curesoullife.test", ["admin:owner", "expert"]]
    ]) {
      const who = await h.user(email, role, true);
      const p = await mountPage(bridge(h, who.token));
      assert.equal(p.q("[data-forbidden]").hidden, false, email);
      assert.equal(p.q("[data-admin-console]").hidden, true, email);
      assert.equal(p.q("[data-expert-rows]").children.length, 0, email);
    }
  });

  test("signed out shows the sign-in gate; staff without MFA sees the MFA box", async () => {
    const h = await httpHarness();
    const out = await mountPage(bridge(h, null, { me: { ok: true, status: 200, data: { ok: true, signed_in: false } } }));
    assert.equal(out.q("[data-admin-gate]").hidden, false);
    assert.equal(out.q("[data-admin-console]").hidden, true);
    const mfa = await mountPage(bridge(h, null, { me: { ok: true, status: 200, data: { ok: true, signed_in: true, mfa_required: true, mfa_verified: false } } }));
    assert.equal(mfa.q("[data-admin-mfa]").hidden, false);
    assert.equal(mfa.q("[data-admin-console]").hidden, true);
  });

  test("feeText never shows a bare price", () => {
    assert.deepEqual(page.feeText({ is_free: false, fee_rupees: "499", fee_approved: false }), { amount: "₹499", label: "Proposed, not approved" });
    assert.deepEqual(page.feeText({ is_free: false, fee_rupees: "499", fee_approved: true }), { amount: "₹499", label: "Approved" });
    assert.deepEqual(page.feeText({ is_free: true }), { amount: "Free", label: "" });
    assert.deepEqual(page.feeText({ is_free: false, fee_rupees: null }), { amount: "No fee entered", label: "" });
  });

  test("the page files load: noindex, DRAFT COPY, first-party scripts, no inline handlers, mount(doc) entry, tokens-only CSS", () => {
    assert.match(HTML, /<meta name="robots" content="noindex,nofollow">/);
    assert.match(HTML, /data-admin-experts/);
    assert.match(HTML, /DRAFT COPY/);
    assert.match(HTML, /<link rel="stylesheet" href="\.\.\/\.\.\/\.\.\/css\/admin-experts\.css">/);
    assert.match(HTML, /<script src="\.\.\/\.\.\/\.\.\/js\/auth-api\.js"><\/script>/);
    assert.match(HTML, /<script src="\.\.\/\.\.\/\.\.\/js\/admin-experts\.js"><\/script>/);
    assert.doesNotMatch(HTML, /\son[a-z]+=/i);
    assert.doesNotMatch(HTML, /<script src="https?:/);
    assert.doesNotMatch(HTML, /googletagmanager|gtag|dataLayer/);
    assert.match(HTML, /Medical consultation: OFF\. Needs legal sign-off and a verified practitioner\./);
    assert.match(HTML, /No automatic deletion\./);
    assert.equal(typeof page.mount, "function");
    assert.doesNotMatch(SRC, /\.innerHTML\s*=|insertAdjacentHTML\(|outerHTML|\balert\(|\bconfirm\(|document\.write/);
    assert.doesNotMatch(CSS, /#[0-9a-fA-F]{3,8}\b/, "colours come from the design tokens only");
    assert.match(AUTH_SRC, /adminExpertsGet: adminExpertsGet/);
    assert.match(AUTH_SRC, /adminExpertsPost: adminExpertsPost/);
  });

  test("every admin page has the Experts link in its menu; the experts page marks itself current", () => {
    assert.ok(ADMIN_PAGES.length >= 8, ADMIN_PAGES.join(", "));
    for (const name of ADMIN_PAGES) {
      const html = fs.readFileSync(path.join(ADMIN_DIR, name, "index.html"), "utf8");
      const nav = html.slice(html.indexOf('<nav class="admin-top-nav"'), html.indexOf("</nav>"));
      if (name === "experts") assert.match(nav, /<a href="\.\/index\.html" aria-current="page">Experts<\/a>/);
      else assert.match(nav, /<a href="\.\.\/experts\/index\.html">Experts<\/a>/, name);
    }
  });
});
