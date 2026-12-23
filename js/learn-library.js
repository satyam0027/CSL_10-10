/**
 * Member learning library. One list request, then domain, tab, search, language and
 * time filters stay in memory. Search text never goes into a URL, request, log or analytics.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CSLLearnLibrary = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var TABS = ["all", "in_progress", "saved", "completed"];
  var PROGRESS = ["not_started", "in_progress", "completed"];
  var SVG_NS = "http://www.w3.org/2000/svg";
  var MEDIA_ICONS = {
    none: "M6 4.5h9l3 3v12H6z M9 10h6 M9 13h6 M9 16h4",
    youtube: "M4 7h16v10H4z M10.5 9.5v5l4-2.5z",
    hosted: "M9 17V7l9-2v10 M9 17a2 2 0 1 1-4 0a2 2 0 0 1 4 0z M18 15a2 2 0 1 1-4 0a2 2 0 0 1 4 0z"
  };

  var loaded = [];
  var pathways = [];
  var domains = [];
  var counts = { available: 0, completed: 0 };
  var filters = emptyFilters();
  var requestCount = 0;

  function emptyFilters() {
    return { tab: "all", domain: "", search: "", language: "", time: "" };
  }

  function normalize(value) {
    return String(value || "")
      .toLowerCase()
      .trim();
  }

  function timeMatches(minutes, time) {
    if (!time) return true;
    var n = Number(minutes);
    if (!Number.isFinite(n) || n <= 0) return false;
    if (time === "under10") return n < 10;
    if (time === "10to20") return n >= 10 && n <= 20;
    if (time === "over20") return n > 20;
    return true;
  }

  function tabMatches(module, tab) {
    if (!tab || tab === "all") return true;
    if (tab === "saved") return !!module.saved;
    return module.progress === tab;
  }

  function matchesSearch(module, search) {
    var q = normalize(search);
    if (!q) return true;
    var domain = module.knowledge_domain || {};
    var hay = [module.title, module.summary, module.module_code, domain.title_en, domain.title_hi]
      .map(normalize)
      .join(" ");
    return hay.indexOf(q) !== -1;
  }

  function filterModules(list, next) {
    var f = Object.assign(emptyFilters(), next || {});
    return (list || []).filter(function (module) {
      if (!tabMatches(module, f.tab)) return false;
      if (f.domain && (!module.knowledge_domain || module.knowledge_domain.slug !== f.domain)) return false;
      if (f.language && module.language !== f.language) return false;
      if (!timeMatches(module.estimated_minutes, f.time)) return false;
      if (!matchesSearch(module, f.search)) return false;
      return true;
    });
  }

  /** Which panel to show for the current list and filters. */
  function viewState(list, next) {
    var f = Object.assign(emptyFilters(), next || {});
    var all = list || [];
    if (!all.length) return "empty";
    var inTab = filterModules(all, { tab: f.tab });
    if (f.tab !== "all" && !inTab.length) return "tab-empty";
    return filterModules(all, f).length ? "list" : "filtered";
  }

  function moduleHref(slug) {
    return "/app/learn/module/?m=" + encodeURIComponent(String(slug || ""));
  }

  function pathwayHref(slug) {
    return "/app/learn/pathway/?p=" + encodeURIComponent(String(slug || ""));
  }

  /** Pathway cards: only the keys the member API sends; empty pathways are dropped. */
  function setPathways(payload) {
    var body = payload || {};
    pathways = (Array.isArray(body.pathways) ? body.pathways : [])
      .map(function (row) {
        return {
          slug: String(row.slug || ""),
          title: row.title || "",
          summary: row.summary || "",
          language: row.language === "hi" ? "hi" : "en",
          completed: Math.max(0, Number(row.completed) || 0),
          total: Math.max(0, Number(row.total) || 0)
        };
      })
      .filter(function (row) {
        return row.slug && row.total > 0;
      });
    return pathways.slice();
  }

  function countLine(template, completed, available) {
    return String(template || "{x} of {n} available completed")
      .replace("{x}", String(Number(completed) || 0))
      .replace("{n}", String(Number(available) || 0));
  }

  function setLibrary(payload) {
    var body = payload || {};
    loaded = (Array.isArray(body.modules) ? body.modules : []).map(function (row) {
      return {
        slug: String(row.slug || ""),
        module_code: row.module_code || "",
        title: row.title || "",
        summary: row.summary || "",
        language: row.language === "hi" ? "hi" : "en",
        estimated_minutes: row.estimated_minutes == null ? null : Number(row.estimated_minutes),
        knowledge_domain: row.knowledge_domain
          ? {
              slug: row.knowledge_domain.slug || "",
              title_en: row.knowledge_domain.title_en || "",
              title_hi: row.knowledge_domain.title_hi || ""
            }
          : null,
        main_media_kind: row.main_media_kind || "none",
        saved: !!row.saved,
        progress: PROGRESS.indexOf(row.progress) !== -1 ? row.progress : "not_started"
      };
    });
    domains = (Array.isArray(body.domains) ? body.domains : []).map(function (d) {
      return {
        slug: String(d.slug || ""),
        title_en: d.title_en || "",
        title_hi: d.title_hi || "",
        sort_order: Number(d.sort_order) || 0
      };
    });
    domains.sort(function (a, b) {
      return a.sort_order - b.sort_order;
    });
    var c = body.counts || {};
    counts = {
      available: Number(c.available) || loaded.length,
      completed: Number(c.completed) || 0
    };
    return getLoaded();
  }

  function getLoaded() {
    return loaded.slice();
  }

  function getFilters() {
    return Object.assign({}, filters);
  }

  function setFilters(next) {
    filters = Object.assign(getFilters(), next || {});
    if (TABS.indexOf(filters.tab) === -1) filters.tab = "all";
    return getFilters();
  }

  function requestCountNow() {
    return requestCount;
  }

  function uiLang() {
    if (typeof document === "undefined") return "en";
    var el = document.documentElement;
    var lang = (el && (el.getAttribute("data-ui-lang") || el.getAttribute("lang"))) || "en";
    return lang.indexOf("hi") === 0 ? "hi" : "en";
  }

  function domainTitle(domain, lang) {
    if (!domain) return "";
    if (lang === "hi" && domain.title_hi) return domain.title_hi;
    return domain.title_en || domain.slug || "";
  }

  /* ---------- DOM ---------- */

  function q(selector) {
    return typeof document === "undefined" ? null : document.querySelector(selector);
  }

  function labelFromPage(key, fallback) {
    var el = q('[data-learn-i18n] [data-i18n="' + key + '"]');
    var text = el && el.textContent ? el.textContent.trim() : "";
    return text || fallback;
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function announce(message) {
    var live = q("[data-learn-live]");
    if (live) live.textContent = message || "";
  }

  function showState(kind) {
    var map = {
      empty: "[data-learn-empty]",
      "tab-empty": "[data-learn-tab-empty]",
      filtered: "[data-learn-filtered]",
      error: "[data-learn-error]",
      loading: "[data-learn-loading]"
    };
    Object.keys(map).forEach(function (key) {
      var el = q(map[key]);
      if (el) el.hidden = kind !== key;
    });
    var grid = q("[data-learn-grid]");
    if (grid) {
      grid.hidden = kind !== "list";
      if (kind !== "list") clearNode(grid);
    }
  }

  function minutesLabel(minutes) {
    var n = Number(minutes);
    if (!Number.isFinite(n) || n <= 0) return labelFromPage("learn.minutesUnknown", "Time not set");
    return labelFromPage("learn.minutes", "{n} min").replace("{n}", String(n));
  }

  function languageLabel(code) {
    return code === "hi" ? labelFromPage("contentLang.hi", "Hindi") : labelFromPage("contentLang.en", "English");
  }

  function mediaLabel(kind) {
    if (kind === "youtube") return labelFromPage("learn.mediaYoutube", "Video");
    if (kind === "hosted") return labelFromPage("learn.mediaHosted", "Audio or video");
    return labelFromPage("learn.mediaNone", "Reading");
  }

  function progressLabel(state) {
    if (state === "completed") return labelFromPage("learn.progressCompleted", "Completed");
    if (state === "in_progress") return labelFromPage("learn.progressInProgress", "In progress");
    return labelFromPage("learn.progressNotStarted", "Not started");
  }

  function mediaIcon(kind) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", MEDIA_ICONS[kind] || MEDIA_ICONS.none);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.6");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    return svg;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function renderCount() {
    var node = q("[data-learn-count]");
    if (!node) return;
    node.hidden = !loaded.length;
    node.textContent = loaded.length
      ? countLine(labelFromPage("learn.countLine", "{x} of {n} available completed"), counts.completed, counts.available)
      : "";
  }

  function renderDomains() {
    var group = q("[data-learn-domains]");
    if (!group) return;
    var lang = uiLang();
    Array.prototype.slice.call(group.querySelectorAll("[data-learn-domain]")).forEach(function (btn) {
      if (btn.getAttribute("data-learn-domain")) group.removeChild(btn);
    });
    domains.forEach(function (domain) {
      var btn = el("button", "learn-chip", domainTitle(domain, lang));
      btn.type = "button";
      btn.setAttribute("data-learn-domain", domain.slug);
      if (lang === "hi" && domain.title_hi) btn.setAttribute("lang", "hi");
      group.appendChild(btn);
    });
    syncPressed();
  }

  function syncPressed() {
    if (typeof document === "undefined") return;
    Array.prototype.slice.call(document.querySelectorAll("[data-learn-domain]")).forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-learn-domain") === filters.domain ? "true" : "false");
    });
    Array.prototype.slice.call(document.querySelectorAll("[data-learn-tab]")).forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-learn-tab") === filters.tab ? "true" : "false");
    });
  }

  function renderCards(rows) {
    var grid = q("[data-learn-grid]");
    if (!grid) return;
    clearNode(grid);
    var lang = uiLang();
    rows.forEach(function (module) {
      var card = el("article", "app-access-card learn-card");
      card.setAttribute("data-learn-card", module.slug);

      var link = el("a", "learn-card-link");
      link.href = moduleHref(module.slug);

      var badge = el("span", "learn-badge", progressLabel(module.progress));
      badge.setAttribute("data-progress", module.progress);
      link.appendChild(badge);

      var title = el("h3", null, module.title || module.slug);
      title.setAttribute("lang", module.language);
      link.appendChild(title);

      if (module.summary) {
        var summary = el("p", "learn-card-summary", module.summary);
        summary.setAttribute("lang", module.language);
        link.appendChild(summary);
      }

      var meta = el("p", "learn-card-meta");
      if (module.knowledge_domain) {
        var domain = el("span", "learn-card-domain", domainTitle(module.knowledge_domain, lang));
        if (lang === "hi" && module.knowledge_domain.title_hi) domain.setAttribute("lang", "hi");
        meta.appendChild(domain);
      }
      meta.appendChild(el("span", null, minutesLabel(module.estimated_minutes)));
      meta.appendChild(el("span", null, languageLabel(module.language)));
      var media = el("span", "learn-card-media");
      media.appendChild(mediaIcon(module.main_media_kind));
      media.appendChild(document.createTextNode(mediaLabel(module.main_media_kind)));
      meta.appendChild(media);
      link.appendChild(meta);
      card.appendChild(link);

      var save = el(
        "button",
        "app-btn app-btn-quiet learn-save",
        module.saved ? labelFromPage("learn.saved", "Saved") : labelFromPage("learn.save", "Save")
      );
      save.type = "button";
      save.setAttribute("aria-pressed", module.saved ? "true" : "false");
      save.setAttribute(
        "aria-label",
        (module.saved
          ? labelFromPage("learn.unsaveLabel", "Remove from saved: {title}")
          : labelFromPage("learn.saveLabel", "Save: {title}")
        ).replace("{title}", module.title || module.slug)
      );
      save.addEventListener("click", function (event) {
        event.preventDefault();
        toggleSave(module, save);
      });
      card.appendChild(save);
      grid.appendChild(card);
    });
  }

  function renderPathways() {
    var section = q("[data-learn-pathways]");
    var grid = q("[data-learn-pathway-grid]");
    if (!section || !grid) return;
    clearNode(grid);
    section.hidden = !pathways.length;
    pathways.forEach(function (pathway) {
      var card = el("article", "app-access-card learn-card learn-pathway-card");
      card.setAttribute("data-learn-pathway-card", pathway.slug);
      var link = el("a", "learn-card-link");
      link.href = pathwayHref(pathway.slug);
      var title = el("h3", null, pathway.title || pathway.slug);
      title.setAttribute("lang", pathway.language);
      link.appendChild(title);
      if (pathway.summary) {
        var summary = el("p", "learn-card-summary", pathway.summary);
        summary.setAttribute("lang", pathway.language);
        link.appendChild(summary);
      }
      link.appendChild(
        el(
          "p",
          "learn-card-meta learn-pathway-count",
          countLine(labelFromPage("learn.pathwayCount", "{x} of {n} completed"), pathway.completed, pathway.total)
        )
      );
      card.appendChild(link);
      grid.appendChild(card);
    });
  }

  async function loadPathways() {
    var api = typeof window !== "undefined" ? window.CSLAuthApi : null;
    if (!api || !api.getMemberLearningPathways) return;
    var result = await api.getMemberLearningPathways();
    setPathways(result && result.ok && result.data && result.data.ok ? result.data : null);
    renderPathways();
  }

  function tabEmptyCopy(tab) {
    if (tab === "saved") return labelFromPage("learn.emptySaved", "No saved modules yet. Use Save on a module to keep it here.");
    if (tab === "completed") return labelFromPage("learn.emptyCompleted", "No completed modules yet.");
    return labelFromPage("learn.emptyInProgress", "Nothing in progress yet. Open a module to begin.");
  }

  function render() {
    renderCount();
    syncPressed();
    var state = viewState(loaded, filters);
    showState(state);
    if (state === "empty") {
      announce(labelFromPage("learn.preparing", "The library is being prepared."));
      return;
    }
    if (state === "tab-empty") {
      var copy = q("[data-learn-tab-empty-copy]");
      var text = tabEmptyCopy(filters.tab);
      if (copy) copy.textContent = text;
      announce(text);
      return;
    }
    if (state === "filtered") {
      announce(labelFromPage("learn.noFilterResults", "No modules match these filters."));
      return;
    }
    var rows = filterModules(loaded, filters);
    renderCards(rows);
    announce(labelFromPage("learn.resultsAnnounced", "{n} modules shown.").replace("{n}", String(rows.length)));
  }

  async function toggleSave(module, button) {
    var activity = typeof window !== "undefined" ? window.CSLMemberActivity : null;
    if (!activity) return;
    button.disabled = true;
    var payload = { item_kind: "learning_item", item_key: module.slug };
    var result = module.saved ? await activity.unsaveItem(payload) : await activity.saveItem(payload);
    button.disabled = false;
    if (result && result.status === 401) {
      loginRedirect();
      return;
    }
    if (!result || !result.ok) {
      announce(labelFromPage("learn.saveFailed", "That change could not be saved. Please try again."));
      return;
    }
    loaded.forEach(function (row) {
      if (row.slug === module.slug) row.saved = !module.saved;
    });
    render();
  }

  function loginRedirect() {
    window.location.replace("/app/login/index.html?return=" + encodeURIComponent("/app/learn/"));
  }

  async function loadLibrary() {
    var api = typeof window !== "undefined" ? window.CSLAuthApi : null;
    if (!api || !api.getMemberLearningLibrary) {
      showState("error");
      return;
    }
    showState("loading");
    var result = await api.getMemberLearningLibrary();
    requestCount += 1;
    if (result && result.status === 401) {
      loginRedirect();
      return;
    }
    if (!result || !result.ok || !result.data || !result.data.ok) {
      showState("error");
      announce(labelFromPage("learn.loadError", "The learning library could not load."));
      return;
    }
    setLibrary(result.data);
    renderDomains();
    render();
  }

  function readControls() {
    var search = document.getElementById("learn-search");
    var language = document.getElementById("learn-language");
    var time = document.getElementById("learn-time");
    setFilters({
      search: search ? search.value : "",
      language: language ? language.value : "",
      time: time ? time.value : ""
    });
  }

  function writeControls() {
    var search = document.getElementById("learn-search");
    var language = document.getElementById("learn-language");
    var time = document.getElementById("learn-time");
    if (search) search.value = filters.search;
    if (language) language.value = filters.language;
    if (time) time.value = filters.time;
  }

  function bindUi() {
    var rootEl = q("[data-learn-library]");
    if (!rootEl) return;
    var form = q("[data-learn-filters]");
    var search = document.getElementById("learn-search");
    var retry = q("[data-learn-retry]");
    var clear = q("[data-learn-clear]");
    var chips = q("[data-learn-domains]");
    var tabs = rootEl.querySelectorAll("[data-learn-tab]");

    if (form) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
      });
    }
    if (search) {
      search.addEventListener("input", function () {
        setFilters({ search: search.value });
        render();
      });
    }
    ["learn-language", "learn-time"].forEach(function (id) {
      var node = document.getElementById(id);
      if (!node) return;
      node.addEventListener("change", function () {
        readControls();
        render();
      });
    });
    if (chips) {
      chips.addEventListener("click", function (event) {
        var btn = event.target && event.target.closest ? event.target.closest("[data-learn-domain]") : null;
        if (!btn) return;
        setFilters({ domain: btn.getAttribute("data-learn-domain") || "" });
        render();
      });
    }
    Array.prototype.slice.call(tabs).forEach(function (btn) {
      btn.addEventListener("click", function () {
        setFilters({ tab: btn.getAttribute("data-learn-tab") || "all" });
        render();
      });
    });
    if (clear) {
      clear.addEventListener("click", function () {
        setFilters({ domain: "", search: "", language: "", time: "" });
        writeControls();
        render();
      });
    }
    if (retry) {
      retry.addEventListener("click", function () {
        loadLibrary();
      });
    }
    if (typeof MutationObserver === "function") {
      var observer = new MutationObserver(function () {
        if (pathways.length) renderPathways();
        if (!loaded.length) return;
        renderDomains();
        render();
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "data-ui-lang"] });
    }
    loadPathways();
    loadLibrary();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bindUi);
    } else {
      bindUi();
    }
  }

  return {
    TABS: TABS,
    emptyFilters: emptyFilters,
    filterModules: filterModules,
    timeMatches: timeMatches,
    viewState: viewState,
    moduleHref: moduleHref,
    pathwayHref: pathwayHref,
    setPathways: setPathways,
    countLine: countLine,
    domainTitle: domainTitle,
    setLibrary: setLibrary,
    getLoaded: getLoaded,
    getFilters: getFilters,
    setFilters: setFilters,
    requestCountNow: requestCountNow
  };
});
