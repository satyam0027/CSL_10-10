/**
 * Part 7 Step 9 — /app/admin/pathways/ and /app/admin/ip/ pages, run in a vm
 * against a fake DOM built from the real HTML. The page's CSLAuthApi calls go
 * through the real /api/admin catch-all (real session, MFA, CSRF, permissions)
 * over the memory store.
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
const PATHWAYS_HTML = fs.readFileSync(path.join(root, "app/admin/pathways/index.html"), "utf8");
const PATHWAYS_SRC = fs.readFileSync(path.join(root, "js/admin-pathways.js"), "utf8");
const IP_HTML = fs.readFileSync(path.join(root, "app/admin/ip/index.html"), "utf8");
const IP_SRC = fs.readFileSync(path.join(root, "js/admin-ip.js"), "utf8");
const pathwaysPage = require("../js/admin-pathways.js");
const ipPage = require("../js/admin-ip.js");

const HOSTILE = "<img src=x onerror=alert(1)>";

function qs(params) {
  return Object.keys(params || {})
    .filter((k) => params[k])
    .map((k) => k + "=" + encodeURIComponent(params[k]))
    .join("&");
}

/** CSLAuthApi stand-in that sends each call through the real admin router. */
function bridge(h, token, opts) {
  const o = opts || {};
  const sent = [];
  const wrap = (r) => ({ ok: r.status < 400, status: r.status, data: r.body || {} });
  const get = (route, params) => {
    sent.push(["GET", route, Object.assign({}, params)]);
    const q = qs(params);
    return h
      .call({ method: "GET", token, url: "/api/admin/" + route + (q ? "?" + q : ""), query: Object.assign({ path: [route] }, params) })
      .then(wrap);
  };
  const post = (route, action, payload) => {
    sent.push(["POST", route, action]);
    return h
      .call({ method: "POST", token, url: "/api/admin/" + route, query: { path: [route] }, body: Object.assign({}, payload || {}, { action }) })
      .then(wrap);
  };
  return {
    sent,
    exports: [],
    getMe: async () => o.me || { ok: true, status: 200, data: { ok: true, signed_in: true, mfa_required: true, mfa_verified: true } },
    adminModulesGet: (params) => get("modules", params || {}),
    adminModulesPost: (action, payload) => post("modules", action, payload),
    adminIpGet: (params) => get("ip", params || {}),
    adminIpPost: (action, payload) => post("ip", action, payload),
    async adminIpCsv(archived) {
      sent.push(["CSV", "ip", archived]);
      const r = await h.call({
        method: "GET",
        token,
        url: "/api/admin/ip?view=export&archived=" + archived,
        query: { path: ["ip"], view: "export", archived }
      });
      this.exports.push({ status: r.status, raw: r.raw, headers: r.headers });
      return r.status < 400 ? { ok: true, status: r.status } : { ok: false, status: r.status, error: (r.body && r.body.error) || "csv_failed" };
    }
  };
}

async function mountPage(html, src, api) {
  const doc = buildDocument(html);
  const context = {
    document: doc,
    CSLAuthApi: api,
    console: { log() {}, info() {}, warn() {}, error() {} },
    Promise,
    fetch: () => {
      throw new Error("no direct fetch expected");
    }
  };
  vm.runInNewContext(src, context, { filename: "page.js" });
  await tick(40);
  const q = (sel) => doc.querySelector(sel);
  return {
    doc,
    q,
    qa: (sel) => doc.querySelectorAll(sel),
    visible: (sel) => !q(sel).hidden,
    text: (sel) => q(sel).textContent,
    async settle() {
      await tick(40);
    }
  };
}

function setValue(page, selector, value) {
  const el = page.q(selector);
  el.value = value;
  el.dispatchEvent(makeEvent("change"));
}

function submit(page, selector) {
  page.q(selector).dispatchEvent(makeEvent("submit"));
}

async function seedModule(store, seq, status, title) {
  const domain = (await store.listKnowledgeDomains())[0];
  const row = await store.createModule({
    slug: "zz-page-mod-" + seq,
    title: title || "zz Page Module " + seq,
    language: "en",
    knowledge_domain_id: domain.id,
    sequence_number: seq,
    module_code: "CSL-KM-" + String(seq).padStart(3, "0")
  });
  if (status && status !== "draft") await store.updateModule(row.id, { publication_status: status, is_published: status === "published" });
  return row.id;
}

