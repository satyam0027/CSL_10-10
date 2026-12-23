/**
 * Part 7 Step 2B — /app/admin/modules/ page behaviour with a fake DOM built
 * from the real HTML file. The page script runs in a vm context against a
 * fake CSLAuthApi. Checks: list, new-module errors, status buttons, hostile
 * titles stay plain text, preview only ever shows server output, no innerHTML.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HTML = fs.readFileSync(path.join(root, "app/admin/modules/index.html"), "utf8");
const SOURCE = fs.readFileSync(path.join(root, "js/admin-modules.js"), "utf8");
const { createMemoryAuthStore } = require("../api/_lib/auth-store-memory.js");
const { createAdminModulesService } = require("../api/_lib/admin-modules-service.js");

const HOSTILE = "<img src=x onerror=alert(1)>";

// ---------------------------------------------------------------------------
// Minimal DOM: elements, text nodes, attributes, a few form properties,
// querySelector(All) with tag / [attr] / [attr="v"] / .class / descendant / comma.

const VOID = new Set(["meta", "link", "input", "img", "br", "hr"]);

function decode(text) {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (_m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]);
}

class FakeText {
  constructor(text) {
    this.nodeType = 3;
    this.parentNode = null;
    this.data = String(text);
  }
  get textContent() {
    return this.data;
  }
  set textContent(v) {
    this.data = String(v);
  }
}

class FakeElement {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.attrs = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = {};
    this._value = undefined;
    this._checked = undefined;
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }
  hasAttribute(name) {
    return this.attrs.has(name);
  }
  removeAttribute(name) {
    this.attrs.delete(name);
  }
  reflectBool(name, on) {
    if (on) this.attrs.set(name, "");
    else this.attrs.delete(name);
  }
  get hidden() {
    return this.attrs.has("hidden");
  }
  set hidden(on) {
    this.reflectBool("hidden", on);
  }
  get disabled() {
    return this.attrs.has("disabled");
  }
  set disabled(on) {
    this.reflectBool("disabled", on);
  }
  get className() {
    return this.getAttribute("class") || "";
  }
  set className(v) {
    this.setAttribute("class", v);
  }
  get type() {
    return this.getAttribute("type") || "";
  }
  get checked() {
    return this._checked === undefined ? this.attrs.has("checked") : this._checked;
  }
  set checked(on) {
    this._checked = !!on;
  }
  get value() {
    if (this._value !== undefined) return this._value;
    if (this.tagName === "TEXTAREA") return this.textContent;
    if (this.tagName === "SELECT") {
      const opts = this.querySelectorAll("option");
      const chosen = opts.find((o) => o.hasAttribute("selected")) || opts[0];
      return chosen ? chosen.value : "";
    }
    if (this.tagName === "OPTION") return this.attrs.has("value") ? this.getAttribute("value") : this.textContent;
    return this.getAttribute("value") || "";
  }
  set value(v) {
    this._value = String(v);
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent).join("");
  }
  set textContent(v) {
    this.childNodes.forEach((n) => (n.parentNode = null));
    this.childNodes = [];
    const s = v == null ? "" : String(v);
    if (s) this.appendChild(new FakeText(s));
  }
  set innerHTML(v) {
    this.ownerDocument.innerHTMLWrites.push(String(v));
  }
  get innerHTML() {
    return "";
  }
  insertAdjacentHTML(_pos, html) {
    this.ownerDocument.innerHTMLWrites.push(String(html));
  }
  appendChild(node) {
    if (node.parentNode) {
      const siblings = node.parentNode.childNodes;
      siblings.splice(siblings.indexOf(node), 1);
    }
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }
  dispatchEvent(event) {
    event.target = event.target || this;
    let node = this;
    while (node && !event.stopped) {
      for (const fn of (node.listeners && node.listeners[event.type]) || []) fn.call(node, event);
      node = node.parentNode;
    }
    return !event.defaultPrevented;
  }
  click() {
    if (this.disabled) return;
    this.dispatchEvent(makeEvent("click"));
  }
  descendants() {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelectorAll(selector) {
    return this.descendants().filter((el) => matches(el, selector, this));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function makeEvent(type) {
  return {
    type,
    target: null,
    defaultPrevented: false,
    stopped: false,
    returnValue: undefined,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.stopped = true;
    }
  };
}

function parseCompound(text) {
  const attrs = [];
  const stripped = text.replace(/\[([^\]=]+)(?:="([^"]*)")?\]/g, (_m, name, value) => {
    attrs.push([name, value]);
    return "";
  });
  const tag = (stripped.match(/^[a-z][a-z0-9-]*/i) || [null])[0];
  const classes = Array.from(stripped.matchAll(/\.([\w-]+)/g)).map((m) => m[1]);
  return { tag, attrs, classes };
}

function matchCompound(el, c) {
  if (c.tag && el.tagName !== c.tag.toUpperCase()) return false;
  for (const [name, value] of c.attrs) {
    if (!el.hasAttribute(name)) return false;
    if (value !== undefined && el.getAttribute(name) !== value) return false;
  }
  const own = el.className.split(/\s+/);
  return c.classes.every((cls) => own.includes(cls));
}

function matches(el, selector, scope) {
  return selector.split(",").some((part) => {
    const chain = part.trim().split(/\s+/).map(parseCompound);
    if (!matchCompound(el, chain[chain.length - 1])) return false;
    let i = chain.length - 2;
    let node = el.parentNode;
    while (i >= 0 && node && node !== scope.parentNode) {
      if (node.nodeType === 1 && matchCompound(node, chain[i])) i -= 1;
      node = node.parentNode;
    }
    return i < 0;
  });
}

