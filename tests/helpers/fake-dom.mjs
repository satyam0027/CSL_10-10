/**
 * Minimal DOM built from a real HTML file, for running page scripts in a vm
 * context. Elements, text nodes, attributes, a few form properties, events that
 * bubble, and querySelector(All) with tag / [attr] / [attr="v"] / .class /
 * descendant / comma. innerHTML writes are recorded, never parsed.
 * Same approach as tests/admin-modules-page.test.mjs, with closest(),
 * removeChild(), firstChild and createElementNS added.
 */

const VOID = new Set(["meta", "link", "input", "img", "br", "hr"]);

function decode(text) {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (_m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]);
}

export class FakeText {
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

export class FakeElement {
  constructor(doc, tag, namespace) {
    this.ownerDocument = doc;
    this.nodeType = 1;
    this.namespaceURI = namespace || null;
    this.tagName = String(tag).toUpperCase();
    this.attrs = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = {};
    this._value = undefined;
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get firstChild() {
    return this.childNodes[0] || null;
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
  get classList() {
    const el = this;
    const list = () => el.className.split(/\s+/).filter(Boolean);
    const write = (names) => el.setAttribute("class", names.join(" "));
    return {
      contains: (name) => list().includes(name),
      add: (...names) => write(Array.from(new Set(list().concat(names)))),
      remove: (...names) => write(list().filter((n) => !names.includes(n))),
      toggle(name, force) {
        const on = force === undefined ? !list().includes(name) : !!force;
        if (on) this.add(name);
        else this.remove(name);
        return on;
      }
    };
  }
  get style() {
    if (!this._style) this._style = {};
    return this._style;
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  get type() {
    return this.getAttribute("type") || "";
  }
  set type(v) {
    this.setAttribute("type", v);
  }
  get href() {
    return this.getAttribute("href") || "";
  }
  set href(v) {
    this.setAttribute("href", v);
  }
  get id() {
    return this.getAttribute("id") || "";
  }
  get name() {
    return this.getAttribute("name") || "";
  }
  set name(v) {
    this.setAttribute("name", v);
  }
  get checked() {
    return this._checked === undefined ? this.attrs.has("checked") : this._checked;
  }
  set checked(on) {
    this._checked = !!on;
  }
  get value() {
    if (this._value !== undefined) return this._value;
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
  removeChild(node) {
    const i = this.childNodes.indexOf(node);
    if (i === -1) throw new Error("not a child");
    this.childNodes.splice(i, 1);
    node.parentNode = null;
    return node;
  }
  closest(selector) {
    let node = this;
    while (node && node.nodeType === 1) {
      if (matches(node, selector, this.ownerDocument.root)) return node;
      node = node.parentNode;
    }
    return null;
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

export function makeEvent(type) {
  return {
    type,
    target: null,
    defaultPrevented: false,
    stopped: false,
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
    while (i >= 0 && node && node !== (scope && scope.parentNode)) {
      if (node.nodeType === 1 && matchCompound(node, chain[i])) i -= 1;
      node = node.parentNode;
    }
    return i < 0;
  });
}

export function buildDocument(html) {
  const doc = {
    innerHTMLWrites: [],
    readyState: "complete",
    listeners: {},
    createElement(tag) {
      return new FakeElement(doc, tag);
    },
    createElementNS(ns, tag) {
      return new FakeElement(doc, tag, ns);
    },
    createTextNode(text) {
      return new FakeText(text);
    },
    getElementById(id) {
      return doc.documentElement.querySelector('[id="' + id + '"]');
    },
    querySelector(sel) {
      return doc.documentElement.querySelector(sel);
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

export async function tick(n) {
  for (let i = 0; i < (n || 12); i += 1) await new Promise((r) => setImmediate(r));
}