async function staffSetup() {
  const h = await httpHarness();
  const staff = await h.user("zz-staff-page@example.org", "staff", true);
  const ids = {
    m902: await seedModule(h.store, 902, "published"),
    m903: await seedModule(h.store, 903, "draft", HOSTILE),
    m904: await seedModule(h.store, 904, "published"),
    m905: await seedModule(h.store, 905, "archived")
  };
  return { h, staff, ids };
}

describe("admin pathways page", () => {
  test("pure helpers: up/down move and the picker label shows code, title and status", () => {
    assert.deepEqual(pathwaysPage.moveItem(["a", "b", "c"], 2, -1), ["a", "c", "b"]);
    assert.deepEqual(pathwaysPage.moveItem(["a", "b", "c"], 0, -1), ["a", "b", "c"]);
    assert.deepEqual(pathwaysPage.moveItem(["a", "b", "c"], 2, 1), ["a", "b", "c"]);
    assert.equal(pathwaysPage.optionLabel({ module_code: "CSL-KM-902", title: "zz A", publication_status: "draft" }), "CSL-KM-902 · zz A (Draft)");
    assert.deepEqual(pathwaysPage.STATUS_ACTIONS.in_review, ["publish", "back_to_draft", "archive"]);
    assert.equal(pathwaysPage.ACTION_PERMISSION.publish, "publish");
    assert.equal(pathwaysPage.ACTION_PERMISSION.back_to_draft, "review");
  });

  test("create, pick modules (code + title, drafts allowed, archived hidden), reorder, save, submit, publish with in-page confirm", async () => {
    const { h, staff, ids } = await staffSetup();
    const api = bridge(h, staff.token);
    const p = await mountPage(PATHWAYS_HTML, PATHWAYS_SRC, api);
    assert.equal(p.visible("[data-admin-console]"), true);
    assert.equal(p.visible("[data-empty]"), true);

    p.q("[data-new-pathway]").click();
    assert.equal(p.visible("[data-new-view]"), true);
    setValue(p, '[data-new-form] [name="title"]', "zz Calm Mind Pathway (TEST)");
    setValue(p, '[data-new-form] [name="summary"]', "zz three short modules");
    setValue(p, '[data-new-form] [name="slug"]', "zz-calm-mind-pathway");
    submit(p, "[data-new-form]");
    await p.settle();
    assert.equal(p.visible("[data-edit-view]"), true, p.text("[data-admin-status]") + p.text("[data-new-error]"));
    assert.equal(p.text("[data-status-badge]"), "Status: Draft");
    assert.equal(p.q('[data-pathway-form] [name="slug"]').value, "zz-calm-mind-pathway");

    const options = p.qa("[data-module-picker] option").filter((o) => o.value);
    assert.deepEqual(
      options.map((o) => o.textContent),
      ["CSL-KM-902 · zz Page Module 902 (Published)", "CSL-KM-903 · " + HOSTILE + " (Draft)", "CSL-KM-904 · zz Page Module 904 (Published)"]
    );

    for (const id of [ids.m902, ids.m903, ids.m904]) {
      p.q("[data-module-picker]").value = id;
      p.q("[data-add-module]").click();
    }
    assert.equal(p.visible("[data-modules-dirty]"), true);
    let rows = p.qa("[data-order-item]");
    assert.deepEqual(rows.map((r) => r.getAttribute("data-order-item")), [ids.m902, ids.m903, ids.m904]);
    assert.equal(rows[1].querySelector(".admin-order-note").textContent, "Not shown to members");
    const upOnLast = rows[2].querySelectorAll("button").find((b) => b.textContent === "Up");
    assert.equal(upOnLast.getAttribute("aria-label"), "Move up: CSL-KM-904");
    upOnLast.click();
    rows = p.qa("[data-order-item]");
    assert.deepEqual(rows.map((r) => r.getAttribute("data-order-item")), [ids.m902, ids.m904, ids.m903]);
    assert.equal(rows[0].querySelectorAll("button").find((b) => b.textContent === "Up").disabled, true);

    p.q("[data-pathway-action=\"submit_for_review\"]").click();
    assert.match(p.text("[data-edit-message]"), /Save the module order first/);

    p.q("[data-save-modules]").click();
    await p.settle();
    assert.equal(p.text("[data-admin-status]"), "Module order saved.");
    const pathwayId = Array.from(h.store._pathways.keys())[0];
    const stored = h.store._pathwayItems
      .filter((r) => r.pathway_id === pathwayId)
      .sort((a, b) => a.position - b.position)
      .map((r) => r.learning_item_id);
    assert.deepEqual(stored, [ids.m902, ids.m904, ids.m903]);

    p.q("[data-pathway-action=\"submit_for_review\"]").click();
    await p.settle();
    assert.equal(p.text("[data-status-badge]"), "Status: In review");

    p.q("[data-pathway-action=\"publish\"]").click();
    assert.equal(p.visible("[data-confirm]"), true);
    assert.match(p.text("[data-confirm-text]"), /visible to members/);
    p.q("[data-confirm-yes]").click();
    await p.settle();
    assert.equal(p.text("[data-status-badge]"), "Status: Published");
    assert.equal(p.q('[data-pathway-form] [name="slug"]').disabled, true, "slug locked while published");
    assert.equal(h.store._pathways.get(pathwayId).publication_status, "published");
    assert.deepEqual(p.doc.innerHTMLWrites, []);

    p.q("[data-back-list]").click();
    await p.settle();
    const listRow = p.qa("[data-pathway-row]")[0];
    const cells = listRow.querySelectorAll("td").map((td) => [td.getAttribute("data-label"), td.textContent]);
    assert.deepEqual(cells.slice(0, 5), [
      ["Title", "zz Calm Mind Pathway (TEST)"],
      ["Slug", "zz-calm-mind-pathway"],
      ["Language", "English"],
      ["Status", "Published"],
      ["Modules", "3 (2 published)"]
    ]);
  });

  test("publish refusal lists what is missing; a stale save shows Reload", async () => {
    const { h, staff, ids } = await staffSetup();
    const api = bridge(h, staff.token);
    const p = await mountPage(PATHWAYS_HTML, PATHWAYS_SRC, api);
    p.q("[data-new-pathway]").click();
    setValue(p, '[data-new-form] [name="title"]', "zz Thin Pathway (TEST)");
    submit(p, "[data-new-form]");
    await p.settle();
    assert.equal(p.q('[data-pathway-form] [name="slug"]').value, "zz-thin-pathway-test", "slug made from the title when left empty");
    for (const id of [ids.m902, ids.m903]) {
      p.q("[data-module-picker]").value = id;
      p.q("[data-add-module]").click();
    }
    p.q("[data-save-modules]").click();
    await p.settle();
    p.q("[data-pathway-action=\"submit_for_review\"]").click();
    await p.settle();
    p.q("[data-pathway-action=\"publish\"]").click();
    p.q("[data-confirm-yes]").click();
    await p.settle();
    assert.match(p.text("[data-edit-message]"), /Cannot publish yet/);
    assert.deepEqual(p.qa("[data-missing-list] li").map((li) => li.textContent), ["at least 2 published modules"]);

    const pathwayId = Array.from(h.store._pathways.keys())[0];
    await h.store.updatePathway(pathwayId, { title: "zz changed elsewhere" }, {});
    setValue(p, '[data-pathway-form] [name="summary"]', "zz new summary");
    submit(p, "[data-pathway-form]");
    await p.settle();
    assert.equal(p.visible("[data-stale]"), true);
    p.q("[data-reload]").click();
    await p.settle();
    assert.equal(p.q('[data-pathway-form] [name="title"]').value, "zz changed elsewhere");
    assert.equal(p.visible("[data-stale]"), false);
  });

  test("a member is refused by the server and sees the staff gate; no list is drawn", async () => {
    const h = await httpHarness();
    const member = await h.user("zz-member-page@example.org", null, false);
    const api = bridge(h, member.token);
    const p = await mountPage(PATHWAYS_HTML, PATHWAYS_SRC, api);
    assert.equal(p.visible("[data-admin-gate]"), true);
    assert.equal(p.visible("[data-admin-console]"), false);
    assert.match(p.text("[data-admin-gate-msg]"), /does not have permission for learning pathways/);
    assert.equal(p.qa("[data-pathway-row]").length, 0);
  });

  test("signed out: the gate shows and no admin request is sent", async () => {
    const h = await httpHarness();
    const api = bridge(h, null, { me: { ok: true, status: 200, data: { ok: true, signed_in: false } } });
    const p = await mountPage(PATHWAYS_HTML, PATHWAYS_SRC, api);
    assert.equal(p.visible("[data-admin-gate]"), true);
    assert.deepEqual(api.sent, []);
  });
});

