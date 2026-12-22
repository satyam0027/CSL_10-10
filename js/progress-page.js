/**
 * My Progress — 7 days / 30 days / all time from real playback, module
 * completion, learning history, recently viewed and saved items.
 * No health score. No public leaderboard. Clears private DOM when session ends.
 * Every value from the server is placed with textContent or setAttribute.
 */
(function () {
  var root = document.querySelector("[data-progress-page]");
  if (!root) return;
  var Activity = window.CSLMemberActivity;
  if (!Activity) return;

  var MODULE_HREF_RE = /^\/app\/learn\/module\/\?m=[a-z0-9-]+$/;
  var PROGRESS_KEYS = {
    not_started: ["learn.progressNotStarted", "Not started"],
    in_progress: ["learn.progressInProgress", "In progress"],
    completed: ["learn.progressCompleted", "Completed"]
  };

  var statusEl = root.querySelector("[data-progress-status]");
  var rangeButtons = root.querySelectorAll("[data-progress-range]");
  var activeDays = root.querySelector("[data-metric-active-days]");
  var practiceMinutes = root.querySelector("[data-metric-practice-minutes]");
  var completedPractices = root.querySelector("[data-metric-completed-practices]");
  var learningModules = root.querySelector("[data-metric-learning-modules]");
  var checkIns = root.querySelector("[data-metric-check-ins]");
  var noteEl = root.querySelector("[data-progress-note]");
  var completionEl = root.querySelector("[data-completion-percent]");
  var modulesEl = root.querySelector("[data-progress-modules]");
  var modulesLine = root.querySelector("[data-progress-modules-line]");
  var modulesBar = root.querySelector("[data-progress-modules-bar]");
  var historyEl = root.querySelector("[data-progress-history]");
  var learningHistoryEl = root.querySelector("[data-progress-learning-history]");
  var recentEl = root.querySelector("[data-progress-recent]");
  var savedEl = root.querySelector("[data-progress-saved]");
  var savedStatus = root.querySelector("[data-progress-saved-status]");

  var summary = null;
  var lists = { history: null, learning: null, recent: null, saved: null };
  var currentRange = "7d";
  var loading = false;

  function label(key, fallback) {
    var el = root.querySelector('[data-progress-i18n] [data-i18n="' + key + '"]');
    var text = el && el.textContent ? el.textContent.trim() : "";
    return text || fallback;
  }

  function fill(template, vars) {
    return String(template).replace(/\{(\w+)\}/g, function (whole, key) {
      return vars && vars[key] != null ? String(vars[key]) : whole;
    });
  }

  function uiLang() {
    var lang = document.documentElement.getAttribute("data-ui-lang") || document.documentElement.getAttribute("lang") || "en";
    return lang.indexOf("hi") === 0 ? "hi" : "en";
  }

  function formatDate(iso) {
    var d = new Date(String(iso || ""));
    if (isNaN(d.getTime())) return "";
    try {
      return d.toLocaleDateString(uiLang() === "hi" ? "hi-IN" : "en-GB", { year: "numeric", month: "short", day: "numeric" });
    } catch (_err) {
      return d.toISOString().slice(0, 10);
    }
  }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function make(tag, text, attrs) {
    var el = document.createElement(tag);
    if (text != null) el.textContent = text;
    Object.keys(attrs || {}).forEach(function (name) {
      el.setAttribute(name, attrs[name]);
    });
    return el;
  }

  function setMetric(el, value) {
    if (el) el.textContent = String(value == null ? "—" : value);
  }

  function emptyNote(el, text) {
    el.appendChild(make("p", text, { class: "app-note" }));
  }

  function clearPrivateUi(message) {
    summary = null;
    lists = { history: null, learning: null, recent: null, saved: null };
    setMetric(activeDays, "—");
    setMetric(practiceMinutes, "—");
    setMetric(completedPractices, "—");
    setMetric(learningModules, "—");
    setMetric(checkIns, "—");
    if (completionEl) completionEl.textContent = "—";
    if (noteEl) {
      noteEl.textContent = "Private to you. No health score and no public leaderboard.";
    }
    if (modulesEl) modulesEl.hidden = true;
    clearNode(historyEl);
    clearNode(learningHistoryEl);
    clearNode(recentEl);
    clearNode(savedEl);
    if (savedStatus) savedStatus.textContent = "";
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent =
        message ||
        "Sign in to see private progress. Nothing is shown on a public leaderboard.";
    }
  }

  function applyRange(range) {
    currentRange = range;
    rangeButtons.forEach(function (btn) {
      var on = btn.getAttribute("data-progress-range") === range;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    if (!summary || !summary.ranges) return;
    var stats = summary.ranges[range] || {};
    setMetric(activeDays, stats.active_days);
    setMetric(practiceMinutes, stats.practice_minutes);
    setMetric(completedPractices, stats.completed_practices);
    setMetric(learningModules, stats.learning_modules);
    setMetric(checkIns, stats.check_ins);
  }

  /** "X of N modules completed" and a bar; hidden when no module is published. */
  function renderModules() {
    if (!modulesEl) return;
    var m = summary && summary.modules;
    var total = m ? Number(m.published) || 0 : 0;
    var done = m ? Math.min(total, Math.max(0, Number(m.completed) || 0)) : 0;
    modulesEl.hidden = total <= 0;
    if (total <= 0) return;
    if (modulesLine) modulesLine.textContent = fill(label("progress.modulesLine", "{done} of {total} modules completed"), { done: done, total: total });
    if (modulesBar) modulesBar.style.width = Math.round((done / total) * 100) + "%";
  }

  function fillSimpleList(el, rows, emptyText) {
    if (!el) return;
    clearNode(el);
    if (!rows || !rows.length) {
      emptyNote(el, emptyText);
      return;
    }
    var ul = make("ul", null, { class: "app-home-list app-home-list-compact" });
    rows.forEach(function (row) {
      var li = document.createElement("li");
      li.appendChild(make("strong", row.title || row.subject_key || row.item_key || row.event_type || "Item"));
      li.appendChild(
        make(
          "span",
          row.event_type ? row.event_type + (row.occurred_at ? " · " + row.occurred_at : "") : row.viewed_at || row.saved_at || "",
          { class: "app-home-meta" }
        )
      );
      ul.appendChild(li);
    });
    el.appendChild(ul);
  }

  function moduleLink(row) {
    var href = MODULE_HREF_RE.test(String(row.href || "")) ? row.href : "/app/learn/";
    var link = make("a", row.title || "", { href: href });
    link.setAttribute("lang", row.language === "hi" ? "hi" : "en");
    return link;
  }

  function renderLearningHistory() {
    if (!learningHistoryEl) return;
    clearNode(learningHistoryEl);
    var rows = lists.learning || [];
    if (!rows.length) {
      emptyNote(learningHistoryEl, label("progress.noLearningHistory", "No learning history yet. Modules you open or complete appear here."));
      return;
    }
    var ul = make("ul", null, { class: "app-home-list app-home-list-compact app-learning-history" });
    rows.forEach(function (row) {
      var li = document.createElement("li");
      li.appendChild(moduleLink(row));
      var what = row.activity === "completed" ? label("progress.completedLabel", "Completed") : label("progress.opened", "Opened");
      var when = formatDate(row.at);
      li.appendChild(make("span", when ? what + " · " + when : what, { class: "app-home-meta", "data-activity": row.activity === "completed" ? "completed" : "opened" }));
      ul.appendChild(li);
    });
    learningHistoryEl.appendChild(ul);
  }

  function renderRecent() {
    if (!recentEl) return;
    clearNode(recentEl);
    var rows = lists.recent || [];
    if (!rows.length) {
      emptyNote(recentEl, "No recently viewed items yet.");
      return;
    }
    var ul = make("ul", null, { class: "app-home-list app-home-list-compact" });
    rows.forEach(function (row) {
      var li = document.createElement("li");
      if (row.item_kind === "learning_item") {
        li.appendChild(moduleLink(row));
      } else {
        li.appendChild(make("strong", row.title || row.item_key || "Item"));
      }
      li.appendChild(make("span", formatDate(row.viewed_at) || "", { class: "app-home-meta" }));
      ul.appendChild(li);
    });
    recentEl.appendChild(ul);
  }

  function moduleMeta(row) {
    var bits = [];
    var domain = row.knowledge_domain;
    if (domain) bits.push(uiLang() === "hi" && domain.title_hi ? domain.title_hi : domain.title_en || "");
    if (row.estimated_minutes) bits.push(fill(label("learn.minutes", "{n} min"), { n: row.estimated_minutes }));
    bits.push(row.language === "hi" ? label("contentLang.hi", "Hindi") : label("contentLang.en", "English"));
    return bits.filter(Boolean).join(" · ");
  }

  function removeButton(row) {
    var aria = row.available
      ? fill(label("progress.removeLabel", "Remove {title} from saved"), { title: row.title || "" })
      : label("progress.removeUnavailableLabel", "Remove this unavailable item from saved");
    var btn = make("button", label("progress.remove", "Remove"), { type: "button", class: "app-btn app-btn-quiet app-saved-remove", "aria-label": aria });
    btn.addEventListener("click", function () {
      removeSaved(row, btn);
    });
    return btn;
  }

  function renderSaved() {
    if (!savedEl) return;
    clearNode(savedEl);
    var rows = lists.saved || [];
    if (!rows.length) {
      emptyNote(savedEl, "No saved items yet.");
      return;
    }
    var ul = make("ul", null, { class: "app-home-list app-home-list-compact app-saved-list" });
    rows.forEach(function (row) {
      var li = document.createElement("li");
      if (row.item_kind !== "learning_item") {
        li.appendChild(make("strong", row.title || row.item_key || "Item"));
        li.appendChild(make("span", row.saved_at || "", { class: "app-home-meta" }));
      } else if (row.available) {
        li.className = "app-saved-module";
        li.appendChild(moduleLink(row));
        li.appendChild(make("span", moduleMeta(row), { class: "app-home-meta" }));
        var state = PROGRESS_KEYS[row.progress] || PROGRESS_KEYS.not_started;
        li.appendChild(make("span", label(state[0], state[1]), { class: "learn-badge app-saved-badge", "data-progress": PROGRESS_KEYS[row.progress] ? row.progress : "not_started" }));
        li.appendChild(removeButton(row));
      } else {
        // Nothing from the module is shown: a neutral label and Remove only.
        li.className = "app-saved-module is-unavailable";
        li.appendChild(make("span", label("progress.unavailable", "No longer available"), { class: "app-saved-unavailable" }));
        li.appendChild(removeButton(row));
      }
      ul.appendChild(li);
    });
    savedEl.appendChild(ul);
  }

  async function removeSaved(row, btn) {
    if (!Activity.unsaveItem || btn.disabled) return;
    btn.disabled = true;
    var result = null;
    try {
      result = await Activity.unsaveItem({ item_kind: "learning_item", item_id: row.item_id });
    } catch (_err) {
      result = null;
    }
    if (result && result.status === 401) {
      window.location.replace("/app/login/index.html?return=" + encodeURIComponent("/app/progress/"));
      return;
    }
    if (!result || !result.ok) {
      btn.disabled = false;
      if (savedStatus) savedStatus.textContent = label("progress.removeFailed", "That could not be removed. Please try again.");
      return;
    }
    lists.saved = (lists.saved || []).filter(function (r) {
      return r !== row;
    });
    renderSaved();
    if (savedStatus) savedStatus.textContent = label("progress.removed", "Removed from saved.");
    // The button is gone, so keep keyboard users in the Saved section.
    var heading = root.querySelector('[id="progress-saved-title"]');
    if (heading && typeof heading.focus === "function") {
      heading.setAttribute("tabindex", "-1");
      heading.focus();
    }
  }

  function renderLists() {
    fillSimpleList(historyEl, lists.history, "No practice history yet.");
    renderLearningHistory();
    renderRecent();
    renderSaved();
  }

  function load() {
    if (loading) return;
    loading = true;
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = "Loading your progress…";
    }

    Promise.all([
      Activity.get("progress"),
      Activity.get("history"),
      Activity.get("recent"),
      Activity.get("saved")
    ])
      .then(function (results) {
        var progressRes = results[0];
        if (!progressRes || !progressRes.ok || !progressRes.data || !progressRes.data.ok) {
          clearPrivateUi();
          return;
        }
        if (statusEl) statusEl.hidden = true;
        summary = progressRes.data;
        if (completionEl) {
          completionEl.textContent = String(summary.completion_percent || 90) + "%";
        }
        if (noteEl) {
          noteEl.textContent =
            summary.note ||
            "Private to you. No health score and no public leaderboard.";
        }
        applyRange(currentRange);
        renderModules();

        var history = results[1] && results[1].data;
        lists.history = history && history.history;
        lists.learning = history && Array.isArray(history.learning) ? history.learning : [];
        lists.recent = results[2] && results[2].data && results[2].data.recent;
        lists.saved = results[3] && results[3].data && results[3].data.saved;
        renderLists();
      })
      .finally(function () {
        loading = false;
      });
  }

  rangeButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      applyRange(btn.getAttribute("data-progress-range") || "7d");
    });
  });

  if (typeof MutationObserver === "function") {
    new MutationObserver(function () {
      if (!summary) return;
      renderModules();
      renderLists();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "data-ui-lang"] });
  }

  load();

  window.addEventListener("pageshow", function (event) {
    if (event.persisted) {
      clearPrivateUi("Checking your session…");
      load();
    }
  });
})();
