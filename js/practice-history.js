/**
 * Member practice history. Renders allow-listed fields with textContent.
 * Filter chips stay in the browser. No search text is sent.
 */
(function () {
  var root = document.querySelector("[data-practice-history]");
  if (!root) return;

  var Activity = window.CSLMemberActivity;
  var statusEl = root.querySelector("[data-history-status]");
  var listEl = root.querySelector("[data-history-list]");
  var emptyEl = root.querySelector("[data-history-empty]");
  var emptyCopy = root.querySelector("[data-history-empty-copy]");
  var errorEl = root.querySelector("[data-history-error]");
  var retryBtn = root.querySelector("[data-history-retry]");
  var filterButtons = root.querySelectorAll("[data-history-filter]");

  var items = [];
  var filter = "all";
  var loading = false;

  function t(key, fallback) {
    var i18n = window.CSLAppI18n;
    if (i18n && typeof i18n.t === "function") {
      var value = i18n.t(key);
      if (value) return value;
    }
    return fallback;
  }

  function formatDate(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric"
      });
    } catch (_err) {
      return "";
    }
  }

  function safePlayerHref(item) {
    var slug = String((item && item.slug) || "").trim();
    if (!item || !item.available || !slug) return "";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug) || slug.length > 80) return "";
    return "/app/practices/player/?slug=" + encodeURIComponent(slug);
  }

  function matchesFilter(item) {
    if (filter === "in_progress") return !item.completed && Number(item.progress_percent) > 0;
    if (filter === "completed") return !!item.completed;
    if (filter === "saved") return !!item.saved;
    return true;
  }

  function emptyText() {
    if (filter === "in_progress") {
      return t("practiceHistory.emptyInProgress", "No practices in progress.");
    }
    if (filter === "completed") {
      return t("practiceHistory.emptyCompleted", "No completed practices yet.");
    }
    if (filter === "saved") {
      return t("practiceHistory.emptySaved", "No saved practices yet.");
    }
    return t(
      "practiceHistory.emptyAll",
      "No practice history yet. Start a practice and it will appear here."
    );
  }

  function setHidden(el, hidden) {
    if (el) el.hidden = !!hidden;
  }

  function render() {
    if (!listEl) return;
    while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
    var visible = items.filter(matchesFilter);
    if (!visible.length) {
      setHidden(listEl, true);
      setHidden(emptyEl, false);
      if (emptyCopy) emptyCopy.textContent = emptyText();
      return;
    }
    setHidden(emptyEl, true);
    setHidden(listEl, false);
    visible.forEach(function (item) {
      var li = document.createElement("li");
      li.className = "app-history-card";

      var title = document.createElement("h2");
      title.className = "app-history-title";
      title.textContent = item.available
        ? item.title || ""
        : t("practiceHistory.unavailable", "No longer available");
      li.appendChild(title);

      var meta = document.createElement("p");
      meta.className = "app-history-meta";
      var bits = [];
      if (item.duration_label) bits.push(item.duration_label);
      if (item.last_listened_at) {
        bits.push(
          t("practiceHistory.lastListened", "Last listened") + " " + formatDate(item.last_listened_at)
        );
      }
      meta.textContent = bits.join(" · ");
      li.appendChild(meta);

      var bar = document.createElement("div");
      bar.className = "app-history-progress";
      bar.setAttribute("role", "progressbar");
      var pct = Math.max(0, Math.min(100, Number(item.progress_percent) || 0));
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", "100");
      bar.setAttribute("aria-valuenow", String(pct));
      bar.setAttribute(
        "aria-label",
        t("practiceHistory.progressLabel", "Progress") + " " + pct + "%"
      );
      var fill = document.createElement("i");
      fill.style.width = pct + "%";
      bar.appendChild(fill);
      li.appendChild(bar);

      if (item.completed) {
        var badge = document.createElement("p");
        badge.className = "app-history-badge";
        var done = t("practiceHistory.completed", "Completed");
        var when = formatDate(item.completed_at);
        badge.textContent = when ? done + " · " + when : done;
        li.appendChild(badge);
      }

      var href = item.available ? safePlayerHref(item) : "";
      if (href) {
        var link = document.createElement("a");
        link.className = "app-btn";
        link.href = href;
        link.textContent = t("practices.continue", "Continue");
        li.appendChild(link);
      }

      listEl.appendChild(li);
    });
  }

  function setFilter(next) {
    filter = next || "all";
    filterButtons.forEach(function (btn) {
      var on = btn.getAttribute("data-history-filter") === filter;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    render();
  }

  function showError() {
    setHidden(listEl, true);
    setHidden(emptyEl, true);
    setHidden(errorEl, false);
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = t(
        "practiceHistory.loadError",
        "Your practice history could not load."
      );
    }
  }

  function load() {
    if (loading) return;
    if (!Activity) {
      showError();
      return;
    }
    loading = true;
    setHidden(errorEl, true);
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = t("practiceHistory.loading", "Loading your practice history…");
    }
    Activity.get("practice-history")
      .then(function (res) {
        loading = false;
        if (!res || !res.ok || !res.data || !res.data.ok) {
          showError();
          return;
        }
        items = Array.isArray(res.data.items) ? res.data.items : [];
        if (statusEl) statusEl.hidden = true;
        render();
      })
      .catch(function () {
        loading = false;
        showError();
      });
  }

  filterButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      setFilter(btn.getAttribute("data-history-filter"));
    });
  });
  if (retryBtn) retryBtn.addEventListener("click", load);
  load();
})();