describe("admin IP register page", () => {
  test("pure helper: only the allow-listed fields are sent", () => {
    const doc = buildDocument(IP_HTML);
    const form = doc.querySelector("[data-asset-form]");
    form.querySelector('[name="title"]').value = "  zz Name  ";
    const fields = JSON.parse(JSON.stringify(ipPage.collectFields(form)));
    assert.deepEqual(Object.keys(fields), ["title", "asset_type", "status", "owner", "reference_number", "notes"]);
    assert.equal(fields.title, "zz Name");
    assert.equal(fields.status, "claimed", "the form's default status is claimed");
    assert.deepEqual(Object.keys(ipPage.TYPE_LABELS), ["trademark", "copyright", "framework", "brand_name", "content_work", "software", "trade_secret", "other"]);
    assert.deepEqual(Object.keys(ipPage.STATUS_LABELS), ["claimed", "application_filed", "registered", "lapsed"]);
  });

  test("the type and status menus offer exactly the migration's allow-lists; no code field can be typed", () => {
    const { ASSET_TYPES, IP_STATUSES } = require("../api/_lib/admin-ip-service.js");
    const doc = buildDocument(IP_HTML);
    const values = (name) => doc.querySelectorAll('[name="' + name + '"] option').map((o) => o.getAttribute("value"));
    assert.deepEqual(values("asset_type"), ASSET_TYPES);
    assert.deepEqual(values("status"), IP_STATUSES);
    assert.equal(doc.querySelector('[name="asset_code"]'), null);
    assert.doesNotMatch(IP_HTML, /®/);
  });

  test("create (server code), link a module and a practice, archive with confirm, filter and export", async () => {
    const { h, staff, ids } = await staffSetup();
    const practice = await h.store.createPractice({ slug: "zz-page-practice", title: "zz Page Practice", duration_seconds: 300 });
    const api = bridge(h, staff.token);
    const p = await mountPage(IP_HTML, IP_SRC, api);
    assert.equal(p.visible("[data-admin-console]"), true);
    assert.equal(p.visible("[data-empty]"), true);

    p.q("[data-new-asset]").click();
    assert.equal(p.visible("[data-links]"), false, "links come after the asset exists");
    setValue(p, '[data-asset-form] [name="title"]', "zz Test Framework Asset (TEST)");
    setValue(p, '[data-asset-form] [name="asset_type"]', "framework");
    setValue(p, '[data-asset-form] [name="owner"]', "zz Test Owner");
    submit(p, "[data-asset-form]");
    await p.settle();
    assert.equal(p.text("[data-admin-status]"), "Created CSL-IP-001.");
    assert.equal(p.text("[data-edit-title]"), "CSL-IP-001 · zz Test Framework Asset (TEST)");
    const row = Array.from(h.store._ipAssets.values())[0];
    assert.equal(row.asset_code, "CSL-IP-001");
    assert.equal(row.status, "claimed");
    assert.equal(row.legal_entity, "zz Test Owner");

    assert.equal(p.visible("[data-links]"), true);
    const moduleBoxes = p.qa('input[name="module_ids"]');
    assert.ok(moduleBoxes.length >= 4, "every module, any status");
    const labelOf = (box) => box.parentNode.textContent.trim();
    assert.ok(moduleBoxes.some((b) => labelOf(b) === "CSL-KM-903 · " + HOSTILE + " (Draft)"));
    moduleBoxes.find((b) => b.value === ids.m902).checked = true;
    p.qa('input[name="practice_ids"]').find((b) => b.value === practice.id).checked = true;
    p.q("[data-save-links]").click();
    await p.settle();
    assert.equal(p.text("[data-admin-status]"), "Links saved.");
    assert.deepEqual(Array.from(h.store._ipAssetLinks.modules.get(row.id)), [ids.m902]);
    assert.deepEqual(Array.from(h.store._ipAssetLinks.practices.get(row.id)), [practice.id]);

    p.q("[data-archive]").click();
    assert.equal(p.visible("[data-confirm]"), true);
    p.q("[data-confirm-yes]").click();
    await p.settle();
    assert.equal(p.visible("[data-archived-badge]"), true);
    assert.equal(p.q('[data-asset-form] [name="title"]').disabled, true);
    assert.equal(p.visible("[data-restore]"), true);
    assert.ok(h.store._ipAssets.get(row.id).archived_at);

    p.q("[data-back-list]").click();
    await p.settle();
    assert.equal(p.qa("[data-asset-row]").length, 0, "archived assets are hidden by default");
    setValue(p, "[data-filter-archived]", "only");
    await p.settle();
    const cells = p.qa("[data-asset-row]")[0].querySelectorAll("td").map((td) => td.textContent);
    assert.deepEqual(cells.slice(0, 7), [
      "CSL-IP-001",
      "zz Test Framework Asset (TEST) (archived)",
      "Framework",
      "Claimed",
      "zz Test Owner",
      "—",
      "1 modules, 1 practices"
    ]);

    p.q("[data-export]").click();
    await p.settle();
    assert.equal(p.text("[data-admin-status]"), "CSV downloaded.");
    assert.deepEqual(api.sent.filter((s) => s[0] === "CSV"), [["CSV", "ip", "only"]]);
    const out = api.exports[0];
    assert.equal(out.status, 200);
    assert.match(String(out.headers["content-type"]), /text\/csv/);
    assert.match(out.raw, /^asset_code,title,asset_type,status,owner/);
    assert.match(out.raw, /CSL-IP-001,zz Test Framework Asset \(TEST\),framework,claimed,zz Test Owner/);
    assert.deepEqual(p.doc.innerHTMLWrites, []);
  });

  test("registered without a reference is stopped in the page; nothing is sent", async () => {
    const { h, staff } = await staffSetup();
    const api = bridge(h, staff.token);
    const p = await mountPage(IP_HTML, IP_SRC, api);
    p.q("[data-new-asset]").click();
    setValue(p, '[data-asset-form] [name="title"]', "zz Registered Asset");
    setValue(p, '[data-asset-form] [name="status"]', "registered");
    const before = api.sent.length;
    submit(p, "[data-asset-form]");
    await p.settle();
    assert.match(p.text("[data-edit-message]"), /registration number/);
    assert.equal(api.sent.length, before);
    assert.equal(h.store._ipAssets.size, 0);
  });

  test("a member, or staff without ip:manage, sees the in-page no-access message and no register data", async () => {
    const h = await httpHarness();
    const member = await h.user("zz-member-ip-page@example.org", null, false);
    const p = await mountPage(IP_HTML, IP_SRC, bridge(h, member.token));
    assert.equal(p.visible("[data-forbidden]"), true);
    assert.equal(p.visible("[data-admin-console]"), false);
    assert.equal(p.qa("[data-asset-row]").length, 0);

    const roles = require("../api/_lib/roles.js");
    const saved = roles.PERMISSIONS["ip:manage"];
    roles.PERMISSIONS["ip:manage"] = ["admin"];
    try {
      const staff = await h.user("zz-staff-noip-page@example.org", "staff", true);
      const s = await mountPage(IP_HTML, IP_SRC, bridge(h, staff.token));
      assert.equal(s.visible("[data-forbidden]"), true);
      assert.match(s.text("[data-forbidden]"), /ip:manage/);
    } finally {
      roles.PERMISSIONS["ip:manage"] = saved;
    }
  });
});

