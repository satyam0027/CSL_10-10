/**
 * Member practice library. One list request, then search and filters stay in memory.
 * Search text never goes into a URL, request, log or analytics.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CSLPracticeLibrary = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var loaded = [];
  var filters = emptyFilters();
  var requestCount = 0;

  function emptyFilters() {
    return {
      search: "",
      category: "",
      length: "",
      difficulty: "",
      language: ""
    };
  }

  function normalize(value) {
    return String(value || "")
      .toLowerCase()
      .trim();
  }

  function durationMatches(seconds, length) {
    var n = Number(seconds);
    if (!length) return true;
    if (!Number.isFinite(n) || n < 0) return false;
    if (length === "under10") return n < 600;
    if (length === "10to20") return n >= 600 && n < 1200;
    if (length === "20plus") return n >= 1200;
    return true;
  }

  function matchesSearch(practice, search) {
    var q = normalize(search);
    if (!q) return true;
    var hay = [practice.title, practice.description, practice.category].map(normalize).join(" ");
    return hay.indexOf(q) !== -1;
  }

  function filterPractices(list, nextFilters) {
    var f = nextFilters || emptyFilters();
    return (list || []).filter(function (practice) {
      if (f.category && String(practice.category || "") !== f.category) return false;
      if (f.difficulty && String(practice.difficulty || "") !== f.difficulty) return false;
      if (f.language && String(practice.language || "") !== f.language) return false;
      if (!durationMatches(practice.duration_seconds, f.length)) return false;
      if (!matchesSearch(practice, f.search)) return false;
      return true;
    });
  }

  function uniqueValues(list, key) {
    var seen = {};
    var out = [];
    (list || []).forEach(function (row) {
      var value = String((row && row[key]) || "").trim();
      if (!value || seen[value]) return;
      seen[value] = true;
      out.push(value);
    });
    return out.sort();
  }

  function playerHref(slug) {
    return "/app/practices/player/?slug=" + encodeURIComponent(String(slug || ""));
  }

  function setLoadedPractices(list) {
    loaded = Array.isArray(list) ? list.slice() : [];
    return loaded.slice();
  }

  function getLoadedPractices() {
    return loaded.slice();
  }

  function getFilters() {
    return {
      search: filters.search,
      category: filters.category,
      length: filters.length,
      difficulty: filters.difficulty,
      language: filters.language
    };
  }

  function setFilters(next) {
    filters = Object.assign(emptyFilters(), next || {});
    return getFilters();
  }

  function applyLibraryFilters(next) {
    if (next) setFilters(Object.assign(getFilters(), next));
    return filterPractices(loaded, filters);
  }

  function applySearchText(value) {
    setFilters(Object.assign(getFilters(), { search: String(value || "") }));
    return applyLibraryFilters();
  }

  function clearFilters() {
    setFilters(emptyFilters());
    return applyLibraryFilters();
  }

  function requestCountNow() {
    return requestCount;
  }

  function labelFromPage(key, fallback) {
    if (typeof document === "undefined") return fallback;
    var el = document.querySelector('[data-library-i18n] [data-i18n="' + key + '"]');
    var text = el && el.textContent ? el.textContent.trim() : "";
    return text || fallback;
  }

  function formatDuration(seconds) {
    var n = Number(seconds);
    if (!Number.isFinite(n) || n <= 0) return labelFromPage("practices.durationUnknown", "Duration not set");
    var mins = Math.max(1, Math.round(n / 60));
    return labelFromPage("practices.durationMinutes", "{n} min").replace("{n}", String(mins));
  }

  function languageLabel(code) {
    if (code === "hi") return labelFromPage("contentLang.hi", "Hindi");
    if (code === "en") return labelFromPage("contentLang.en", "English");
    return code || "";
  }

  function difficultyLabel(code) {
    if (code === "beginner") return labelFromPage("practices.difficultyBeginner", "Beginner");
    if (code === "intermediate") return labelFromPage("practices.difficultyIntermediate", "Intermediate");
    if (code === "advanced") return labelFromPage("practices.difficultyAdvanced", "Advanced");
    return code || labelFromPage("practices.difficultyAny", "Any level");
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function fillSelect(select, values, allLabel, current) {
    if (!select) return;
    clearNode(select);
    var all = document.createElement("option");
    all.value = "";
    all.textContent = allLabel;
    select.appendChild(all);
    values.forEach(function (value) {
      var opt = document.createElement("option");
      opt.value = value;
      opt.textContent = value;
      select.appendChild(opt);
    });
    select.value = current || "";
  }

  function optionTextSelect(select, pairs, current) {
    if (!select) return;
    clearNode(select);
    pairs.forEach(function (pair) {
      var opt = document.createElement("option");
      opt.value = pair.value;
      opt.textContent = pair.label;
      select.appendChild(opt);
    });
    select.value = current || "";
  }

  function announce(message) {
    var live = document.querySelector("[data-library-live]");
    if (live) live.textContent = message || "";
  }

  function showState(kind) {
    var empty = document.querySelector("[data-library-empty]");
    var filtered = document.querySelector("[data-library-filtered]");
    var error = document.querySelector("[data-library-error]");
    var loading = document.querySelector("[data-library-loading]");
    var grid = document.querySelector("[data-library-grid]");
    if (empty) empty.hidden = kind !== "empty";
    if (filtered) filtered.hidden = kind !== "filtered";
    if (error) error.hidden = kind !== "error";
    if (loading) loading.hidden = kind !== "loading";
    if (grid) {
      grid.hidden = kind !== "list";
      if (kind !== "list") clearNode(grid);
    }
  }

  function renderCards(rows) {
    var grid = document.querySelector("[data-library-grid]");
    if (!grid) return;
    clearNode(grid);
    rows.forEach(function (practice) {
      var card = document.createElement("article");
      card.className = "app-access-card app-library-card";
      card.setAttribute("data-practice-card", practice.slug);

      var link = document.createElement("a");
      link.className = "app-library-card-link";
      link.href = playerHref(practice.slug);
      link.setAttribute("data-practice-open", practice.slug);

      var title = document.createElement("h3");
      title.textContent = practice.title || practice.slug;
      link.appendChild(title);

      var copy = document.createElement("p");
      copy.textContent = practice.description || "";
      link.appendChild(copy);

      var meta = document.createElement("p");
      meta.className = "app-library-meta";
      meta.textContent = [
        formatDuration(practice.duration_seconds),
        practice.category || labelFromPage("practices.categoryAny", "Category"),
        difficultyLabel(practice.difficulty),
        languageLabel(practice.language)
      ].join(" · ");
      link.appendChild(meta);

      if (practice.progress_percent != null) {
        var cont = document.createElement("p");
        cont.className = "app-library-continue";
        cont.textContent = labelFromPage("practices.continue", "Continue");
        link.appendChild(cont);

        var bar = document.createElement("span");
        bar.className = "app-home-progress";
        bar.setAttribute("role", "progressbar");
        bar.setAttribute("aria-valuemin", "0");
        bar.setAttribute("aria-valuemax", "100");
        bar.setAttribute("aria-valuenow", String(practice.progress_percent || 0));
        bar.setAttribute(
          "aria-label",
          labelFromPage("practices.progressLabel", "Saved progress")
        );
        var fill = document.createElement("i");
        fill.style.width = String(Math.max(0, Math.min(100, practice.progress_percent || 0))) + "%";
        bar.appendChild(fill);
        link.appendChild(bar);
      }

      card.appendChild(link);

      var fav = document.createElement("button");
      fav.type = "button";
      fav.className = "app-btn app-btn-quiet app-library-fav";
      fav.setAttribute("aria-pressed", practice.saved ? "true" : "false");
      fav.setAttribute(
        "aria-label",
        (practice.saved
          ? labelFromPage("practices.unfavourite", "Remove from favourites")
          : labelFromPage("practices.favourite", "Add to favourites")) +
          ": " +
          (practice.title || practice.slug)
      );
      fav.textContent = practice.saved
        ? labelFromPage("practices.favourited", "Favourited")
        : labelFromPage("practices.favourite", "Favourite");
      fav.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        toggleFavourite(practice, fav);
      });
      card.appendChild(fav);
      grid.appendChild(card);
    });
  }

  function renderFiltered() {
    var rows = applyLibraryFilters();
    if (!loaded.length) {
      showState("empty");
      announce(labelFromPage("practices.emptyPublished", "No practices are published yet."));
      return;
    }
    if (!rows.length) {
      showState("filtered");
      announce(labelFromPage("practices.noFilterResults", "No practices match these filters."));
      return;
    }
    showState("list");
    renderCards(rows);
    announce(
      labelFromPage("practices.resultsAnnounced", "{n} practices shown.").replace("{n}", String(rows.length))
    );
  }

  function refreshFilterOptions() {
    var category = document.getElementById("library-category");
    var difficulty = document.getElementById("library-difficulty");
    var language = document.getElementById("library-language");
    var length = document.getElementById("library-length");
    fillSelect(
      category,
      uniqueValues(loaded, "category"),
      labelFromPage("practices.filterAll", "All"),
      filters.category
    );
    optionTextSelect(
      difficulty,
      [
        { value: "", label: labelFromPage("practices.filterAll", "All") },
        { value: "beginner", label: difficultyLabel("beginner") },
        { value: "intermediate", label: difficultyLabel("intermediate") },
        { value: "advanced", label: difficultyLabel("advanced") }
      ],
      filters.difficulty
    );
    optionTextSelect(
      language,
      [{ value: "", label: labelFromPage("practices.filterAll", "All") }].concat(
        uniqueValues(loaded, "language").map(function (code) {
          return { value: code, label: languageLabel(code) };
        })
      ),
      filters.language
    );
    optionTextSelect(
      length,
      [
        { value: "", label: labelFromPage("practices.filterAll", "All") },
        { value: "under10", label: labelFromPage("practices.lengthUnder10", "Under 10 min") },
        { value: "10to20", label: labelFromPage("practices.length10to20", "10–20 min") },
        { value: "20plus", label: labelFromPage("practices.length20plus", "20+ min") }
      ],
      filters.length
    );
  }

  function readControls() {
    var search = document.getElementById("library-search");
    var category = document.getElementById("library-category");
    var length = document.getElementById("library-length");
    var difficulty = document.getElementById("library-difficulty");
    var language = document.getElementById("library-language");
    setFilters({
      search: search ? search.value : "",
      category: category ? category.value : "",
      length: length ? length.value : "",
      difficulty: difficulty ? difficulty.value : "",
      language: language ? language.value : ""
    });
  }

  function writeControls() {
    var search = document.getElementById("library-search");
    var category = document.getElementById("library-category");
    var length = document.getElementById("library-length");
    var difficulty = document.getElementById("library-difficulty");
    var language = document.getElementById("library-language");
    if (search) search.value = filters.search;
    if (category) category.value = filters.category;
    if (length) length.value = filters.length;
    if (difficulty) difficulty.value = filters.difficulty;
    if (language) language.value = filters.language;
  }

  async function toggleFavourite(practice, button) {
    var activity = typeof window !== "undefined" ? window.CSLMemberActivity : null;
    if (!activity) return;
    button.disabled = true;
    var payload = { item_kind: "practice", item_key: practice.slug };
    var result = practice.saved ? await activity.unsaveItem(payload) : await activity.saveItem(payload);
    button.disabled = false;
    if (!result || !result.ok) return;
    practice.saved = !practice.saved;
    loaded.forEach(function (row) {
      if (row.slug === practice.slug) row.saved = practice.saved;
    });
    renderFiltered();
  }

  function loginRedirect() {
    var path = "/app/practices/";
    var href = "/app/login/index.html?return=" + encodeURIComponent(path);
    window.location.replace(href);
  }

  async function loadLibrary() {
    var api = typeof window !== "undefined" ? window.CSLAuthApi : null;
    if (!api || !api.getMe || !api.getMemberPractices) {
      showState("error");
      return;
    }
    showState("loading");
    var me = await api.getMe();
    requestCount += 1;
    if (!me || !me.data || !me.data.signed_in) {
      loginRedirect();
      return;
    }
    var list = await api.getMemberPractices();
    requestCount += 1;
    if (!list || !list.ok || !list.data || !list.data.ok) {
      if (list && list.status === 401) {
        loginRedirect();
        return;
      }
      showState("error");
      announce(labelFromPage("practices.loadError", "The practice library could not load."));
      return;
    }
    var practices = Array.isArray(list.data.practices) ? list.data.practices : [];
    setLoadedPractices(
      practices.map(function (row) {
        return {
          slug: row.slug,
          title: row.title,
          description: row.description,
          duration_seconds: row.duration_seconds,
          category: row.category,
          difficulty: row.difficulty,
          language: row.language,
          saved: !!row.saved,
          progress_percent:
            row.progress_percent == null || row.progress_percent === ""
              ? null
              : Number(row.progress_percent) || 0
        };
      })
    );
    refreshFilterOptions();
    renderFiltered();
  }

  function bindUi() {
    var rootEl = document.querySelector("[data-practice-library]");
    if (!rootEl) return;
    var form = document.querySelector("[data-library-filters]");
    var search = document.getElementById("library-search");
    var retry = document.querySelector("[data-library-retry]");
    var clear = document.querySelector("[data-library-clear]");

    if (form) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
      });
    }
    if (search) {
      search.addEventListener("input", function () {
        applySearchText(search.value);
        renderFiltered();
      });
    }
    ["library-category", "library-length", "library-difficulty", "library-language"].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("change", function () {
        readControls();
        renderFiltered();
      });
    });
    if (clear) {
      clear.addEventListener("click", function () {
        clearFilters();
        writeControls();
        refreshFilterOptions();
        renderFiltered();
      });
    }
    if (retry) {
      retry.addEventListener("click", function () {
        loadLibrary();
      });
    }
    if (typeof MutationObserver === "function") {
      var observer = new MutationObserver(function () {
        if (!loaded.length) return;
        refreshFilterOptions();
        renderFiltered();
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["lang", "data-ui-lang"]
      });
    }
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
    emptyFilters: emptyFilters,
    filterPractices: filterPractices,
    durationMatches: durationMatches,
    playerHref: playerHref,
    setLoadedPractices: setLoadedPractices,
    getLoadedPractices: getLoadedPractices,
    getFilters: getFilters,
    setFilters: setFilters,
    applyLibraryFilters: applyLibraryFilters,
    applySearchText: applySearchText,
    clearFilters: clearFilters,
    requestCountNow: requestCountNow
  };
});