function buildDocument(html) {
  const doc = {
    innerHTMLWrites: [],
    readyState: "complete",
    listeners: {},
    createElement(tag) {
      return new FakeElement(doc, tag);
    },
    createTextNode(text) {
      return new FakeText(text);
    },
    querySelector(sel) {
      return doc.documentElement.querySelector(sel) || (matches(doc.documentElement, sel, doc.root) ? doc.documentElement : null);
    },
    querySelectorAll(sel) {
      return doc.documentElement.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      (doc.listeners[type] = doc.listeners[type] || []).push(fn);
    }
  };
  doc.root = new FakeElement(doc, "#document");
  const stack = [doc.root];
  const token = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|[^<]+/g;
  let m;
  while ((m = token.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[0].startsWith("<!")) continue;
    if (!m[2]) {
      top.appendChild(new FakeText(decode(m[0])));
      continue;
    }
    const tag = m[2].toLowerCase();
    if (m[1]) {
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tagName === tag.toUpperCase()) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const el = new FakeElement(doc, tag);
    for (const a of (m[3] || "").matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      el.setAttribute(a[1], decode(a[2] ?? a[3] ?? a[4] ?? ""));
    }
    top.appendChild(el);
    if (!VOID.has(tag) && !m[4]) stack.push(el);
  }
  doc.documentElement = doc.root.children[0];
  return doc;
}

// ---------------------------------------------------------------------------
// Fixtures and harness.

const DOMAINS = [
  { id: "d0000000-0000-4000-8000-000000000001", slug: "living-well", title_en: "Living well" },
  { id: "d0000000-0000-4000-8000-000000000002", slug: "future-and-contribution", title_en: "Future and contribution" }
];
const DIMENSIONS = ["body", "mind", "emotion"].map((key, i) => ({
  id: "e0000000-0000-4000-8000-00000000000" + (i + 1),
  key,
  title_en: key.charAt(0).toUpperCase() + key.slice(1)
}));
const MODULE_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const PERMS_ALL = { edit: true, review: true, publish: true };

function moduleRow(extra) {
  return Object.assign(
    {
      id: MODULE_ID,
      slug: "zz-page-module",
      module_code: "CSL-KM-001",
      sequence_number: 1,
      title: "zz Page Module",
      summary: "Synthetic summary",
      language: "en",
      knowledge_domain_id: DOMAINS[0].id,
      publication_status: "draft",
      content_version: 1,
      updated_at: "2026-12-19T10:00:00.000Z",
      main_media_kind: "none",
      youtube_video_id: null,
      written_content: "Body",
      key_insights: ["One"],
      reflection_questions: [],
      references: [],
      knowledge_types: ["practical_exercise"],
      dimension_ids: [DIMENSIONS[0].id],
      practice_ids: [],
      related_ids: [],
      missing: [],
      review_markers: []
    },
    extra || {}
  );
}

function ok(data, status) {
  return { ok: true, status: status || 200, data: Object.assign({ ok: true }, data) };
}

function fail(status, data) {
  return { ok: false, status, data: Object.assign({ ok: false }, data) };
}

async function tick(n) {
  for (let i = 0; i < (n || 12); i += 1) await new Promise((r) => setImmediate(r));
}

/**
 * opts.list(params) / opts.one(params) / opts.options() / opts.post(action, body)
 * return fake responses. Defaults give one draft module.
 */
async function mountPage(opts) {
  const o = opts || {};
  const doc = buildDocument(HTML);
  const win = {
    listeners: {},
    location: { href: "/app/admin/modules/" },
    addEventListener(type, fn) {
      (this.listeners[type] = this.listeners[type] || []).push(fn);
    }
  };
  doc.defaultView = win;
  const calls = [];
  const permissions = o.permissions || PERMS_ALL;
  let current = o.module || moduleRow();
  const api = {
    getMe: async () => o.me || { ok: true, status: 200, data: { signed_in: true, mfa_required: true, mfa_verified: true } },
    adminModulesGet: async (params) => {
      calls.push(["GET", params]);
      if (params && params.view === "link_options") {
        return o.options ? o.options(params) : ok({ practices: [], modules: [] });
      }
      if (params && params.id) {
        return o.one ? o.one(params) : ok({ module: current, revisions: o.revisions || [], permissions });
      }
      return o.list
        ? o.list(params)
        : ok({ modules: o.rows || [current], domains: DOMAINS, dimensions: DIMENSIONS, permissions });
    },
    adminModulesPost: async (action, body) => {
      calls.push(["POST", action, body]);
      if (o.post) return o.post(action, body);
      return ok({ module: current });
    },
    mfaEnrollStart: async () => ({ ok: false }),
    mfaEnrollConfirm: async () => ({ ok: false }),
    mfaVerify: async () => ({ ok: false })
  };
  const context = { document: doc, CSLAuthApi: api, console, setTimeout, Promise };
  vm.runInNewContext(SOURCE, context, { filename: "admin-modules.js" });
  await tick();
  const q = (sel) => doc.querySelector(sel);
  return {
    doc,
    win,
    calls,
    q,
    qa: (sel) => doc.querySelectorAll(sel),
    setModule(m) {
      current = m;
    },
    async openFirst() {
      q("[data-module-rows] button").click();
      await tick();
    }
  };
}

function visibleActions(page) {
  return page
    .qa("[data-module-action]")
    .filter((b) => !b.hidden)
    .map((b) => b.getAttribute("data-module-action"));
}

/** Objects built inside the vm context have another realm's prototypes. */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function input(el, value) {
  el.value = value;
  el.dispatchEvent(makeEvent("input"));
}

// ---------------------------------------------------------------------------

