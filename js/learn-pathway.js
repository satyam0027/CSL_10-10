/**
 * Member pathway page: /app/learn/pathway/?p=<slug>. One request for the pathway,
 * its published modules in order and this member's progress. No lesson text.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CSLLearnPathway = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  var MAX_SLUG = 80;
  var PROGRESS = ["not_started", "in_progress", "completed"];

  var state = { slug: "", data: null };

  function slugFromSearch(search) {
    var raw = "";
    try {
      raw = new URLSearchParams(String(search || "")).get("p") || "";
    } catch (_err) {
      raw = "";
    }
    raw = raw.trim().toLowerCase();
    return raw.length <= MAX_SLUG && SLUG_RE.test(raw) ? raw : "";
  }

  function pathwayHref(slug) {
    return "/app/learn/pathway/?p=" + encodeURIComponent(String(slug || ""));
  }

  function moduleHref(slug) {
    return "/app/learn/module/?m=" + encodeURIComponent(String(slug || ""));
  }

  function fill(template, values) {
    return String(template || "").replace(/\{(\w+)\}/g, function (all, key) {
      return Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : all;
    });
  }

  /** Clean progress numbers: completed never exceeds total. */
  function progressCounts(progress, modules) {
    var total = Math.max(0, Number(progress && progress.total) || 0) || (modules || []).length;
    var completed = Math.min(total, Math.max(0, Number(progress && progress.completed) || 0));
    return { completed: completed, total: total };
  }

  /* ---------- DOM ---------- */

  function q(selector) {
    return typeof document === "undefined" ? null : document.querySelector(selector);
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function show(node, on) {
    if (node) node.hidden = !on;
  }

  function label(key, fallback) {
    var el = q('[data-learn-i18n] [data-i18n="' + key + '"]');
    var text = el && el.textContent ? el.textContent.trim() : "";
    return text || fallback;
  }

  function make(tag, text, attrs) {
    var el = document.createElement(tag);
    if (text != null) el.textContent = text;
    Object.keys(attrs || {}).forEach(function (name) {
      el.setAttribute(name, attrs[name]);
    });
    return el;
  }

  function contentLang(node, lang) {
    if (node) node.setAttribute("lang", lang === "hi" ? "hi" : "en");
  }

  function showState(name) {
    show(q("[data-pathway-loading]"), name === "loading");
    show(q("[data-pathway-not-found]"), name === "notFound");
    show(q("[data-pathway-error]"), name === "error");
    show(q("[data-pathway-content]"), name === "content");
    var rootEl = q("[data-learn-pathway]");
    if (rootEl) rootEl.setAttribute("aria-busy", name === "loading" ? "true" : "false");
  }

  function progressLabel(value) {
    if (value === "completed") return label("learn.progressCompleted", "Completed");
    if (value === "in_progress") return label("learn.progressInProgress", "In progress");
    return label("learn.progressNotStarted", "Not started");
  }

  function minutesLabel(minutes) {
    var n = Number(minutes);
    if (!Number.isFinite(n) || n <= 0) return label("learn.minutesUnknown", "Time not set");
    return fill(label("learn.minutes", "{n} min"), { n: n });
  }

  function languageLabel(code) {
    return code === "hi" ? label("contentLang.hi", "Hindi") : label("contentLang.en", "English");
  }

  function loginRedirect() {
    var back = state.slug ? pathwayHref(state.slug) : "/app/learn/";
    window.location.replace("/app/login/index.html?return=" + encodeURIComponent(back));
  }

  function renderHeader(pathway) {
    var title = q("[data-pathway-title]");
    if (title) {
      title.textContent = pathway.title || pathway.slug || "";
      contentLang(title, pathway.language);
    }
    var summary = q("[data-pathway-summary]");
    if (summary) {
      summary.textContent = pathway.summary || "";
      summary.hidden = !pathway.summary;
      contentLang(summary, pathway.language);
    }
    if (typeof document !== "undefined" && pathway.title) {
      document.title = pathway.title + " · CureSoulLife App";
    }
  }

  function renderProgress(counts, next) {
    var line = q("[data-pathway-progress-line]");
    if (line) line.textContent = fill(label("learnPathway.progressLine", "{x} of {n} completed"), { x: counts.completed, n: counts.total });
    var bar = q("[data-pathway-progress]");
    if (bar) {
      bar.setAttribute("max", String(counts.total || 1));
      bar.setAttribute("value", String(counts.completed));
    }
    var target = next && typeof next.slug === "string" && SLUG_RE.test(next.slug) ? next : null;
    var link = q("[data-pathway-continue]");
    if (link && target) {
      link.textContent = fill(label("learnPathway.continue", "Continue: {title}"), { title: target.title || target.slug });
      link.setAttribute("href", moduleHref(target.slug));
      contentLang(link, target.language);
    }
    show(q("[data-pathway-continue-wrap]"), !!target);
    show(q("[data-pathway-done]"), !target && counts.total > 0 && counts.completed >= counts.total);
  }

  function renderList(modules) {
    var list = q("[data-pathway-list]");
    clearNode(list);
    if (!list) return;
    modules.forEach(function (m, index) {
      if (!m || typeof m.slug !== "string" || !SLUG_RE.test(m.slug)) return;
      var progress = PROGRESS.indexOf(m.progress) !== -1 ? m.progress : "not_started";
      var li = make("li", null, { class: "learn-pathway-item", "data-pathway-item": m.slug });
      li.appendChild(make("span", fill(label("learnPathway.step", "Step {n}"), { n: index + 1 }), { class: "learn-pathway-step" }));
      var link = make("a", m.title || m.slug, { href: moduleHref(m.slug), class: "learn-module-link learn-pathway-link" });
      contentLang(link, m.language);
      li.appendChild(link);
      var badge = make("span", progressLabel(progress), { class: "learn-badge", "data-progress": progress });
      li.appendChild(badge);
      var meta = [m.module_code || "", minutesLabel(m.estimated_minutes), languageLabel(m.language)].filter(Boolean);
      li.appendChild(make("span", meta.join(" · "), { class: "learn-card-meta" }));
      list.appendChild(li);
    });
  }

  function render() {
    var data = state.data;
    if (!data || !data.pathway) return;
    var modules = Array.isArray(data.modules) ? data.modules : [];
    renderHeader(data.pathway);
    renderProgress(progressCounts(data.progress, modules), data.next);
    renderList(modules);
  }

  async function load() {
    var api = typeof window !== "undefined" ? window.CSLAuthApi : null;
    if (!state.slug) {
      showState("notFound");
      return;
    }
    if (!api || !api.getMemberLearningPathway) {
      showState("error");
      return;
    }
    showState("loading");
    var result = await api.getMemberLearningPathway(state.slug);
    if (result && result.status === 401) {
      loginRedirect();
      return;
    }
    if (result && (result.status === 404 || result.status === 400)) {
      showState("notFound");
      return;
    }
    if (!result || !result.ok || !result.data || !result.data.ok || !result.data.pathway) {
      showState("error");
      return;
    }
    state.data = result.data;
    render();
    showState("content");
  }

  function bindUi() {
    if (!q("[data-learn-pathway]")) return;
    state.slug = slugFromSearch(window.location && window.location.search);
    var retry = q("[data-pathway-retry]");
    if (retry) {
      retry.addEventListener("click", function () {
        load();
      });
    }
    if (typeof MutationObserver === "function") {
      var observer = new MutationObserver(function () {
        if (state.data) render();
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "data-ui-lang"] });
    }
    load();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bindUi);
    } else {
      bindUi();
    }
  }

  return {
    SLUG_RE: SLUG_RE,
    slugFromSearch: slugFromSearch,
    pathwayHref: pathwayHref,
    moduleHref: moduleHref,
    progressCounts: progressCounts,
    getState: function () {
      return state;
    }
  };
});
