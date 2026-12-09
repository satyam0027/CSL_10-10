/**
 * Public practice pages: no login to view. Registration only when Save / history /
 * resume / full library is attempted. Returns via Part 02 allow-list.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthReturn, root && root.CSLAuthApi, root && root.CSLContentCatalog);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLPracticeGate = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthReturn, AuthApi, Catalog) {
  var CTA_TITLE = "Make this space your own.";
  var CTA_COPY =
    "Save your favourite practices and join the full library.";
  var CTA_BUTTON = "Create Your Free Account";
  var CTA_NOTE = "No payment required.";

  var FEATURE_MAP = {
    save: "feature:save_practice",
    history: "feature:practice_history",
    resume: "feature:resume_practice",
    library: "library:full"
  };

  function currentPracticePath() {
    if (typeof window === "undefined" || !window.location) return "/practices/";
    var path = window.location.pathname || "/practices/";
    if (path.charAt(path.length - 1) !== "/" && path.indexOf(".html") === -1) path += "/";
    return path;
  }

  function registerHref() {
    var returnPath = currentPracticePath();
    var href = "/register/";
    if (AuthReturn && AuthReturn.withReturnParam) {
      return AuthReturn.withReturnParam(href, returnPath);
    }
    return href + "?return=" + encodeURIComponent(returnPath);
  }

  function ensurePanel(root) {
    var existing = root.querySelector("[data-practice-gate]");
    if (existing) return existing;
    var panel = document.createElement("aside");
    panel.className = "practice-gate";
    panel.setAttribute("data-practice-gate", "");
    panel.setAttribute("hidden", "");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", "practice-gate-title");
    panel.innerHTML =
      '<div class="practice-gate-card">' +
      '<h2 id="practice-gate-title"></h2>' +
      '<p data-practice-gate-copy></p>' +
      '<div class="practice-gate-actions">' +
      '<a class="btn btn-primary" data-practice-gate-register href="/register/"></a>' +
      '<button type="button" class="btn btn-secondary" data-practice-gate-dismiss>Not now</button>' +
      "</div>" +
      '<p class="practice-gate-note" data-practice-gate-note></p>' +
      "</div>";
    root.appendChild(panel);
    panel.querySelector("[data-practice-gate-dismiss]").addEventListener("click", function () {
      hidePanel(panel);
    });
    return panel;
  }

  function showPanel(panel) {
    panel.hidden = false;
    var title = panel.querySelector("#practice-gate-title");
    var copy = panel.querySelector("[data-practice-gate-copy]");
    var note = panel.querySelector("[data-practice-gate-note]");
    var link = panel.querySelector("[data-practice-gate-register]");
    if (title) title.textContent = CTA_TITLE;
    if (copy) copy.textContent = CTA_COPY;
    if (note) note.textContent = CTA_NOTE;
    if (link) {
      link.textContent = CTA_BUTTON;
      link.setAttribute("href", registerHref());
    }
    link.focus();
  }

  function hidePanel(panel) {
    panel.hidden = true;
  }

  async function checkFeature(featureId) {
    if (!AuthApi || !AuthApi.ensureCsrf) {
      return { allowed: false, reason: "registration_required" };
    }
    try {
      var response = await fetch("/api/content/access?id=" + encodeURIComponent(featureId), {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" }
      });
      var data = await response.json().catch(function () {
        return {};
      });
      if (data && data.access) return data.access;
    } catch (e) {
      /* fall through */
    }
    return { allowed: false, reason: "registration_required" };
  }

  function mount(root) {
    if (!root || root.getAttribute("data-practice-gate-mounted") === "1") return;
    root.setAttribute("data-practice-gate-mounted", "1");
    var panel = ensurePanel(root);

    // Never auto-open on first visit.
    hidePanel(panel);

    root.querySelectorAll("[data-practice-action]").forEach(function (btn) {
      btn.addEventListener("click", function (event) {
        var action = btn.getAttribute("data-practice-action");
        var featureId = FEATURE_MAP[action];
        if (!featureId) return;
        event.preventDefault();
        checkFeature(featureId).then(function (decision) {
          if (decision && decision.allowed) {
            // Feature shells arrive later; keep honest Coming Soon messaging.
            var status = root.querySelector("[data-practice-action-status]");
            if (status) {
              status.textContent = "This member feature is coming soon.";
              status.hidden = false;
            }
            return;
          }
          showPanel(panel);
        });
      });
    });

    // Enhance any auth links with current practice return path.
    if (AuthReturn && AuthReturn.enhanceAuthLinks) {
      AuthReturn.enhanceAuthLinks(root, currentPracticePath());
    }
  }

  function mountAll(scope) {
    var doc = scope || (typeof document !== "undefined" ? document : null);
    if (!doc) return;
    doc.querySelectorAll("[data-practice-page]").forEach(mount);
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        mountAll(document);
      });
    } else {
      mountAll(document);
    }
  }

  return {
    mount: mount,
    mountAll: mountAll,
    registerHref: registerHref,
    FEATURE_MAP: FEATURE_MAP,
    CTA_TITLE: CTA_TITLE,
    CTA_COPY: CTA_COPY,
    CTA_BUTTON: CTA_BUTTON,
    CTA_NOTE: CTA_NOTE,
    Catalog: Catalog || null
  };
});
