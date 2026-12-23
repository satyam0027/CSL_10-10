/**
 * Protected /app/admin/ip/ IP register console (Part 7 Step 9).
 * The server checks ip:manage before reading anything; a 403 shows an in-page
 * message here. Asset codes come from the server and are never typed or edited.
 * Every value from the server is written with textContent; innerHTML is never used.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAdminIp = api;
    if (root.document && root.document.readyState !== "loading") {
      api.mount(root.document);
    } else if (root.document) {
      root.document.addEventListener("DOMContentLoaded", function () {
        api.mount(root.document);
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthApi) {
  var TYPE_LABELS = {
    trademark: "Trademark",
    copyright: "Copyright",
    framework: "Framework",
    brand_name: "Brand name",
    content_work: "Content work",
    software: "Software",
    trade_secret: "Trade secret",
    other: "Other"
  };
  var STATUS_LABELS = {
    claimed: "Claimed",
    application_filed: "Application filed",
    registered: "Registered",
    lapsed: "Lapsed"
  };
  var PUBLICATION_LABELS = {
    draft: "Draft",
    in_review: "In review",
    published: "Published",
    unpublished: "Unpublished",
    archived: "Archived"
  };
  var FIELDS = ["title", "asset_type", "status", "owner", "reference_number", "notes"];
  var GATE_MESSAGE = "Sign in with a staff account that has the IP register permission. Staff accounts need MFA.";

  function $(scope, sel) {
    return scope ? scope.querySelector(sel) : null;
  }

  function $$(scope, sel) {
    return scope ? Array.prototype.slice.call(scope.querySelectorAll(sel)) : [];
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

  function shortDate(value) {
    return value ? String(value).slice(0, 16).replace("T", " ") : "—";
  }

  function field(form, name) {
    return form ? form.querySelector('[name="' + name + '"]') : null;
  }

  function valueOf(form, name) {
    var el = field(form, name);
    return el ? String(el.value == null ? "" : el.value) : "";
  }

  function setField(form, name, value) {
    var el = field(form, name);
    if (el) el.value = value == null ? "" : String(value);
  }

  function typeLabel(value) {
    return TYPE_LABELS[value] || String(value || "—");
  }

  function statusLabel(value) {
    return STATUS_LABELS[value] || String(value || "—");
  }

  /** The fields sent to the server; only the allow-listed names, nothing else. */
  function collectFields(form) {
    var out = {};
    FIELDS.forEach(function (name) {
      out[name] = valueOf(form, name);
    });
    out.title = out.title.trim();
    return out;
  }

  function mount(doc) {
    var root = doc.querySelector("[data-admin-ip]");
    if (!root || !AuthApi) return null;
    var state = {
      asset: null,
      options: { modules: [], practices: [] },
      optionsLoaded: false,
      busy: false,
      pendingSecret: null
    };

    var status = $(root, "[data-admin-status]");
    var form = $(root, "[data-asset-form]");
    var filterArchived = $(root, "[data-filter-archived]");
    var editMessageEl = $(root, "[data-edit-message]");

    function say(text) {
      setText(status, text);
    }

    function editMessage(text) {
      setText(editMessageEl, text);
    }

    function showView(name) {
      show($(root, "[data-list-view]"), name === "list");
      show($(root, "[data-edit-view]"), name === "edit");
    }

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

    // ---- list ----

    function renderRows(rows) {
      var tbody = $(root, "[data-asset-rows]");
      clear(tbody);
      show($(root, "[data-empty]"), !rows.length);
      rows.forEach(function (a) {
        var tr = doc.createElement("tr");
        tr.setAttribute("data-asset-row", a.id);
        [
          ["Code", a.asset_code],
          ["Name", a.title + (a.archived ? " (archived)" : "")],
          ["Type", typeLabel(a.asset_type)],
          ["Status", statusLabel(a.status)],
          ["Owner", a.owner || "—"],
          ["Reference", a.reference_number || "—"],
          ["Links", (Number(a.module_count) || 0) + " modules, " + (Number(a.practice_count) || 0) + " practices"],
          ["Updated", shortDate(a.updated_at)]
        ].forEach(function (cell) {
          var td = make(doc, "td", cell[1]);
          td.setAttribute("data-label", cell[0]);
          tr.appendChild(td);
        });
        var actions = make(doc, "td", null, "admin-row-actions");
        actions.setAttribute("data-label", "Actions");
        var edit = make(doc, "button", "Open", "app-btn app-btn-quiet");
        edit.type = "button";
        edit.setAttribute("aria-label", "Open " + a.asset_code);
        edit.addEventListener("click", function () {
          openAsset(a.id);
        });
        actions.appendChild(edit);
        tr.appendChild(actions);
        tbody.appendChild(tr);
      });
    }

    async function loadList() {
      say("Loading the register…");
      var res = await AuthApi.adminIpGet({ archived: filterArchived ? filterArchived.value : "exclude" });
      if (!okResult(res)) {
        if (authFailure(res)) return false;
        say(messageOf(res, "The register could not load. Try again."));
        return false;
      }
      renderRows(bodyOf(res).assets || []);
      say("");
      return true;
    }

    async function exportCsv() {
      if (state.busy) return;
      state.busy = true;
      say("Preparing the CSV…");
      var result = await AuthApi.adminIpCsv(filterArchived ? filterArchived.value : "exclude");
      state.busy = false;
      if (!result || !result.ok) {
        if (result && (result.status === 401 || result.status === 403)) {
          authFailure({ status: result.status, data: { error: result.error } });
          return;
        }
        say((result && result.message) || "CSV download failed.");
        return;
      }
      say("CSV downloaded.");
    }

    // ---- edit ----

    async function loadOptions() {
      if (state.optionsLoaded) return true;
      var res = await AuthApi.adminIpGet({ view: "link_options" });
      if (!okResult(res)) {
        authFailure(res);
        return false;
      }
      var body = bodyOf(res);
      state.options = { modules: body.modules || [], practices: body.practices || [] };
      state.optionsLoaded = true;
      return true;
    }

    function renderChoices(container, rows, name, selected, labelOf, disabled) {
      if (!container) return;
      $$(container, "label").forEach(function (label) {
        container.removeChild(label);
      });
      rows.forEach(function (row) {
        var label = make(doc, "label", null, "admin-choice");
        var box = doc.createElement("input");
        box.type = "checkbox";
        box.name = name;
        box.value = row.id;
        box.checked = selected.indexOf(row.id) !== -1;
        box.disabled = !!disabled;
        label.appendChild(box);
        label.appendChild(doc.createTextNode(" " + labelOf(row)));
        container.appendChild(label);
      });
      if (!rows.length) container.appendChild(make(doc, "label", "None yet.", "admin-choice"));
    }

    function moduleLabel(m) {
      return [m.module_code, m.title].filter(Boolean).join(" · ") + " (" + (PUBLICATION_LABELS[m.publication_status] || "—") + ")";
    }

    function practiceLabel(p) {
      return (p.title || p.slug) + " · " + p.slug + " (" + (PUBLICATION_LABELS[p.publication_status] || "—") + ")";
    }

    function renderAsset() {
      var a = state.asset;
      var creating = !a;
      var archived = !!(a && a.archived);
      setText($(root, "[data-edit-title]"), creating ? "New asset" : a.asset_code + " · " + a.title);
      setText(
        $(root, "[data-edit-meta]"),
        creating
          ? "The code (CSL-IP-###) is given when you create the asset and never changes."
          : "Created " + shortDate(a.created_at) + " · Updated " + shortDate(a.updated_at)
      );
      setField(form, "title", a ? a.title : "");
      setField(form, "asset_type", a ? a.asset_type : "other");
      setField(form, "status", a ? a.status : "claimed");
      setField(form, "owner", a ? a.owner : "");
      setField(form, "reference_number", a ? a.reference_number : "");
      setField(form, "notes", a ? a.notes : "");
      FIELDS.forEach(function (name) {
        var el = field(form, name);
        if (el) el.disabled = archived;
      });
      var saveBtn = $(root, "[data-save-asset]");
      setText(saveBtn, creating ? "Create asset" : "Save asset");
      if (saveBtn) saveBtn.disabled = archived;
      show($(root, "[data-archived-badge]"), archived);

      show($(root, "[data-links]"), !creating);
      show($(root, "[data-archive-part]"), !creating);
      show($(root, "[data-confirm]"), false);
      if (creating) return;
      renderChoices($(root, "[data-module-options]"), state.options.modules, "module_ids", a.module_ids || [], moduleLabel, archived);
      renderChoices($(root, "[data-practice-options]"), state.options.practices, "practice_ids", a.practice_ids || [], practiceLabel, archived);
      var linksBtn = $(root, "[data-save-links]");
      if (linksBtn) linksBtn.disabled = archived;
      show($(root, "[data-archive]"), !archived);
      show($(root, "[data-restore]"), archived);
    }

    function openNew() {
      state.asset = null;
      editMessage("");
      show($(root, "[data-stale]"), false);
      renderAsset();
      showView("edit");
      say("");
    }

    async function openAsset(id, message) {
      say("Loading asset…");
      var res = await AuthApi.adminIpGet({ id: id });
      if (!okResult(res)) {
        if (authFailure(res)) return;
        say(messageOf(res, "The asset could not load. Try again."));
        return;
      }
      if (!(await loadOptions())) return;
      state.asset = bodyOf(res).asset;
      editMessage("");
      show($(root, "[data-stale]"), false);
      renderAsset();
      showView("edit");
      say(message || "");
    }

    function showWriteError(res) {
      if (authFailure(res)) return;
      var body = bodyOf(res);
      say("");
      if (res && res.status === 409 && body.error === "stale") {
        show($(root, "[data-stale]"), true);
        editMessage("This asset was changed by someone else. Reload it before saving again.");
        return;
      }
      editMessage(messageOf(res, "Something went wrong. Try again."));
    }

    function applySaved(res, message) {
      var body = bodyOf(res);
      state.asset = body.asset;
      editMessage("");
      show($(root, "[data-stale]"), false);
      renderAsset();
      say(body.unchanged ? "Nothing changed." : message);
    }

    async function saveAsset() {
      if (state.busy) return;
      var fields = collectFields(form);
      if (!fields.title) {
        editMessage("Please enter the asset name.");
        return;
      }
      if (fields.status === "registered" && !fields.reference_number.trim()) {
        editMessage("A registered asset needs its registration number.");
        return;
      }
      state.busy = true;
      say("Saving…");
      var creating = !state.asset;
      var res = creating
        ? await AuthApi.adminIpPost("create", { fields: fields })
        : await AuthApi.adminIpPost("save", { id: state.asset.id, fields: fields, expected_updated_at: state.asset.updated_at });
      state.busy = false;
      if (!okResult(res)) {
        showWriteError(res);
        return;
      }
      if (creating && !(await loadOptions())) return;
      applySaved(res, creating ? "Created " + bodyOf(res).asset.asset_code + "." : "Asset saved.");
    }

    function checkedValues(name) {
      return $$(root, 'input[name="' + name + '"]')
        .filter(function (box) {
          return box.checked;
        })
        .map(function (box) {
          return box.value;
        });
    }

    async function saveLinks() {
      if (state.busy || !state.asset) return;
      state.busy = true;
      say("Saving links…");
      var res = await AuthApi.adminIpPost("set_links", {
        id: state.asset.id,
        module_ids: checkedValues("module_ids"),
        practice_ids: checkedValues("practice_ids"),
        expected_updated_at: state.asset.updated_at
      });
      state.busy = false;
      if (!okResult(res)) {
        showWriteError(res);
        return;
      }
      applySaved(res, "Links saved.");
    }

    async function setArchived(archive) {
      if (state.busy || !state.asset) return;
      state.busy = true;
      say(archive ? "Archiving…" : "Restoring…");
      var res = await AuthApi.adminIpPost(archive ? "archive" : "restore", {
        id: state.asset.id,
        expected_updated_at: state.asset.updated_at
      });
      state.busy = false;
      if (!okResult(res)) {
        showWriteError(res);
        return;
      }
      applySaved(res, archive ? "Archived." : "Restored.");
    }

    async function backToList() {
      state.asset = null;
      showView("list");
      await loadList();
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
      showView("list");
      await loadList();
    }

    // ---- wiring ----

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
        var code = valueOf(verifyForm, "code");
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

    if (filterArchived) filterArchived.addEventListener("change", loadList);

    var newBtn = $(root, "[data-new-asset]");
    if (newBtn) newBtn.addEventListener("click", openNew);

    var exportBtn = $(root, "[data-export]");
    if (exportBtn) exportBtn.addEventListener("click", exportCsv);

    if (form) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var btn = $(root, "[data-save-asset]");
        if (btn && !btn.disabled) saveAsset();
      });
    }

    var linksBtn = $(root, "[data-save-links]");
    if (linksBtn) {
      linksBtn.addEventListener("click", function () {
        if (!linksBtn.disabled) saveLinks();
      });
    }

    var archiveBtn = $(root, "[data-archive]");
    if (archiveBtn) {
      archiveBtn.addEventListener("click", function () {
        show($(root, "[data-confirm]"), true);
        var no = $(root, "[data-confirm-no]");
        if (no && no.focus) no.focus();
      });
    }
    var confirmYes = $(root, "[data-confirm-yes]");
    if (confirmYes) {
      confirmYes.addEventListener("click", function () {
        show($(root, "[data-confirm]"), false);
        setArchived(true);
      });
    }
    var confirmNo = $(root, "[data-confirm-no]");
    if (confirmNo) {
      confirmNo.addEventListener("click", function () {
        show($(root, "[data-confirm]"), false);
      });
    }
    var restoreBtn = $(root, "[data-restore]");
    if (restoreBtn) {
      restoreBtn.addEventListener("click", function () {
        setArchived(false);
      });
    }

    var reloadBtn = $(root, "[data-reload]");
    if (reloadBtn) {
      reloadBtn.addEventListener("click", function () {
        if (state.asset) openAsset(state.asset.id, "Reloaded the latest version.");
      });
    }

    var backBtn = $(root, "[data-back-list]");
    if (backBtn) backBtn.addEventListener("click", backToList);

    return { ready: boot(), state: state };
  }

  return {
    mount: mount,
    collectFields: collectFields,
    TYPE_LABELS: TYPE_LABELS,
    STATUS_LABELS: STATUS_LABELS,
    FIELDS: FIELDS
  };
});
