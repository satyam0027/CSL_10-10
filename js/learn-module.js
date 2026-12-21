/**
 * Learning module page placeholder. The full module page is built in the next step.
 * Shows only the requested slug, as text. No request is made for module content.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CSLLearnModule = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  /** Returns the ?m= slug when it looks like a slug, otherwise an empty string. */
  function slugFromSearch(search) {
    var raw = "";
    try {
      raw = new URLSearchParams(String(search || "")).get("m") || "";
    } catch (_err) {
      raw = "";
    }
    raw = raw.trim().toLowerCase();
    return raw.length <= 120 && SLUG_RE.test(raw) ? raw : "";
  }

  function bindUi() {
    var node = document.querySelector("[data-learn-module-slug]");
    if (!node) return;
    node.textContent = slugFromSearch(window.location.search) || "—";
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bindUi);
    } else {
      bindUi();
    }
  }

  return { slugFromSearch: slugFromSearch };
});
