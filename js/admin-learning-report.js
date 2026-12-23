/**
 * Protected /app/admin/learning-report/ monthly learning report (Part 7 Step 10).
 * The server checks module:review before reading anything; a 403 shows an
 * in-page message here. The report holds aggregate counts only, never a person.
 * Every value from the server is written with textContent; innerHTML is never used.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAdminLearningReport = api;
    if (root.document && root.document.readyState !== "loading") {
      api.mount(root.document);
    } else if (root.document) {
      root.document.addEventListener("DOMContentLoaded", function () {
        api.mount(root.document);
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthApi) {
  var GATE_MESSAGE = "Sign in with a staff account that has the module review permission. Staff accounts need MFA.";
  var MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];
  var TILES = [
    ["published_modules", "Published modules (now)"],
    ["active_learners", "Active learners"],
    ["modules_started", "Modules started"],
    ["modules_completed", "Modules completed"],
    ["estimated_learning_minutes", "Estimated learning minutes (ESTIMATED)"],
    ["saved_modules", "Saved modules"],
    ["returning_learners", "Returning learners"],
    ["practice_referrals", "Practice referrals"]
  ];
  var BREAKDOWNS = ["by_domain", "by_language", "by_knowledge_type", "by_pathway"];
  var BREAKDOWN_COLUMNS = [
    ["label", ""],
    ["start_count", "Started"],
    ["complete_count", "Completed"],
    ["saved_count", "Saved"],
    ["resume_count", "Resumed"],
    ["practice_open_count", "Practice referrals"],
    ["estimated_learning_minutes", "Estimated minutes"]
  ];
  var BREAKDOWN_FIRST = {
    by_domain: "Knowledge domain",
    by_language: "Language",
    by_knowledge_type: "Knowledge type",
    by_pathway: "Pathway"
  };
  var TOPS = ["top_by_starts", "top_by_completions"];

  function $(scope, sel) {
    return scope ? scope.querySelector(sel) : null;
  }

  function setText(el, value) {
    if (el) el.textContent = value == null ? "" : String(value);
  }

  function show(el, on) {
    if (el) el.hidden = !on;
  }

  function clear(el) {
    if (el) el.textContent = "";
  }

  function make(doc, tag, text, className) {
    var el = doc.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = String(text);
    return el;
  }

  function bodyOf(res) {
    return (res && res.data) || {};
  }

  function okResult(res) {
    return !!(res && res.ok && bodyOf(res).ok);
  }

  function messageOf(res, fallback) {
    var body = bodyOf(res);
    return body.message || body.error || fallback;
  }

  function count(value) {
    var n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  /** "2026-12" -> "December 2026". */
  function monthLabel(month) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(month || ""));
    if (!m) return String(month || "");
    var idx = Number(m[2]) - 1;
    return (MONTH_NAMES[idx] || m[2]) + " " + m[1];
  }

  /** The current UTC month, then the 11 before it (the server sends the same list). */
  function lastMonths(nowMs) {
    var base = new Date(nowMs == null ? Date.now() : nowMs);
    var out = [];
    for (var i = 0; i < 12; i += 1) {
      var d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - i, 1));
      out.push(d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0"));
    }
    return out;
  }

  function percent(rate) {
    if (rate == null || !Number.isFinite(Number(rate))) return "not available (no modules started)";
    return Math.round(Number(rate) * 1000) / 10 + "%";
  }

  function mount(doc) {
    var root = doc.querySelector("[data-admin-learning-report]");
    if (!root || !AuthApi) return null;
    var state = { month: "", busy: false, pendingSecret: null };
    var status = $(root, "[data-admin-status]");
    var monthSelect = $(root, "[data-report-month]");

    function toGate(message) {
      show($(root, "[data-admin-console]"), false);
      show($(root, "[data-admin-mfa]"), false);
      show($(root, "[data-forbidden]"), false);
      show($(root, "[data-admin-gate]"), true);
      setText($(root, "[data-admin-gate-msg]"), message);
    }

    function toForbidden() {
      show($(root, "[data-admin-console]"), false);
      show($(root, "[data-admin-gate]"), false);
      show($(root, "[data-admin-mfa]"), false);
      show($(root, "[data-forbidden]"), true);
    }

    function authFailure(res) {
      if (!res) return false;
      var error = bodyOf(res).error || res.error;
      if (res.status === 401) {
        toGate("Your session has ended. " + GATE_MESSAGE);
        return true;
      }
      if (res.status === 403 && error === "mfa_required") {
        toGate("MFA is required. " + GATE_MESSAGE);
        return true;
      }
      if (res.status === 403) {
        toForbidden();
        return true;
      }
      return false;
    }

    function fillMonths(months, selected) {
      if (!monthSelect) return;
      clear(monthSelect);
      (months || []).forEach(function (month) {
        var opt = make(doc, "option", monthLabel(month));
        opt.value = month;
        if (month === selected) opt.selected = true;
        monthSelect.appendChild(opt);
      });
      monthSelect.value = selected;
    }

    function renderTiles(data) {
      var list = $(root, "[data-report-tiles]");
      clear(list);
      var tiles = data.tiles || {};
      TILES.forEach(function (pair) {
        var li = make(doc, "li", null, "admin-report-tile");
        li.appendChild(make(doc, "span", pair[1], "admin-report-tile-label"));
        li.appendChild(make(doc, "span", count(tiles[pair[0]]), "admin-report-tile-value"));
        if (list) list.appendChild(li);
      });
      var repeat = data.repeat_learning || {};
      var lines = [
        "Completion rate (completed / started): " + percent(data.completion_rate) + ".",
        "Repeat learning: " + count(repeat.resume_count) + " module resumes by " + count(repeat.repeat_learners) + " learners."
      ];
      if (count(data.completed_without_minutes) > 0) {
        lines.push(count(data.completed_without_minutes) + " completions are for modules with no estimated minutes and add nothing to the estimate.");
      }
      setText($(root, "[data-report-rates]"), lines.join(" "));
    }

    function renderBreakdown(key, rows) {
      var body = $(root, '[data-breakdown="' + key + '"]');
      clear(body);
      var list = Array.isArray(rows) ? rows : [];
      list.forEach(function (row) {
        var tr = make(doc, "tr");
        BREAKDOWN_COLUMNS.forEach(function (col) {
          var value = col[0] === "label" ? row.label : count(row[col[0]]);
          var td = make(doc, "td", value);
          td.setAttribute("data-label", col[0] === "label" ? BREAKDOWN_FIRST[key] : col[1]);
          tr.appendChild(td);
        });
        if (body) body.appendChild(tr);
      });
      show($(root, '[data-report-section="' + key + '"]'), list.length > 0);
    }

    function renderTop(key, rows) {
      var body = $(root, '[data-top="' + key + '"]');
      clear(body);
      var list = Array.isArray(rows) ? rows : [];
      list.forEach(function (row) {
        var tr = make(doc, "tr");
        [
          ["Code", row.module_code || row.module_slug || ""],
          ["Title", row.module_title || ""],
          ["Started", count(row.start_count)],
          ["Completed", count(row.complete_count)]
        ].forEach(function (pair) {
          var td = make(doc, "td", pair[1]);
          td.setAttribute("data-label", pair[0]);
          tr.appendChild(td);
        });
        if (body) body.appendChild(tr);
      });
      show($(root, '[data-report-section="' + key + '"]'), list.length > 0);
    }

    function render(data) {
      fillMonths(data.months && data.months.length ? data.months : lastMonths(), data.month);
      state.month = data.month;
      if (data.note) setText($(root, "[data-report-note]"), data.note);
      renderTiles(data);
      BREAKDOWNS.forEach(function (key) {
        renderBreakdown(key, data[key]);
      });
      TOPS.forEach(function (key) {
        renderTop(key, data[key]);
      });
      var tiles = data.tiles || {};
      var any =
        count(tiles.modules_started) + count(tiles.modules_completed) + count(tiles.saved_modules) +
        count(tiles.practice_referrals) + count((data.repeat_learning || {}).resume_count) > 0;
      show($(root, "[data-report-empty]"), !any);
    }

    async function loadReport(month) {
      if (!AuthApi.adminLearningReportGet) return;
      setText(status, "Loading the report…");
      var res = await AuthApi.adminLearningReportGet(month || "");
      if (authFailure(res)) return;
      if (!okResult(res)) {
        setText(status, messageOf(res, "The report could not be loaded. Try again."));
        return;
      }
      setText(status, "Showing " + monthLabel(bodyOf(res).month) + ".");
      render(bodyOf(res));
    }

    async function downloadCsv() {
      if (state.busy || !AuthApi.adminLearningReportCsv) return;
      state.busy = true;
      var btn = $(root, "[data-report-csv]");
      if (btn) btn.disabled = true;
      var result = await AuthApi.adminLearningReportCsv(state.month || (monthSelect && monthSelect.value) || "");
      state.busy = false;
      if (btn) btn.disabled = false;
      if (authFailure(result)) return;
      setText(status, result && result.ok ? "CSV downloaded." : (result && result.message) || "CSV download failed.");
    }

    async function boot() {
      var gate = $(root, "[data-admin-gate]");
      var mfaBox = $(root, "[data-admin-mfa]");
      var consoleEl = $(root, "[data-admin-console]");
      var mfaStatus = $(root, "[data-admin-mfa-status]");

      var me = await AuthApi.getMe();
      var data = (me && me.data) || {};
      if (!me || !me.ok || !data.signed_in) {
        show(gate, true);
        show(mfaBox, false);
        show(consoleEl, false);
        return;
      }
      if (data.mfa_required && !data.mfa_verified) {
        show(gate, false);
        show(mfaBox, true);
        show(consoleEl, false);
        setText(
          mfaStatus,
          data.mfa_enrolled ? "Enter a 6-digit authenticator code." : "Enroll an authenticator app, then confirm with a code."
        );
        return;
      }
      show(gate, false);
      show(mfaBox, false);
      show(consoleEl, true);
      fillMonths(lastMonths(), lastMonths()[0]);
      await loadReport("");
    }

    var enrollBtn = $(root, "[data-admin-mfa-enroll]");
    if (enrollBtn) {
      enrollBtn.addEventListener("click", async function () {
        var start = await AuthApi.mfaEnrollStart();
        var mfaStatus = $(root, "[data-admin-mfa-status]");
        var otpauth = $(root, "[data-admin-otpauth]");
        if (!start.ok) {
          setText(mfaStatus, start.message || start.error || "Enrollment failed.");
          return;
        }
        state.pendingSecret = start.secret;
        show(otpauth, true);
        setText(otpauth, start.otpauth_url || start.secret);
        setText(mfaStatus, "Scan the otpauth URL in your authenticator, then confirm below.");
      });
    }

    var verifyForm = $(root, "[data-admin-mfa-verify-form]");
    if (verifyForm) {
      verifyForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var input = verifyForm.querySelector('[name="code"]');
        var code = input ? String(input.value || "") : "";
        var mfaStatus = $(root, "[data-admin-mfa-status]");
        var result = state.pendingSecret
          ? await AuthApi.mfaEnrollConfirm({ secret: state.pendingSecret, code: code })
          : await AuthApi.mfaVerify({ code: code });
        if (!result.ok) {
          setText(mfaStatus, result.message || result.error || "Invalid code.");
          return;
        }
        state.pendingSecret = null;
        await boot();
      });
    }

    if (monthSelect) {
      monthSelect.addEventListener("change", function () {
        loadReport(monthSelect.value);
      });
    }

    var csvBtn = $(root, "[data-report-csv]");
    if (csvBtn) csvBtn.addEventListener("click", downloadCsv);

    var ready = boot();
    return { ready: ready, loadReport: loadReport, state: state };
  }

  return {
    mount: mount,
    monthLabel: monthLabel,
    lastMonths: lastMonths,
    percent: percent,
    TILES: TILES
  };
});
