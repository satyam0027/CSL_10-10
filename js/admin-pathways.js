/**
 * Protected /app/admin/pathways/ console (Part 7 Step 9).
 * Pathway actions go to /api/admin/modules (pathway_* actions); the server checks
 * module:edit / module:review / module:publish before reading anything.
 * Every value from the server is written with textContent; innerHTML is never used.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAdminPathways = api;
    if (root.document && root.document.readyState !== "loading") {
      api.mount(root.document);
    } else if (root.document) {
      root.document.addEventListener("DOMContentLoaded", function () {
        api.mount(root.document);
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthApi) {
  var MAX_MODULES = 30;
  var STATUS_LABELS = {
    draft: "Draft",
    in_review: "In review",
    published: "Published",
    unpublished: "Unpublished",
    archived: "Archived"
  };
  var STATUS_ACTIONS = {
    draft: ["submit_for_review", "archive"],
    in_review: ["publish", "back_to_draft", "archive"],
    published: ["unpublish", "archive"],
    unpublished: ["back_to_draft", "archive"],
    archived: ["back_to_draft"]
  };
  var STATUS_NOTES = {
    draft: "Members cannot see a draft.",
    in_review: "Waiting for a reviewer to publish.",
    published: "Members can see this pathway. Its slug cannot change while published.",
    unpublished: "Members can no longer see this pathway.",
    archived: "Archived pathways cannot be edited. Move it back to draft to edit."
  };
  var ACTION_PERMISSION = {
    save: "edit",
    set_modules: "edit",
    submit_for_review: "edit",
    back_to_draft: "review",
    publish: "publish",
    unpublish: "publish",
    archive: "publish"
  };
  var PERMISSION_REASONS = {
    edit: "Needs module edit permission.",
    review: "Needs module review permission.",
    publish: "Needs module publish permission."
  };
  var CONFIRM_TEXT = {
    publish: "Are you sure? Publishing makes this pathway visible to members.",
    unpublish: "Are you sure? Members will no longer see this pathway.",
    archive: "Are you sure? Members will no longer see this pathway. It can be moved back to draft later."
  };
  var DONE_TEXT = {
    submit_for_review: "Submitted for review.",
    publish: "Published.",
    unpublish: "Unpublished.",
    archive: "Archived.",
    back_to_draft: "Moved back to draft."
  };
  var LANGUAGE_LABELS = { en: "English", hi: "Hindi" };
  var GATE_MESSAGE = "Sign in with a staff account that can edit learning modules. Staff accounts need MFA.";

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

  function statusLabel(status) {
    return STATUS_LABELS[status] || String(status || "—");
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

  /** Picker label: module code, title and status, so staff can tell drafts apart. */
  function optionLabel(m) {
    var parts = [];
    if (m.module_code) parts.push(m.module_code);
    parts.push(m.title || "(untitled)");
    return parts.join(" · ") + " (" + statusLabel(m.publication_status) + ")";
  }

  /** Returns a new list with item i moved by delta (−1 up, +1 down); unchanged at the ends. */
  function moveItem(list, index, delta) {
    var next = list.slice();
    var target = index + delta;
    if (index < 0 || index >= next.length || target < 0 || target >= next.length) return next;
    var item = next[index];
    next[index] = next[target];
    next[target] = item;
    return next;
  }

  function mount(doc) {
    var root = doc.querySelector("[data-admin-pathways]");
    if (!root || !AuthApi) return null;
    var state = {
      permissions: {},
      pathway: null,
      order: [],
      catalogue: [],
      catalogueLoaded: false,
      modulesDirty: false,
      confirmAction: null,
      busy: false,
      pendingSecret: null
    };

    var status = $(root, "[data-admin-status]");
    var form = $(root, "[data-pathway-form]");
    var newForm = $(root, "[data-new-form]");
    var filterStatus = $(root, "[data-filter-status]");
    var editMessageEl = $(root, "[data-edit-message]");

    function say(text) {
      setText(status, text);
    }

    function editMessage(text) {
      setText(editMessageEl, text);
    }

    function showView(name) {
      show($(root, "[data-list-view]"), name === "list");
      show($(root, "[data-new-view]"), name === "new");
      show($(root, "[data-edit-view]"), name === "edit");
    }

    function toGate(message) {
      show($(root, "[data-admin-console]"), false);
      show($(root, "[data-admin-mfa]"), false);
      show($(root, "[data-admin-gate]"), true);
      setText($(root, "[data-admin-gate-msg]"), message);
    }

    /** 401 / 403 → staff gate. A 403 on one action (actionEl given) is explained in place. */
    function authFailure(res, actionEl) {
      if (!res) return false;
      var error = bodyOf(res).error;
      if (res.status === 401) {
        toGate("Your session has ended. " + GATE_MESSAGE);
        return true;
      }
      if (res.status === 403 && error === "mfa_required") {
        toGate("MFA is required. " + GATE_MESSAGE);
        return true;
      }
      if (res.status === 403 && error === "forbidden") {
        if (actionEl) {
          setText(actionEl, "Your account does not have permission for this action. " + GATE_MESSAGE);
          say("");
          return true;
        }
        toGate("Your account does not have permission for learning pathways. " + GATE_MESSAGE);
        return true;
      }
      return false;
    }

    function setPermissions(body) {
      if (body && body.permissions) state.permissions = body.permissions;
    }

    function can(action) {
      return !!state.permissions[ACTION_PERMISSION[action]];
    }

    // ---- list ----

    function renderRows(rows) {
      var tbody = $(root, "[data-pathway-rows]");
      clear(tbody);
      show($(root, "[data-empty]"), !rows.length);
      rows.forEach(function (p) {
        var tr = doc.createElement("tr");
        tr.setAttribute("data-pathway-row", p.id);
        [
          ["Title", p.title || "(untitled)"],
          ["Slug", p.slug || "—"],
          ["Language", LANGUAGE_LABELS[p.language] || p.language || "—"],
          ["Status", statusLabel(p.publication_status)],
          ["Modules", (Number(p.module_count) || 0) + " (" + (Number(p.published_module_count) || 0) + " published)"],
          ["Updated", shortDate(p.updated_at)]
        ].forEach(function (cell) {
          var td = make(doc, "td", cell[1]);
          td.setAttribute("data-label", cell[0]);
          tr.appendChild(td);
        });
        var actions = make(doc, "td", null, "admin-row-actions");
        actions.setAttribute("data-label", "Actions");
        var edit = make(doc, "button", "Edit", "app-btn app-btn-quiet");
        edit.type = "button";
        edit.setAttribute("aria-label", "Edit " + (p.title || "pathway"));
        edit.addEventListener("click", function () {
          openEdit(p.id);
        });
        actions.appendChild(edit);
        tr.appendChild(actions);
        tbody.appendChild(tr);
      });
    }

    function applyListPermissions() {
      var canEdit = !!state.permissions.edit;
      var btn = $(root, "[data-new-pathway]");
      if (btn) btn.disabled = !canEdit;
      var reason = $(root, "[data-new-pathway-reason]");
      setText(reason, canEdit ? "" : PERMISSION_REASONS.edit);
      show(reason, !canEdit);
    }

    async function loadList() {
      say("Loading pathways…");
      var params = { view: "pathways" };
      if (filterStatus && filterStatus.value) params.status = filterStatus.value;
      var res = await AuthApi.adminModulesGet(params);
      if (!okResult(res)) {
        if (authFailure(res)) return;
        say(messageOf(res, "Pathways could not load. Try again."));
        return;
      }
      var body = bodyOf(res);
      setPermissions(body);
      applyListPermissions();
      renderRows(body.pathways || []);
      say("");
    }

    // ---- new ----

    function openNew() {
      if (newForm && newForm.reset) newForm.reset();
      setText($(root, "[data-new-error]"), "");
      showView("new");
      say("");
    }

    async function createDraft() {
      if (state.busy) return;
      var errorEl = $(root, "[data-new-error]");
      var title = valueOf(newForm, "title").trim();
      if (!title) {
        setText(errorEl, "Please enter a title.");
        return;
      }
      var fields = { title: title, language: valueOf(newForm, "language") || "en" };
      var slug = valueOf(newForm, "slug").trim();
      var summary = valueOf(newForm, "summary").trim();
      if (slug) fields.slug = slug;
      if (summary) fields.summary = summary;
      state.busy = true;
      var res = await AuthApi.adminModulesPost("pathway_create", { fields: fields });
      state.busy = false;
      if (!okResult(res)) {
        if (authFailure(res, errorEl)) return;
        setText(errorEl, messageOf(res, "The pathway could not be created. Try again."));
        return;
      }
      setText(errorEl, "");
      await openEdit(bodyOf(res).pathway.id, "Draft created.");
    }

    // ---- edit ----

    async function loadCatalogue() {
      if (state.catalogueLoaded) return;
      var res = await AuthApi.adminModulesGet({});
      if (!okResult(res)) return;
      state.catalogue = (bodyOf(res).modules || []).slice().sort(function (a, b) {
        return String(a.module_code || "~").localeCompare(String(b.module_code || "~"));
      });
      state.catalogueLoaded = true;
    }

    function setPathway(pathway) {
      state.pathway = pathway;
      state.order = (pathway.modules || []).map(function (m) {
        return {
          id: m.id,
          module_code: m.module_code,
          title: m.title,
          publication_status: m.publication_status,
          member_visible: !!m.member_visible
        };
      });
      state.modulesDirty = false;
    }

    async function openEdit(id, message) {
      say("Loading pathway…");
      var res = await AuthApi.adminModulesGet({ view: "pathway", id: id });
      if (!okResult(res)) {
        if (authFailure(res)) return;
        say(messageOf(res, "The pathway could not load. Try again."));
        return;
      }
      var body = bodyOf(res);
      setPermissions(body);
      await loadCatalogue();
      setPathway(body.pathway);
      editMessage("");
      show($(root, "[data-stale]"), false);
      show($(root, "[data-confirm]"), false);
      state.confirmAction = null;
      renderEdit();
      showView("edit");
      say(message || "");
    }

    function renderStatus() {
      var p = state.pathway;
      var current = p.publication_status;
      setText($(root, "[data-status-badge]"), "Status: " + statusLabel(current));
      setText($(root, "[data-status-note]"), STATUS_NOTES[current] || "");
      var allowed = STATUS_ACTIONS[current] || [];
      $$(root, "[data-pathway-action]").forEach(function (btn) {
        var action = btn.getAttribute("data-pathway-action");
        var visible = allowed.indexOf(action) !== -1;
        btn.hidden = !visible;
        btn.disabled = !visible || !can(action);
        var reason = $(root, '[data-action-reason="' + action + '"]');
        var why = visible && !can(action) ? PERMISSION_REASONS[ACTION_PERMISSION[action]] : "";
        setText(reason, why);
        show(reason, !!why);
      });
      var missing = (current === "draft" || current === "in_review") && p.missing ? p.missing : [];
      var list = $(root, "[data-missing-list]");
      clear(list);
      missing.forEach(function (item) {
        list.appendChild(make(doc, "li", item));
      });
      show($(root, "[data-missing]"), missing.length > 0);
    }

    function renderDetails() {
      var p = state.pathway;
      setText($(root, "[data-edit-title]"), p.title || "Edit pathway");
      setText(
        $(root, "[data-edit-meta]"),
        [
          p.slug || "",
          LANGUAGE_LABELS[p.language] || p.language,
          (Number(p.module_count) || 0) + " modules, " + (Number(p.published_module_count) || 0) + " published",
          "Updated " + shortDate(p.updated_at)
        ]
          .filter(Boolean)
          .join(" · ")
      );
      setField(form, "title", p.title);
      setField(form, "language", p.language || "en");
      setField(form, "slug", p.slug);
      setField(form, "summary", p.summary);
      var archived = p.publication_status === "archived";
      var slugInput = field(form, "slug");
      if (slugInput) slugInput.disabled = archived || p.publication_status === "published";
      ["title", "language", "summary"].forEach(function (name) {
        var el = field(form, name);
        if (el) el.disabled = archived;
      });
      var saveBtn = $(root, "[data-save-details]");
      var allowed = can("save") && !archived;
      if (saveBtn) saveBtn.disabled = !allowed;
      var reason = $(root, "[data-save-details-reason]");
      var why = archived ? "Move back to draft to edit." : can("save") ? "" : PERMISSION_REASONS.edit;
      setText(reason, why);
      show(reason, !!why);
    }

    function renderOrder() {
      var list = $(root, "[data-order-list]");
      clear(list);
      var archived = state.pathway.publication_status === "archived";
      var editable = can("set_modules") && !archived;
      show($(root, "[data-order-empty]"), !state.order.length);
      state.order.forEach(function (m, index) {
        var li = make(doc, "li", null, "admin-order-item");
        li.setAttribute("data-order-item", m.id);
        var label = make(doc, "span", optionLabel(m), "admin-order-label");
        li.appendChild(label);
        if (!m.member_visible) li.appendChild(make(doc, "span", "Not shown to members", "admin-order-note"));
        var buttons = make(doc, "span", null, "admin-order-buttons");
        [
          ["Up", "Move up: ", -1, index === 0],
          ["Down", "Move down: ", 1, index === state.order.length - 1]
        ].forEach(function (spec) {
          var btn = make(doc, "button", spec[0], "app-btn app-btn-quiet");
          btn.type = "button";
          btn.setAttribute("aria-label", spec[1] + (m.module_code || m.title || "module"));
          btn.disabled = !editable || spec[3];
          btn.addEventListener("click", function () {
            state.order = moveItem(state.order, index, spec[2]);
            markModulesDirty();
            renderOrder();
            var moved = $(root, '[data-order-item="' + m.id + '"] button');
            if (moved && moved.focus) moved.focus();
          });
          buttons.appendChild(btn);
        });
        var remove = make(doc, "button", "Remove", "app-btn app-btn-quiet");
        remove.type = "button";
        remove.setAttribute("aria-label", "Remove: " + (m.module_code || m.title || "module"));
        remove.disabled = !editable;
        remove.addEventListener("click", function () {
          state.order = state.order.filter(function (row) {
            return row.id !== m.id;
          });
          markModulesDirty();
          renderOrder();
        });
        buttons.appendChild(remove);
        li.appendChild(buttons);
        list.appendChild(li);
      });
      renderPicker(editable);
      var saveBtn = $(root, "[data-save-modules]");
      if (saveBtn) saveBtn.disabled = !editable || !state.modulesDirty;
      var reason = $(root, "[data-save-modules-reason]");
      var why = archived ? "Move back to draft to edit." : can("set_modules") ? "" : PERMISSION_REASONS.edit;
      setText(reason, why);
      show(reason, !!why);
      show($(root, "[data-modules-dirty]"), state.modulesDirty);
    }

    function renderPicker(editable) {
      var picker = $(root, "[data-module-picker]");
      if (!picker) return;
      var inOrder = {};
      state.order.forEach(function (m) {
        inOrder[m.id] = true;
      });
      Array.prototype.slice.call(picker.querySelectorAll("option")).forEach(function (opt) {
        if (opt.value) picker.removeChild(opt);
      });
      state.catalogue.forEach(function (m) {
        if (inOrder[m.id] || m.publication_status === "archived") return;
        var opt = make(doc, "option", optionLabel(m));
        opt.value = m.id;
        picker.appendChild(opt);
      });
      picker.value = "";
      var full = state.order.length >= MAX_MODULES;
      picker.disabled = !editable || full;
      var addBtn = $(root, "[data-add-module]");
      if (addBtn) addBtn.disabled = !editable || full;
    }

    function markModulesDirty() {
      state.modulesDirty = true;
    }

    function renderEdit() {
      renderStatus();
      renderDetails();
      renderOrder();
    }

    function showWriteError(res) {
      if (authFailure(res, editMessageEl)) return;
      var body = bodyOf(res);
      say("");
      if (res && res.status === 409 && body.error === "stale") {
        show($(root, "[data-stale]"), true);
        editMessage("This pathway was changed by someone else. Reload it before saving again.");
        return;
      }
      editMessage(messageOf(res, "Something went wrong. Try again."));
      if (Array.isArray(body.missing) && body.missing.length) {
        var list = $(root, "[data-missing-list]");
        clear(list);
        body.missing.forEach(function (item) {
          list.appendChild(make(doc, "li", item));
        });
        show($(root, "[data-missing]"), true);
      }
    }

    function applySaved(res, message) {
      var body = bodyOf(res);
      setPathway(body.pathway);
      editMessage("");
      show($(root, "[data-stale]"), false);
      renderEdit();
      say(body.unchanged ? "Nothing changed." : message);
    }

    async function saveDetails() {
      if (state.busy || !state.pathway) return;
      var p = state.pathway;
      var fields = {
        title: valueOf(form, "title").trim(),
        language: valueOf(form, "language") || "en",
        summary: valueOf(form, "summary")
      };
      if (p.publication_status !== "published") fields.slug = valueOf(form, "slug").trim();
      if (!fields.title) {
        editMessage("Please enter a title.");
        return;
      }
      state.busy = true;
      say("Saving…");
      var res = await AuthApi.adminModulesPost("pathway_save", {
        id: p.id,
        fields: fields,
        expected_updated_at: p.updated_at
      });
      state.busy = false;
      if (!okResult(res)) {
        showWriteError(res);
        return;
      }
      var keepOrder = state.modulesDirty ? state.order.slice() : null;
      applySaved(res, "Details saved.");
      if (keepOrder) {
        state.order = keepOrder;
        state.modulesDirty = true;
        renderOrder();
      }
    }

    function addSelected() {
      var picker = $(root, "[data-module-picker]");
      var id = picker ? picker.value : "";
      if (!id) {
        editMessage("Choose a module to add.");
        return;
      }
      if (state.order.length >= MAX_MODULES) {
        editMessage("A pathway can have at most " + MAX_MODULES + " modules.");
        return;
      }
      var found = state.catalogue.filter(function (m) {
        return m.id === id;
      })[0];
      if (!found) return;
      state.order.push({
        id: found.id,
        module_code: found.module_code,
        title: found.title,
        publication_status: found.publication_status,
        member_visible: found.publication_status === "published" && (found.access_level || "free_member") === "free_member"
      });
      editMessage("");
      markModulesDirty();
      renderOrder();
    }

    async function saveModules() {
      if (state.busy || !state.pathway) return;
      state.busy = true;
      say("Saving module order…");
      var res = await AuthApi.adminModulesPost("pathway_set_modules", {
        id: state.pathway.id,
        module_ids: state.order.map(function (m) {
          return m.id;
        }),
        expected_updated_at: state.pathway.updated_at
      });
      state.busy = false;
      if (!okResult(res)) {
        showWriteError(res);
        return;
      }
      applySaved(res, "Module order saved.");
    }

    function requestAction(action) {
      if (state.modulesDirty) {
        editMessage("Save the module order first, or reload the pathway to undo your changes.");
        return;
      }
      if (CONFIRM_TEXT[action]) {
        state.confirmAction = action;
        setText($(root, "[data-confirm-text]"), CONFIRM_TEXT[action]);
        show($(root, "[data-confirm]"), true);
        var no = $(root, "[data-confirm-no]");
        if (no && no.focus) no.focus();
        return;
      }
      perform(action);
    }

    async function perform(action) {
      if (state.busy || !state.pathway) return;
      state.busy = true;
      say("Working…");
      var res = await AuthApi.adminModulesPost("pathway_" + action, {
        id: state.pathway.id,
        expected_updated_at: state.pathway.updated_at
      });
      state.busy = false;
      if (!okResult(res)) {
        showWriteError(res);
        return;
      }
      applySaved(res, DONE_TEXT[action] || "Done.");
    }

    async function backToList() {
      showView("list");
      state.pathway = null;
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

    if (filterStatus) filterStatus.addEventListener("change", loadList);

    var newBtn = $(root, "[data-new-pathway]");
    if (newBtn) newBtn.addEventListener("click", openNew);

    var newCancel = $(root, "[data-new-cancel]");
    if (newCancel) {
      newCancel.addEventListener("click", function () {
        showView("list");
        say("");
      });
    }

    if (newForm) {
      newForm.addEventListener("submit", function (ev) {
        ev.preventDefault();
        createDraft();
      });
    }

    if (form) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var btn = $(root, "[data-save-details]");
        if (btn && !btn.disabled) saveDetails();
      });
    }

    var addBtn = $(root, "[data-add-module]");
    if (addBtn) addBtn.addEventListener("click", addSelected);

    var saveModulesBtn = $(root, "[data-save-modules]");
    if (saveModulesBtn) {
      saveModulesBtn.addEventListener("click", function () {
        if (!saveModulesBtn.disabled) saveModules();
      });
    }

    $$(root, "[data-pathway-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (btn.disabled) return;
        requestAction(btn.getAttribute("data-pathway-action"));
      });
    });

    var confirmYes = $(root, "[data-confirm-yes]");
    if (confirmYes) {
      confirmYes.addEventListener("click", function () {
        var action = state.confirmAction;
        state.confirmAction = null;
        show($(root, "[data-confirm]"), false);
        if (action) perform(action);
      });
    }
    var confirmNo = $(root, "[data-confirm-no]");
    if (confirmNo) {
      confirmNo.addEventListener("click", function () {
        state.confirmAction = null;
        show($(root, "[data-confirm]"), false);
      });
    }

    var reloadBtn = $(root, "[data-reload]");
    if (reloadBtn) {
      reloadBtn.addEventListener("click", function () {
        if (state.pathway) openEdit(state.pathway.id, "Reloaded the latest version.");
      });
    }

    var backBtn = $(root, "[data-back-list]");
    if (backBtn) backBtn.addEventListener("click", backToList);

    return { ready: boot(), state: state };
  }

  return {
    mount: mount,
    moveItem: moveItem,
    optionLabel: optionLabel,
    STATUS_ACTIONS: STATUS_ACTIONS,
    ACTION_PERMISSION: ACTION_PERMISSION,
    MAX_MODULES: MAX_MODULES
  };
});
