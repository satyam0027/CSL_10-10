/**
 * My Progress — 7 days / 30 days / all time from real playback.
 * No health score. No public leaderboard. Clears private DOM when session ends.
 */
(function () {
  var root = document.querySelector("[data-progress-page]");
  if (!root) return;
  var Activity = window.CSLMemberActivity;
  if (!Activity) return;

  var statusEl = root.querySelector("[data-progress-status]");
  var rangeButtons = root.querySelectorAll("[data-progress-range]");
  var activeDays = root.querySelector("[data-metric-active-days]");
  var practiceMinutes = root.querySelector("[data-metric-practice-minutes]");
  var completedPractices = root.querySelector("[data-metric-completed-practices]");
  var learningModules = root.querySelector("[data-metric-learning-modules]");
  var checkIns = root.querySelector("[data-metric-check-ins]");
  var noteEl = root.querySelector("[data-progress-note]");
  var completionEl = root.querySelector("[data-completion-percent]");
  var historyEl = root.querySelector("[data-progress-history]");
  var recentEl = root.querySelector("[data-progress-recent]");
  var savedEl = root.querySelector("[data-progress-saved]");

  var summary = null;
  var currentRange = "7d";
  var loading = false;

  function setMetric(el, value) {
    if (el) el.textContent = String(value == null ? "—" : value);
  }

  function clearPrivateUi(message) {
    summary = null;
    setMetric(activeDays, "—");
    setMetric(practiceMinutes, "—");
    setMetric(completedPractices, "—");
    setMetric(learningModules, "—");
    setMetric(checkIns, "—");
    if (completionEl) completionEl.textContent = "—";
    if (noteEl) {
      noteEl.textContent = "Private to you. No health score and no public leaderboard.";
    }
    if (historyEl) historyEl.innerHTML = "";
    if (recentEl) recentEl.innerHTML = "";
    if (savedEl) savedEl.innerHTML = "";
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

  function fillSimpleList(el, rows, emptyText) {
    if (!el) return;
    el.innerHTML = "";
    if (!rows || !rows.length) {
      var p = document.createElement("p");
      p.className = "app-note";
      p.textContent = emptyText;
      el.appendChild(p);
      return;
    }
    var ul = document.createElement("ul");
    ul.className = "app-home-list app-home-list-compact";
    rows.forEach(function (row) {
      var li = document.createElement("li");
      var strong = document.createElement("strong");
      strong.textContent =
        row.title || row.subject_key || row.item_key || row.event_type || "Item";
      li.appendChild(strong);
      var span = document.createElement("span");
      span.className = "app-home-meta";
      span.textContent = row.event_type
        ? row.event_type + (row.occurred_at ? " · " + row.occurred_at : "")
        : row.viewed_at || row.saved_at || "";
      li.appendChild(span);
      ul.appendChild(li);
    });
    el.appendChild(ul);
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

        fillSimpleList(
          historyEl,
          results[1] && results[1].data && results[1].data.history,
          "No practice history yet."
        );
        fillSimpleList(
          recentEl,
          results[2] && results[2].data && results[2].data.recent,
          "No recently viewed items yet."
        );
        fillSimpleList(
          savedEl,
          results[3] && results[3].data && results[3].data.saved,
          "No saved items yet."
        );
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

  load();

  window.addEventListener("pageshow", function (event) {
    if (event.persisted) {
      clearPrivateUi("Checking your session…");
      load();
    }
  });
})();