describe("admin modules page: static checks", () => {
  test("page is noindex, loads auth-api then the page script, and links Modules in every admin nav", () => {
    assert.match(HTML, /<meta name="robots" content="noindex,nofollow">/);
    assert.ok(HTML.indexOf("js/auth-api.js") < HTML.indexOf("js/admin-modules.js"));
    assert.match(HTML, /<a href="\.\/index\.html" aria-current="page">Modules<\/a>/);
    assert.match(HTML, /Members' answers are never saved\./);
    assert.match(HTML, /Paste only the 11-character video id \(the part after v= in the address\), not the whole link/);
    assert.match(HTML, /Leave empty for the next free number/);
    for (const page of ["members", "dashboard", "practices"]) {
      const other = fs.readFileSync(path.join(root, "app/admin", page, "index.html"), "utf8");
      assert.match(other, /<a href="\.\.\/modules\/index\.html">Modules<\/a>/, page);
    }
  });

  test("script never uses innerHTML, insertAdjacentHTML, document.write, alert() or confirm()", () => {
    assert.doesNotMatch(SOURCE, /\.innerHTML\s*=|insertAdjacentHTML|outerHTML|document\.write/);
    assert.doesNotMatch(SOURCE, /\balert\(|\bconfirm\(|\bprompt\(/);
  });

  test("the stylesheet uses colour variables only", () => {
    const css = fs.readFileSync(path.join(root, "css/admin-modules.css"), "utf8");
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });
});

describe("admin modules page: list", () => {
  test("renders the table from the GET, fills domain filters and refetches on filter change", async () => {
    const rows = [
      moduleRow({ publication_status: "in_review", content_version: 3 }),
      moduleRow({
        id: "aaaaaaaa-0000-4000-8000-000000000002",
        module_code: "CSL-KM-002",
        sequence_number: 2,
        title: "zz Second",
        language: "hi",
        knowledge_domain_id: DOMAINS[1].id,
        publication_status: "published"
      })
    ];
    const page = await mountPage({ rows });
    assert.equal(page.q("[data-admin-console]").hidden, false);
    assert.equal(page.q("[data-admin-gate]").hidden, true);
    const trs = page.qa("[data-module-rows] tr");
    assert.equal(trs.length, 2);
    const cells = trs[0].querySelectorAll("td").map((td) => td.textContent);
    assert.deepEqual(cells.slice(0, 8), [
      "CSL-KM-001", "1", "zz Page Module", "English", "Living well", "In review", "v3", "2026-12-19 10:00 UTC"
    ]);
    assert.equal(trs[1].querySelectorAll("td")[3].textContent, "Hindi");
    assert.equal(trs[1].querySelectorAll("td")[5].textContent, "Published", "status shown as words, not colour alone");
    assert.equal(trs[0].querySelectorAll("td")[2].getAttribute("data-label"), "Title");
    const domainOptions = page.q("[data-filter-domain]").querySelectorAll("option").map((x) => x.textContent);
    assert.deepEqual(domainOptions, ["All domains", "Living well", "Future and contribution"]);

    page.q("[data-filter-status]").value = "published";
    page.q("[data-filter-status]").dispatchEvent(makeEvent("change"));
    await tick();
    const last = page.calls.filter((c) => c[0] === "GET").pop();
    assert.equal(last[1].status, "published");
    assert.equal(page.doc.innerHTMLWrites.length, 0);
  });

  test("a hostile title is shown as plain text in the list and the editor", async () => {
    const hostile = moduleRow({ title: HOSTILE, summary: HOSTILE });
    const page = await mountPage({ module: hostile, revisions: [{ version: 2, change_summary: HOSTILE, created_at: "2026-12-19T10:00:00Z", edited_by: MODULE_ID }] });
    const titleCell = page.q("[data-module-rows] tr").querySelectorAll("td")[2];
    assert.equal(titleCell.textContent, HOSTILE);
    assert.equal(titleCell.children.length, 0);
    await page.openFirst();
    assert.equal(page.q("[data-edit-title]").textContent, HOSTILE);
    assert.equal(page.q('[data-module-form] [name="title"]').value, HOSTILE);
    assert.match(page.q("[data-revision-list]").textContent, /<img src=x onerror=alert\(1\)>/);
    assert.equal(page.qa("img").filter((img) => img.getAttribute("src") === "x").length, 0);
    assert.equal(page.doc.innerHTMLWrites.length, 0);
  });

  test("401 or a 403 on the list shows the staff gate with a message", async () => {
    for (const res of [fail(401, { error: "unauthorized" }), fail(403, { error: "forbidden" }), fail(403, { error: "mfa_required" })]) {
      const page = await mountPage({ list: () => res });
      assert.equal(page.q("[data-admin-gate]").hidden, false, res.data.error);
      assert.equal(page.q("[data-admin-console]").hidden, true);
      assert.match(page.q("[data-admin-gate-msg]").textContent, /staff account/);
    }
  });

  test("signed out shows the gate and never calls the modules API", async () => {
    const page = await mountPage({ me: { ok: true, status: 200, data: { signed_in: false } } });
    assert.equal(page.q("[data-admin-gate]").hidden, false);
    assert.deepEqual(page.calls, []);
  });
});

describe("admin modules page: new module form", () => {
  test("server errors are shown with textContent; success opens the editor", async () => {
    let attempt = 0;
    const page = await mountPage({
      post: (action) => {
        attempt += 1;
        if (attempt === 1) return fail(409, { error: "sequence_taken", message: "<b>Sequence 4 is taken.</b>" });
        return ok({ module: moduleRow() }, 201);
      }
    });
    page.q("[data-new-module]").click();
    assert.equal(page.q("[data-new-view]").hidden, false);
    const form = page.q("[data-new-form]");
    form.dispatchEvent(makeEvent("submit"));
    await tick();
    assert.equal(page.q("[data-new-error]").textContent, "Please enter a title.");
    assert.equal(page.calls.filter((c) => c[0] === "POST").length, 0);

    form.querySelector('[name="title"]').value = "zz New";
    form.querySelector('[name="knowledge_domain_id"]').value = DOMAINS[0].id;
    form.querySelector('[name="sequence_number"]').value = "4";
    form.dispatchEvent(makeEvent("submit"));
    await tick();
    const errorEl = page.q("[data-new-error]");
    assert.equal(errorEl.textContent, "<b>Sequence 4 is taken.</b>");
    assert.equal(errorEl.children.length, 0);
    const create = page.calls.find((c) => c[1] === "create");
    assert.deepEqual(plain(create[2]), { fields: { title: "zz New", language: "en", knowledge_domain_id: DOMAINS[0].id, sequence_number: "4" } });

    form.querySelector('[name="sequence_number"]').value = "";
    form.dispatchEvent(makeEvent("submit"));
    await tick();
    assert.equal(page.q("[data-edit-view]").hidden, false);
    assert.equal(page.q("[data-admin-status]").textContent, "Draft created.");
    assert.equal("sequence_number" in page.calls.filter((c) => c[1] === "create").pop()[2].fields, false);
  });

  test("New module is disabled with a reason without module:edit", async () => {
    const page = await mountPage({ permissions: { edit: false, review: true, publish: true } });
    assert.equal(page.q("[data-new-module]").disabled, true);
    assert.equal(page.q("[data-new-module-reason]").textContent, "Needs module edit permission.");
  });
});

describe("admin modules page: editor status bar", () => {
  const expected = {
    draft: ["save", "submit_for_review"],
    in_review: ["save", "publish", "back_to_draft"],
    published: ["save", "unpublish"],
    unpublished: ["back_to_draft", "archive"],
    archived: ["back_to_draft"]
  };

  for (const [status, actions] of Object.entries(expected)) {
    test("status " + status + " shows only " + actions.join(", "), async () => {
      const page = await mountPage({ module: moduleRow({ publication_status: status }) });
      await page.openFirst();
      assert.deepEqual(visibleActions(page).sort(), actions.slice().sort());
      assert.match(page.q("[data-status-badge]").textContent, /^Status: /);
      const formDisabled = page.q('[data-module-form] [name="title"]').disabled;
      assert.equal(formDisabled, status === "unpublished" || status === "archived");
      assert.equal(page.q("[data-change-summary-wrap]").hidden, status !== "published");
      if (status === "published") assert.equal(page.q("[data-status-note]").textContent, "Saving creates a new version.");
    });
  }

  test("buttons without permission are disabled with a short reason", async () => {
    const page = await mountPage({ module: moduleRow({ publication_status: "in_review" }), permissions: { edit: true, review: false, publish: false } });
    await page.openFirst();
    const publish = page.q('[data-module-action="publish"]');
    assert.equal(publish.hidden, false);
    assert.equal(publish.disabled, true);
    assert.equal(page.q('[data-action-reason="publish"]').textContent, "Needs module publish permission.");
    assert.equal(page.q('[data-action-reason="back_to_draft"]').textContent, "Needs module review permission.");
    assert.equal(page.q('[data-module-action="save"]').disabled, false);
  });

  test("publish needs the inline Are you sure step and sends expected_updated_at", async () => {
    const page = await mountPage({ module: moduleRow({ publication_status: "in_review" }) });
    await page.openFirst();
    page.q('[data-module-action="publish"]').click();
    await tick();
    assert.equal(page.q("[data-confirm]").hidden, false);
    assert.match(page.q("[data-confirm-text]").textContent, /^Are you sure\?/);
    assert.equal(page.calls.some((c) => c[1] === "publish"), false, "nothing sent before confirming");
    page.q("[data-confirm-no]").click();
    assert.equal(page.q("[data-confirm]").hidden, true);
    page.q('[data-module-action="publish"]').click();
    page.q("[data-confirm-yes]").click();
    await tick();
    const call = page.calls.find((c) => c[1] === "publish");
    assert.equal(call[2].id, MODULE_ID);
    assert.equal(call[2].expected_updated_at, "2026-12-19T10:00:00.000Z");
  });

  test("a refused publish shows the server's Cannot publish yet message; the checklist shows missing items", async () => {
    const page = await mountPage({
      module: moduleRow({ publication_status: "in_review", missing: ["author", "rights confirmed"], review_markers: ["summary"] }),
      post: () => fail(400, { error: "publish_blocked", message: "Cannot publish yet. Missing: author, rights confirmed." })
    });
    await page.openFirst();
    const items = page.qa("[data-missing-list] li").map((li) => li.textContent);
    assert.deepEqual(items, ["Author", "Rights confirmed", "Remove [REVIEW NEEDED] from summary"]);
    assert.equal(page.q("[data-missing-ok]").hidden, true);
    page.q('[data-module-action="publish"]').click();
    page.q("[data-confirm-yes]").click();
    await tick();
    assert.equal(page.q("[data-edit-message]").textContent, "Cannot publish yet. Missing: author, rights confirmed.");
  });

  test("nothing missing says so", async () => {
    const page = await mountPage();
    await page.openFirst();
    assert.equal(page.q("[data-missing-ok]").hidden, false);
    assert.equal(page.qa("[data-missing-list] li").length, 0);
  });
});

describe("admin modules page: knowledge-type reminder (Part 7 Step 9)", () => {
  const REMINDER = "No knowledge-type label is selected. You can still save and publish; a label helps members see what kind of knowledge this is.";

  test("hidden when a label is ticked; shown when none is; follows the checkboxes", async () => {
    const page = await mountPage();
    await page.openFirst();
    const reminder = page.q("[data-knowledge-type-reminder]");
    assert.equal(reminder.textContent, REMINDER);
    assert.equal(reminder.hidden, true, "the default module has Practical exercise");
    const box = page.qa('[data-module-form] input[name="knowledge_types"]').find((el) => el.value === "practical_exercise");
    box.checked = false;
    box.dispatchEvent(makeEvent("change"));
    assert.equal(reminder.hidden, false);
    box.checked = true;
    box.dispatchEvent(makeEvent("change"));
    assert.equal(reminder.hidden, true);
  });

  test("no label: Save and Publish stay enabled and send an empty list", async () => {
    const page = await mountPage({ module: moduleRow({ publication_status: "in_review", knowledge_types: [] }) });
    await page.openFirst();
    assert.equal(page.q("[data-knowledge-type-reminder]").hidden, false);
    assert.equal(page.q('[data-module-action="save"]').disabled, false);
    assert.equal(page.q('[data-module-action="publish"]').disabled, false);
    assert.equal(page.qa("[data-missing-list] li").length, 0, "not listed as a missing item");
    page.q('[data-module-action="save"]').click();
    await tick();
    const save = page.calls.find((c) => c[0] === "POST" && c[1] === "save");
    assert.deepEqual(plain(save[2].fields.knowledge_types), []);
    page.q('[data-module-action="publish"]').click();
    page.q("[data-confirm-yes]").click();
    await tick();
    assert.ok(page.calls.some((c) => c[1] === "publish"), "publish is sent");
  });

});

describe("admin modules page: saving", () => {
  test("save sends all fields with expected_updated_at, then only changed link sets", async () => {
    const saved = moduleRow({ updated_at: "2026-12-19T10:05:00.000Z" });
    const page = await mountPage({ post: (action) => ok({ module: action === "save" ? saved : saved }) });
    await page.openFirst();
    input(page.q('[data-module-form] [name="summary"]'), "New summary");
    assert.equal(page.q("[data-unsaved]").hidden, false);
    const dimBoxes = page.qa('[data-dimension-options] input[name="dimension_ids"]');
    assert.equal(dimBoxes.length, 3);
    dimBoxes[1].checked = true;
    dimBoxes[1].dispatchEvent(makeEvent("change"));
    page.q('[data-module-action="save"]').click();
    await tick();
    const posts = page.calls.filter((c) => c[0] === "POST" && c[1] !== "get_checkin_areas");
    assert.deepEqual(posts.map((c) => c[1]), ["save", "set_links"]);
    assert.equal(posts[0][2].expected_updated_at, "2026-12-19T10:00:00.000Z");
    assert.equal(posts[0][2].fields.summary, "New summary");
    assert.equal(Object.keys(posts[0][2].fields).length, 20);
    assert.equal(posts[1][2].expected_updated_at, "2026-12-19T10:05:00.000Z", "links use the updated_at returned by save");
    assert.deepEqual(plain(posts[1][2].dimension_ids).sort(), [DIMENSIONS[0].id, DIMENSIONS[1].id].sort());
    assert.equal("practice_ids" in posts[1][2], false);
    assert.equal(page.q("[data-unsaved]").hidden, true);
    assert.equal(page.q("[data-admin-status]").textContent, "Saved.");
  });

  test("409 stale tells the person to reload", async () => {
    const page = await mountPage({ post: () => fail(409, { error: "stale", message: "This module was changed by someone else. Reload and try again." }) });
    await page.openFirst();
    input(page.q('[data-module-form] [name="summary"]'), "x");
    page.q('[data-module-action="save"]').click();
    await tick();
    assert.equal(page.q("[data-stale]").hidden, false);
    assert.match(page.q("[data-edit-message]").textContent, /Reload/);
    page.q("[data-reload]").click();
    await tick();
    assert.equal(page.q("[data-stale]").hidden, true);
    assert.equal(page.q("[data-admin-status]").textContent, "Reloaded the latest version.");
  });

  test("a pasted YouTube link shows the server error next to the field", async () => {
    const message = "Paste only the 11-character video id, not the whole link.";
    const page = await mountPage({ post: () => fail(400, { error: "youtube_id_only", message }) });
    await page.openFirst();
    const media = page.q('[data-module-form] [name="main_media_kind"]');
    media.value = "youtube";
    media.dispatchEvent(makeEvent("change"));
    assert.equal(page.q("[data-youtube-wrap]").hidden, false);
    input(page.q('[data-module-form] [name="youtube_video_id"]'), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    page.q('[data-module-action="save"]').click();
    await tick();
    assert.equal(page.q("[data-youtube-error]").textContent, message);
    assert.equal(page.calls.find((c) => c[1] === "save")[2].fields.youtube_video_id, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  });

  test("a 403 on one action explains the missing permission without hiding the editor", async () => {
    const page = await mountPage({ post: () => fail(403, { error: "forbidden" }) });
    await page.openFirst();
    page.q('[data-module-action="submit_for_review"]').click();
    await tick();
    assert.equal(page.q("[data-edit-view]").hidden, false);
    assert.match(page.q("[data-edit-message]").textContent, /does not have permission for this action/);
  });

  test("unsaved changes: status actions wait, leaving asks in the page first", async () => {
    const page = await mountPage();
    await page.openFirst();
    input(page.q('[data-module-form] [name="title"]'), "Changed");
    page.q('[data-module-action="submit_for_review"]').click();
    await tick();
    assert.match(page.q("[data-edit-message]").textContent, /unsaved changes/);
    assert.equal(page.calls.some((c) => c[1] === "submit_for_review"), false);

    page.q("[data-back-list]").click();
    assert.equal(page.q("[data-leave-confirm]").hidden, false);
    assert.equal(page.q("[data-edit-view]").hidden, false, "still on the editor");
    page.q("[data-leave-stay]").click();
    assert.equal(page.q("[data-leave-confirm]").hidden, true);

    const nav = page.qa(".admin-top-nav a").find((a) => a.textContent === "Practices");
    const navClick = makeEvent("click");
    nav.dispatchEvent(navClick);
    assert.equal(navClick.defaultPrevented, true);
    page.q("[data-leave-go]").click();
    assert.equal(page.win.location.href, "../practices/index.html");

    const unload = makeEvent("beforeunload");
    page.win.listeners.beforeunload[0](unload);
    assert.equal(unload.defaultPrevented, false, "no prompt once changes are discarded");
  });
});

describe("admin modules page: preview", () => {
  test("the preview box only shows server output, rebuilt from allowed tags", async () => {
    const serverHtml =
      '<h2>Server heading</h2><p>Safe <strong>bold</strong> &amp; text</p>' +
      '<img src=x onerror=alert(1)><script>steal()</script>' +
      '<a href="javascript:alert(1)" rel="noopener noreferrer nofollow">bad</a>' +
      '<p><a href="https://example.org/a?b=1&amp;c=2" rel="noopener noreferrer nofollow">good</a></p>';
    const page = await mountPage({ post: (action) => (action === "preview" ? ok({ html: serverHtml, problems: [] }) : ok({})) });
    await page.openFirst();
    input(page.q('[data-module-form] [name="written_content"]'), "CLIENT-ONLY " + HOSTILE);
    page.q("[data-preview]").click();
    await tick();
    const call = page.calls.find((c) => c[1] === "preview");
    assert.deepEqual(plain(call[2]), { written_content: "CLIENT-ONLY " + HOSTILE });

    const box = page.q("[data-preview-box]");
    assert.equal(page.q("[data-preview-wrap]").hidden, false);
    assert.doesNotMatch(box.textContent, /CLIENT-ONLY/, "the box never shows the client's own text");
    assert.deepEqual(box.children.map((c) => c.tagName), ["H2", "P", "P"]);
    assert.equal(box.querySelectorAll("img").length + box.querySelectorAll("script").length, 0);
    assert.match(box.textContent, /<img src=x onerror=alert\(1\)>/, "unknown tags stay visible as text");
    const links = box.querySelectorAll("a");
    assert.equal(links.length, 1);
    assert.equal(links[0].getAttribute("href"), "https://example.org/a?b=1&c=2");
    assert.equal(links[0].getAttribute("rel"), "noopener noreferrer nofollow");
    assert.equal(box.querySelector("strong").textContent, "bold");
    assert.equal(page.doc.innerHTMLWrites.length, 0);
  });

  test("with the real server preview, hostile input never becomes an element", async () => {
    const service = createAdminModulesService({ store: createMemoryAuthStore(), safeLog: () => {} });
    const page = await mountPage({ post: (action, body) => (action === "preview" ? { ok: true, status: 200, data: service.preview(body).body } : ok({})) });
    await page.openFirst();
    input(page.q('[data-module-form] [name="written_content"]'), "## Hi\n\n" + HOSTILE + " **b** [x](javascript:alert(1)) [y](https://example.org)");
    page.q("[data-preview]").click();
    await tick();
    const box = page.q("[data-preview-box]");
    assert.equal(box.querySelectorAll("img").length, 0);
    assert.equal(box.querySelector("h2").textContent, "Hi");
    assert.deepEqual(box.querySelectorAll("a").map((a) => a.getAttribute("href")), ["https://example.org"]);
    assert.ok(page.qa("[data-content-problems] li").length >= 1, "formatting problems are listed");
  });

  test("renderPreview treats plain strings as text", () => {
    const doc = buildDocument("<html><body><div id=box></div></body></html>");
    const box = doc.querySelector("div");
    const context = { document: undefined, CSLAuthApi: undefined };
    vm.runInNewContext(SOURCE, context);
    context.CSLAdminModules.renderPreview(doc, box, "<p>a</p><iframe src=x></iframe>&lt;b&gt;");
    assert.equal(box.children.length, 1);
    assert.equal(box.textContent, "a<iframe src=x></iframe><b>");
  });
});

// ---------------------------------------------------------------------------
// Step 3: Import from CSV (list view).

const GOOD_CSV = fs.readFileSync(path.join(root, "tests/fixtures/module-import-test-good.csv"), "utf8");

function fakeFile(name, text, size) {
  return { name, size: size == null ? Buffer.byteLength(text) : size, text: async () => text };
}

function chooseFile(page, file) {
  const input = page.q("[data-import-file]");
  input.files = file ? [file] : [];
  input.dispatchEvent(makeEvent("change"));
}

async function clickAndWait(page, sel) {
  page.q(sel).click();
  await tick(20);
}

function posts(page, action) {
  return page.calls.filter((c) => c[0] === "POST" && c[1] === action);
}

describe("admin modules page: CSV import", () => {
  test("the template link is generated in the browser and is just the header row", async () => {
    const page = await mountPage();
    const href = page.q("[data-import-template]").getAttribute("href");
    assert.match(href, /^data:text\/csv;charset=utf-8,/);
    const content = decodeURIComponent(href.slice(href.indexOf(",") + 1));
    const docs = fs.readFileSync(path.join(root, "docs/module-import-template.csv"), "utf8").replace(/\r\n/g, "\n");
    assert.equal(content, docs);
    assert.equal(content.trim().split("\n").length, 1);
    assert.equal(page.q("[data-import-template]").getAttribute("download"), "module-import-template.csv");
  });

  test("clean check enables Import; Import sends the checked text and reloads the list", async () => {
    const page = await mountPage({
      post: (action) => {
        if (action === "import_check") {
          return ok({ valid: true, counts: { rows: 5, will_create: 5, already_imported: 0, links_to_complete: 0 }, problems: [], problem_total: 0 });
        }
        if (action === "import_commit") return ok({ counts: { rows: 5, created: 5, already_imported: 0, links_completed: 0 } });
        return ok({});
      }
    });
    const commitBtn = page.q("[data-import-commit]");
    assert.equal(commitBtn.disabled, true);
    await clickAndWait(page, "[data-import-check]");
    assert.equal(page.q("[data-import-summary]").textContent, "Choose a CSV file first.");
    assert.equal(posts(page, "import_check").length, 0);

    chooseFile(page, fakeFile("module-import-test-good.csv", "\uFEFF" + GOOD_CSV));
    await clickAndWait(page, "[data-import-check]");
    assert.equal(posts(page, "import_check")[0][2].csv_text, GOOD_CSV, "BOM stripped, text otherwise unchanged");
    assert.equal(page.q("[data-import-summary]").textContent, "No problems found. Ready to create 5 draft modules.");
    assert.equal(commitBtn.disabled, false);

    const listGets = () => page.calls.filter((c) => c[0] === "GET" && !c[1].id && !c[1].view).length;
    const before = listGets();
    await clickAndWait(page, "[data-import-commit]");
    assert.equal(posts(page, "import_commit")[0][2].csv_text, GOOD_CSV);
    assert.equal(page.q("[data-import-summary]").textContent, "Imported 5 draft modules.");
    assert.equal(listGets(), before + 1, "the list is reloaded");
    assert.equal(commitBtn.disabled, true, "a new import needs a new check");
    assert.equal(page.doc.innerHTMLWrites.length, 0);
  });

  test("problems are listed with line numbers as plain text; Import stays disabled", async () => {
    const page = await mountPage({
      post: () =>
        ok({
          valid: false,
          counts: { rows: 150, will_create: 0, already_imported: 0, errors: 150 },
          problems: [
            { row: 3, column: "title", message: HOSTILE },
            { row: 1, column: null, message: "Unknown column name: colour." }
          ],
          problem_total: 150
        })
    });
    chooseFile(page, fakeFile("bad.csv", "sequence_number\n1"));
    await clickAndWait(page, "[data-import-check]");
    const items = page.qa("[data-import-problems] li").map((li) => li.textContent);
    assert.deepEqual(items, ["Line 3, title: " + HOSTILE, "Line 1: Unknown column name: colour."]);
    assert.equal(page.qa("img").filter((img) => img.getAttribute("src") === "x").length, 0);
    assert.equal(page.q("[data-import-more]").textContent, "Showing the first 2 of 150 problems.");
    assert.match(page.q("[data-import-summary]").textContent, /^150 problems found\. Fix the file and check it again\. Nothing was imported\.$/);
    assert.equal(page.q("[data-import-commit]").disabled, true);
    assert.equal(page.doc.innerHTMLWrites.length, 0);
  });

  test("too big, wrong type, binary and non-UTF-8 files get a friendly message and nothing is sent", async () => {
    const cases = [
      [fakeFile("big.csv", "x", 2000000), /too big/],
      [fakeFile("long.csv", "x".repeat(300001)), /too big/],
      [fakeFile("notes.txt", "a,b"), /\.csv file/],
      [fakeFile("binary.csv", "PK\u0003\u0004\u0000"), /does not look like a CSV text file/],
      [fakeFile("latin1.csv", "caf\uFFFD"), /not UTF-8/],
      [fakeFile("empty.csv", "\uFEFF  \n"), /empty/],
      [{ name: "broken.csv", size: 10, text: async () => { throw new Error("read"); } }, /could not be read/]
    ];
    for (const [file, pattern] of cases) {
      const page = await mountPage();
      chooseFile(page, file);
      await clickAndWait(page, "[data-import-check]");
      assert.match(page.q("[data-import-summary]").textContent, pattern, file.name);
      assert.equal(posts(page, "import_check").length, 0, file.name);
      assert.equal(page.q("[data-import-commit]").disabled, true);
    }
  });

  test("choosing another file after a clean check disables Import again", async () => {
    const page = await mountPage({ post: () => ok({ valid: true, counts: { will_create: 1 }, problems: [], problem_total: 0 }) });
    chooseFile(page, fakeFile("a.csv", GOOD_CSV));
    await clickAndWait(page, "[data-import-check]");
    assert.equal(page.q("[data-import-commit]").disabled, false);
    chooseFile(page, fakeFile("b.csv", GOOD_CSV));
    assert.equal(page.q("[data-import-commit]").disabled, true);
    assert.equal(page.q("[data-import-results]").hidden, true);
  });

  test("everything already imported: nothing to do, Import stays disabled", async () => {
    const page = await mountPage({ post: () => ok({ valid: true, counts: { will_create: 0, already_imported: 5, links_to_complete: 0 }, problems: [], problem_total: 0 }) });
    chooseFile(page, fakeFile("a.csv", GOOD_CSV));
    await clickAndWait(page, "[data-import-check]");
    assert.equal(page.q("[data-import-summary]").textContent, "Nothing to import: every row is already imported.");
    assert.equal(page.q("[data-import-commit]").disabled, true);
  });

  test("403 explains the missing permission in place; 401 shows the staff gate; 413 is friendly", async () => {
    const forbidden = await mountPage({ post: () => fail(403, { error: "forbidden" }) });
    chooseFile(forbidden, fakeFile("a.csv", GOOD_CSV));
    await clickAndWait(forbidden, "[data-import-check]");
    assert.match(forbidden.q("[data-import-summary]").textContent, /does not have permission for this action/);
    assert.equal(forbidden.q("[data-admin-console]").hidden, false);

    const signedOut = await mountPage({ post: () => fail(401, { error: "unauthorized" }) });
    chooseFile(signedOut, fakeFile("a.csv", GOOD_CSV));
    await clickAndWait(signedOut, "[data-import-check]");
    assert.equal(signedOut.q("[data-admin-gate]").hidden, false);

    const tooBig = await mountPage({ post: () => fail(413, { error: "too_large" }) });
    chooseFile(tooBig, fakeFile("a.csv", GOOD_CSV));
    await clickAndWait(tooBig, "[data-import-check]");
    assert.match(tooBig.q("[data-import-summary]").textContent, /too big/);
  });

  test("an import that stops part-way says which lines were and were not created", async () => {
    const page = await mountPage({
      post: (action) =>
        action === "import_check"
          ? ok({ valid: true, counts: { will_create: 5 }, problems: [], problem_total: 0 })
          : fail(500, {
              error: "import_incomplete",
              message: "The import stopped at line 4. 2 modules were created. Check the file again and import again: rows already imported are skipped.",
              created: [{ row: 2, module_code: "CSL-KM-911" }, { row: 3, module_code: "CSL-KM-912" }],
              not_created: [4, 5, 6]
            })
    });
    chooseFile(page, fakeFile("a.csv", GOOD_CSV));
    await clickAndWait(page, "[data-import-check]");
    const before = page.calls.length;
    await clickAndWait(page, "[data-import-commit]");
    assert.match(page.q("[data-import-summary]").textContent, /stopped at line 4/);
    assert.equal(page.q("[data-import-more]").textContent, "Created lines: 2, 3. Not created lines: 4, 5, 6.");
    assert.ok(page.calls.slice(before).some((c) => c[0] === "GET"), "the list is reloaded");
  });

  test("without module:edit the Check button is disabled with a reason", async () => {
    const page = await mountPage({ permissions: { edit: false, review: true, publish: true } });
    assert.equal(page.q("[data-import-check]").disabled, true);
    assert.equal(page.q("[data-import-reason]").textContent, "Needs module edit permission.");
    assert.equal(page.q("[data-import-commit]").disabled, true);
  });

  test("end to end with the real service: the good fixture checks clean and imports five drafts", async () => {
    const store = createMemoryAuthStore();
    const service = createAdminModulesService({ store, safeLog: () => {} });
    const actor = { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } };
    const page = await mountPage({
      post: async (action, body) => {
        const result = action === "import_check" ? await service.importCheck(body) : await service.importCommit(actor, body);
        return { ok: result.ok, status: result.status, data: result.body };
      }
    });
    chooseFile(page, fakeFile("module-import-test-good.csv", GOOD_CSV));
    await clickAndWait(page, "[data-import-check]");
    assert.equal(page.q("[data-import-summary]").textContent, "No problems found. Ready to create 5 draft modules.");
    await clickAndWait(page, "[data-import-commit]");
    assert.equal(page.q("[data-import-summary]").textContent, "Imported 5 draft modules.");
    const drafts = await store.listModulesAdmin({ limit: 500 });
    assert.equal(drafts.length, 5);
    assert.ok(drafts.every((m) => m.publication_status === "draft"));

    chooseFile(page, fakeFile("module-import-test-good.csv", GOOD_CSV));
    await clickAndWait(page, "[data-import-check]");
    assert.equal(page.q("[data-import-summary]").textContent, "Nothing to import: every row is already imported.");
  });
});

describe("admin modules page: check-in areas (Part 7 Step 7)", () => {
  const AREA_VALUES = ["thinking", "emotional", "rest", "relationships", "intention", "decisions"];

  function areasPost(over) {
    return (action, body) => {
      if (over && over[action]) return over[action](body);
      if (action === "get_checkin_areas") return ok({ module_id: MODULE_ID, areas: ["rest"], allowed: AREA_VALUES });
      if (action === "set_checkin_areas") {
        const sent = plain(body.areas);
        return ok({ module_id: MODULE_ID, areas: AREA_VALUES.filter((a) => sent.includes(a)) });
      }
      return ok({ module: moduleRow() });
    };
  }

  const boxes = (page) => page.qa('[data-checkin-area-options] input[name="checkin_areas"]');

  test("six English checkboxes; opening a module loads its areas", async () => {
    const page = await mountPage({ post: areasPost() });
    await page.openFirst();
    assert.deepEqual(boxes(page).map((b) => b.getAttribute("value")), AREA_VALUES);
    assert.match(page.q("[data-checkin-areas]").textContent, /Thinking Patterns[\s\S]*Decisions and Direction/);
    const call = page.calls.find((c) => c[1] === "get_checkin_areas");
    assert.deepEqual(plain(call[2]), { id: MODULE_ID });
    assert.deepEqual(boxes(page).filter((b) => b.checked).map((b) => b.getAttribute("value")), ["rest"]);
    assert.equal(boxes(page).every((b) => !b.disabled), true);
    assert.equal(page.q("[data-checkin-areas-save]").disabled, false);
    assert.equal(page.q("[data-checkin-areas-reason]").hidden, true);
  });

  test("Save sends only the ticked areas, says so in place, and does not touch the module form", async () => {
    const page = await mountPage({ post: areasPost() });
    await page.openFirst();
    boxes(page)[0].checked = true;
    page.q("[data-checkin-areas-save]").click();
    await tick();
    const call = page.calls.find((c) => c[1] === "set_checkin_areas");
    assert.deepEqual(plain(call[2]), { id: MODULE_ID, areas: ["thinking", "rest"] });
    assert.equal(page.q("[data-checkin-areas-status]").textContent, "Check-in areas saved (2 selected).");
    assert.equal(page.q("[data-checkin-areas-error]").textContent, "");
    assert.equal(page.q("[data-unsaved]").hidden, true, "the module form is not marked unsaved");
    assert.equal(page.calls.some((c) => c[1] === "save"), false);

    boxes(page).forEach((b) => (b.checked = false));
    page.q("[data-checkin-areas-save]").click();
    await tick();
    assert.equal(page.q("[data-checkin-areas-status]").textContent, "Check-in areas saved. This module is not suggested for any area.");
  });

  test("a refused save shows the server message; a 403 says module:edit is needed without hiding the editor", async () => {
    const refused = await mountPage({
      post: areasPost({ set_checkin_areas: () => fail(400, { error: "invalid_area", message: "Choose only from the six check-in areas." }) })
    });
    await refused.openFirst();
    refused.q("[data-checkin-areas-save]").click();
    await tick();
    assert.equal(refused.q("[data-checkin-areas-error]").textContent, "Choose only from the six check-in areas.");
    assert.equal(refused.q("[data-checkin-areas-status]").textContent, "");

    const forbidden = await mountPage({ post: areasPost({ set_checkin_areas: () => fail(403, { error: "forbidden" }) }) });
    await forbidden.openFirst();
    forbidden.q("[data-checkin-areas-save]").click();
    await tick();
    assert.equal(forbidden.q("[data-checkin-areas-error]").textContent, "You need module:edit permission to see or change check-in areas.");
    assert.equal(forbidden.q("[data-edit-view]").hidden, false);
    assert.equal(forbidden.q("[data-admin-gate]").hidden, true);

    const ended = await mountPage({ post: areasPost({ get_checkin_areas: () => fail(401, { error: "unauthorized" }) }) });
    await ended.openFirst();
    assert.equal(ended.q("[data-admin-gate]").hidden, false);
  });

  test("without module:edit the areas are disabled with a reason and are not requested", async () => {
    const page = await mountPage({ post: areasPost(), permissions: { edit: false, review: true, publish: true } });
    await page.openFirst();
    assert.equal(page.calls.some((c) => c[1] === "get_checkin_areas"), false);
    assert.equal(boxes(page).every((b) => b.disabled), true);
    assert.equal(page.q("[data-checkin-areas-save]").disabled, true);
    assert.equal(page.q("[data-checkin-areas-reason]").hidden, false);
    assert.equal(page.q("[data-checkin-areas-reason]").textContent, "You need module:edit permission to see or change check-in areas.");
    page.q("[data-checkin-areas-save]").click();
    await tick();
    assert.equal(page.calls.some((c) => c[1] === "set_checkin_areas"), false);
  });
});
