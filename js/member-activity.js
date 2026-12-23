/**
 * Client helper for /api/member/activity.
 * Dedupe keys live in sessionStorage so a refresh never double-counts.
 * Never stores health scores or private notification bodies.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CSLMemberActivity = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var SESSION_KEY = "csl_activity_session";

  function sessionId() {
    try {
      var existing = sessionStorage.getItem(SESSION_KEY);
      if (existing) return existing;
      var id =
        "s_" +
        Math.random().toString(36).slice(2) +
        Date.now().toString(36);
      sessionStorage.setItem(SESSION_KEY, id);
      return id;
    } catch (e) {
      return "s_anon";
    }
  }

  function dayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function dedupe(eventType, subjectKey) {
    return (
      eventType +
      ":" +
      String(subjectKey || "none") +
      ":" +
      sessionId() +
      ":" +
      dayKey()
    );
  }

  function Auth() {
    var g = typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : null;
    return g && g.CSLAuthApi ? g.CSLAuthApi : null;
  }

  async function post(payload, opts) {
    var api = Auth();
    if (!api || !api.postMemberActivity) {
      return { ok: false, status: 0, data: { ok: false, error: "unavailable" } };
    }
    return api.postMemberActivity(payload, opts);
  }

  async function get(view, params) {
    var api = Auth();
    if (!api || !api.getMemberActivity) {
      return { ok: false, status: 0, data: { ok: false, error: "unavailable" } };
    }
    return api.getMemberActivity(view, params || {});
  }

  function recordEvent(eventType, fields) {
    var body = Object.assign({}, fields || {}, {
      action: "event",
      event_type: eventType,
      session_id: sessionId(),
      dedupe_key:
        (fields && fields.dedupe_key) ||
        dedupe(eventType, fields && (fields.subject_key || fields.item_key))
    });
    return post(body);
  }

  function savePosition(fields, opts) {
    return post(
      Object.assign({}, fields || {}, {
        action: "position",
        session_id: sessionId()
      }),
      opts
    );
  }

  function saveItem(fields) {
    return post(Object.assign({}, fields || {}, { action: "save" }));
  }

  function unsaveItem(fields) {
    return post(Object.assign({}, fields || {}, { action: "unsave" }));
  }

  function restart(fields) {
    return post(Object.assign({}, fields || {}, { action: "restart" }));
  }

  function markViewed(fields) {
    return post(Object.assign({}, fields || {}, { action: "view" }));
  }

  /** Module page: opened (once per module), mark completed, mark not completed. */
  function openModule(slug) {
    return post({ action: "module_open", item_key: slug });
  }

  function completeModule(slug) {
    return post({ action: "module_complete", item_key: slug });
  }

  function uncompleteModule(slug) {
    return post({ action: "module_uncomplete", item_key: slug });
  }

  /** Module page: a related practice was opened. keepalive so leaving the page does not cancel it. */
  function relatedPracticeOpen(moduleSlug, practiceSlug) {
    return post(
      { action: "module_practice_open", item_key: moduleSlug, practice_key: practiceSlug },
      { keepalive: true }
    );
  }

  return {
    sessionId: sessionId,
    dedupe: dedupe,
    recordEvent: recordEvent,
    savePosition: savePosition,
    saveItem: saveItem,
    unsaveItem: unsaveItem,
    restart: restart,
    markViewed: markViewed,
    openModule: openModule,
    completeModule: completeModule,
    uncompleteModule: uncompleteModule,
    relatedPracticeOpen: relatedPracticeOpen,
    get: get
  };
});