describe("admin menus and page files", () => {
  const ADMIN_PAGES = ["members", "dashboard", "practices", "modules", "pathways", "ip", "learning-report", "experts"];

  test("every admin page links to Pathways, IP Register and Learning report; each new page marks itself current", () => {
    for (const name of ADMIN_PAGES) {
      const html = fs.readFileSync(path.join(root, "app/admin", name, "index.html"), "utf8");
      const nav = html.slice(html.indexOf('<nav class="admin-top-nav"'), html.indexOf("</nav>"));
      assert.match(nav, />Pathways</, name);
      assert.match(nav, />IP Register</, name);
      assert.match(nav, />Modules</, name);
      assert.match(nav, />Learning report</, name);
    }
    assert.match(PATHWAYS_HTML, /<a href="\.\/index\.html" aria-current="page">Pathways<\/a>/);
    assert.match(IP_HTML, /<a href="\.\/index\.html" aria-current="page">IP Register<\/a>/);
  });

  test("new admin pages are noindex, load no third-party scripts, and use no inline handlers, alert or confirm", () => {
    for (const [html, src] of [
      [PATHWAYS_HTML, PATHWAYS_SRC],
      [IP_HTML, IP_SRC]
    ]) {
      assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
      assert.doesNotMatch(html, /\son[a-z]+=/i);
      assert.doesNotMatch(html, /<script src="https?:/);
      assert.doesNotMatch(src, /\.innerHTML\s*=|insertAdjacentHTML\(|\balert\(|\bconfirm\(/);
    }
  });

  test("no rewrite is needed: the admin pages are static files and /api/admin/ip is one segment", () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
    const raw = JSON.stringify(vercel.rewrites || []);
    assert.doesNotMatch(raw, /admin\/(pathways|ip)/);
    assert.ok(fs.existsSync(path.join(root, "app/admin/pathways/index.html")));
    assert.ok(fs.existsSync(path.join(root, "app/admin/ip/index.html")));
    const noStore = (vercel.headers || []).find((h) => /\(account\|admin\|/.test(h.source));
    assert.ok(noStore, "the /app/admin no-store header rule still covers the new pages");
  });
});
