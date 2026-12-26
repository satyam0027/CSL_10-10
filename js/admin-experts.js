/**
 * Protected /app/admin/experts/ console (Part 8 Step 2).
 * The server checks the permission for every read and action; a 403 shows an
 * in-page message. Tabs a caller cannot use stay hidden, but hiding is never the
 * protection. Every value from the server is written with textContent;
 * innerHTML is never used. No price is shown without its approval label.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAdminExperts = api;
    if (root.document && root.document.readyState !== "loading") {
      api.mount(root.document);
    } else if (root.document) {
      root.document.addEventListener("DOMContentLoaded", function () {
        api.mount(root.document);
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthApi) {
  var GATE_MESSAGE = "Sign in with a staff account that has an experts permission. Staff accounts need MFA.";
  var STATUS_LABELS = {
    draft: "Draft",
    pending_verification: "Pending verification",
    active: "Active",
    suspended: "Suspended",
    retired: "Retired"
  };
  var STATUS_MOVES = {
    draft: ["pending_verification", "retired"],
    pending_verification: ["draft", "active", "retired"],
    active: ["suspended", "retired"],
    suspended: ["active", "retired"],
    retired: []
  };
  var CATEGORY_LABELS = { yoga: "Yoga", ayurveda: "Ayurveda", mentorship: "Mentorship" };
  var CREDENTIAL_LABELS = { qualification: "Qualification", registration: "Registration", certification: "Certification" };
  var VERIFICATION_LABELS = { pending: "Pending", verified: "Verified", rejected: "Rejected", expired: "Expired" };
  var WEEKDAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  var SLOT_LABELS = { any: "Any", free: "Free", paid: "Paid" };
  var BLOCK_LABELS = { leave: "Leave", holiday: "Holiday", recording: "Recording", content: "Content", other: "Other" };
  var BLOCK_STATUS_LABELS = { requested: "Requested", approved: "Approved", cancelled: "Cancelled" };
  var SETTINGS_LABELS = {
    free_sessions_per_category: "Free sessions per category (lifetime)",
    free_no_show_rebookings: "Free rebookings after a no-show",
    free_daily_limit_per_expert: "Free sessions per expert per day",
    repeat_no_show_block_days: "Days blocked after repeated no-shows",
    booking_window_days: "Booking window (days ahead)",
    booking_cutoff_minutes: "Booking cut-off (minutes before start)",
    hold_minutes: "Payment hold (minutes)",
    reschedule_free_before_hours: "Free reschedule up to (hours before)",
    paid_free_reschedules: "Free reschedules for a paid session",
    join_window_minutes: "Join opens (minutes before)",
    reminder_long_minutes: "Long reminder (minutes before)",
    reminder_short_minutes: "Short reminder (minutes before)"
  };
  var EXPERT_TABS = ["credentials", "services", "availability", "blocks"];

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

  function field(form, name) {
    return form ? form.querySelector('[name="' + name + '"]') : null;
  }

  function valueOf(form, name) {
    var el = field(form, name);
    return el ? String(el.value == null ? "" : el.value).trim() : "";
  }

  function setField(form, name, value) {
    var el = field(form, name);
    if (!el) return;
    if (el.type === "checkbox") el.checked = !!value;
    else el.value = value == null ? "" : String(value);
  }

  function checkedOf(form, name) {
    var el = field(form, name);
    return !!(el && el.checked);
  }

  function checkedValues(form, name) {
    return $$(form, 'input[name="' + name + '"]')
      .filter(function (box) {
        return box.checked;
      })
      .map(function (box) {
        return box.value;
      });
  }

  function setChecked(form, name, values) {
    $$(form, 'input[name="' + name + '"]').forEach(function (box) {
      box.checked = (values || []).indexOf(box.value) !== -1;
    });
  }

  function label(map, value) {
    return map[value] || String(value == null ? "—" : value);
  }

  function shortDate(value) {
    return value ? String(value).slice(0, 16).replace("T", " ") : "—";
  }

  /** Never a bare price: always the amount with its approval label. */
  function feeText(service) {
    if (service.is_free) return { amount: "Free", label: "" };
    if (!service.fee_rupees) return { amount: "No fee entered", label: "" };
    return {
      amount: "₹" + service.fee_rupees,
      label: service.fee_approved ? "Approved" : "Proposed, not approved"
    };
  }

  function mount(doc) {
    var root = doc.querySelector("[data-admin-experts]");
    if (!root || !AuthApi) return null;
    var state = {
      caps: { expert_ops: false, scheduling: false, owner: false },
      experts: [],
      selectedId: "",
      detail: null,
      creating: false,
      editorOpen: false,
      legalEntities: [],
      legalLoaded: false,
      settings: null,
      editCredential: null,
      editService: null,
      editRule: null,
      tab: "experts",
      busy: false,
      pendingSecret: null
    };

    var statusEl = $(root, "[data-admin-status]");
    var errorEl = $(root, "[data-admin-error]");
    var picker = $(root, "[data-expert-picker]");
    var expertForm = $(root, "[data-expert-form]");
    var credForm = $(root, "[data-cred-form]");
    var svcForm = $(root, "[data-svc-form]");
    var ruleForm = $(root, "[data-rule-form]");
    var blockForm = $(root, "[data-block-form]");
    var settingsForm = $(root, "[data-settings-form]");

    function say(text) {
      setText(statusEl, text);
    }

    function fail(text) {
      setText(errorEl, text);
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
      if (res.status === 403 && error === "forbidden") {
        toForbidden();
        return true;
      }
      return false;
    }

    function selectedExpert() {
      return state.detail && state.detail.expert;
    }

    // ---- tabs and permissions ----

    function tabAllowed(name) {
      if (name === "experts") return true;
      if (name === "blocks") return state.caps.scheduling;
      if (name === "settings") return state.caps.owner;
      return state.caps.expert_ops;
    }

    function applyCaps() {
      $$(root, "[data-tab]").forEach(function (btn) {
        show(btn, tabAllowed(btn.getAttribute("data-tab")));
      });
      show($(root, "[data-new-expert]"), state.caps.expert_ops);
    }

    function switchTab(name) {
      if (!tabAllowed(name)) return;
      state.tab = name;
      fail("");
      $$(root, "[data-tab]").forEach(function (btn) {
        btn.setAttribute("aria-pressed", btn.getAttribute("data-tab") === name ? "true" : "false");
      });
      $$(root, "[data-section]").forEach(function (section) {
        show(section, section.getAttribute("data-section") === name);
      });
      show($(root, "[data-picker]"), EXPERT_TABS.indexOf(name) !== -1);
      if (name === "settings") loadSettings();
      if (EXPERT_TABS.indexOf(name) !== -1 && !state.selectedId && state.experts.length) {
        selectExpert(state.experts[0].id);
      }
    }

    // ---- expert list ----

    function renderPicker() {
      clear(picker);
      if (!state.experts.length) {
        picker.appendChild(make(doc, "option", "No experts yet"));
        return;
      }
      state.experts.forEach(function (e) {
        var opt = make(doc, "option", e.display_name + " · " + label(STATUS_LABELS, e.status));
        opt.setAttribute("value", e.id);
        picker.appendChild(opt);
      });
      if (state.selectedId) picker.value = state.selectedId;
    }

    function actionButton(text, aria, fn, quiet) {
      var btn = make(doc, "button", text, quiet === false ? "app-btn" : "app-btn app-btn-quiet");
      btn.type = "button";
      if (aria) btn.setAttribute("aria-label", aria);
      btn.addEventListener("click", fn);
      return btn;
    }

    function renderRows(tbody, rows, cells, actions) {
      clear(tbody);
      rows.forEach(function (row) {
        var tr = doc.createElement("tr");
        cells(row).forEach(function (cell) {
          var td = make(doc, "td", null);
          td.setAttribute("data-label", cell[0]);
          if (cell[1] && typeof cell[1] === "object") {
            td.appendChild(cell[1]);
          } else {
            td.textContent = cell[1] == null ? "—" : String(cell[1]);
          }
          tr.appendChild(td);
        });
        if (actions) {
          var td = make(doc, "td", null, "admin-row-actions");
          td.setAttribute("data-label", "Actions");
          actions(row).forEach(function (btn) {
            td.appendChild(btn);
          });
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      });
    }

    function nameCell(e) {
      var span = make(doc, "span", e.display_name);
      if (e.is_test) span.appendChild(make(doc, "span", "TEST", "admin-test-badge"));
      return span;
    }

    function renderExperts() {
      show($(root, "[data-experts-empty]"), !state.experts.length);
      renderRows(
        $(root, "[data-expert-rows]"),
        state.experts,
        function (e) {
          return [
            ["Name", nameCell(e)],
            ["Status", label(STATUS_LABELS, e.status)],
            ["Categories", (e.categories || []).map(function (c) { return label(CATEGORY_LABELS, c); }).join(", ") || "—"],
            ["Time zone", e.timezone],
            ["Registered practitioner", e.is_registered_practitioner ? "Yes" : "No"]
          ];
        },
        function (e) {
          return [
            actionButton("Open", "Open " + e.display_name, function () {
              selectExpert(e.id, { openEditor: state.caps.expert_ops });
            })
          ];
        }
      );
      renderPicker();
    }

    async function loadList() {
      say("Loading experts…");
      var res = await AuthApi.adminExpertsGet({});
      if (!okResult(res)) {
        if (authFailure(res)) return false;
        say("");
        fail(messageOf(res, "The experts list could not load. Try again."));
        return false;
      }
      var body = bodyOf(res);
      state.caps = body.capabilities || state.caps;
      state.experts = body.experts || [];
      applyCaps();
      renderExperts();
      if (state.caps.expert_ops && !state.legalLoaded) await loadLegalEntities();
      say("");
      return true;
    }

    async function loadLegalEntities() {
      var res = await AuthApi.adminExpertsGet({ view: "legal_entities" });
      if (!okResult(res)) return;
      state.legalEntities = bodyOf(res).legal_entities || [];
      state.legalLoaded = true;
      var select = $(root, "[data-legal-entities]");
      $$(select, "option").forEach(function (opt) {
        if (opt.getAttribute("value")) select.removeChild(opt);
      });
      state.legalEntities.forEach(function (le) {
        var opt = make(doc, "option", le.legal_name + " (" + le.code + ")");
        opt.setAttribute("value", le.id);
        select.appendChild(opt);
      });
    }

    function legalName(id) {
      var match = state.legalEntities.filter(function (le) {
        return le.id === id;
      })[0];
      return match ? match.legal_name : id ? "Picked" : "Not picked";
    }

    // ---- one expert ----

    async function selectExpert(id, opts) {
      if (!id) return;
      state.selectedId = id;
      say("Loading expert…");
      var res = await AuthApi.adminExpertsGet({ id: id });
      if (!okResult(res)) {
        if (authFailure(res)) return;
        say("");
        fail(messageOf(res, "The expert could not load. Try again."));
        return;
      }
      state.detail = bodyOf(res);
      if (opts && opts.openEditor) {
        state.creating = false;
        state.editorOpen = true;
      }
      if (picker) picker.value = id;
      renderDetail();
      say((opts && opts.message) || "");
    }

    function renderDetail() {
      var d = state.detail;
      var e = d && d.expert;
      setText(
        $(root, "[data-picker-summary]"),
        e ? label(STATUS_LABELS, e.status) + " · " + e.timezone + (e.is_registered_practitioner ? " · Registered practitioner" : "") : ""
      );
      renderEditor();
      if (state.caps.expert_ops && d) {
        renderCredentials(d.credentials || []);
        renderServices(d.services || []);
        renderRules(d.rules || []);
        setText($(root, "[data-medical-notice]"), d.medical_notice || "");
        renderMedicalReason(d.medical_blocked_reason);
      }
      if (state.caps.scheduling && d) {
        renderBlocks(d.blocks || []);
        setText($(root, "[data-block-zone]"), "Times are in the expert's time zone (" + (e ? e.timezone : "") + ").");
      }
    }

    function renderMember(member, display) {
      var box = $(root, "[data-member-status]");
      if (!member) {
        show(box, false);
        return;
      }
      show(box, true);
      setText($(root, "[data-member-line]"), display ? "Member account " + display + " found." : "Linked member account.");
      setText($(root, "[data-member-role]"), member.has_expert_role ? "Expert role: granted." : "Expert role: not granted yet.");
      setText($(root, "[data-member-mfa]"), member.mfa_enrolled ? "Two-step sign-in: set up." : "Two-step sign-in: not set up yet.");
      setText(
        $(root, "[data-member-note]"),
        (member.linked_expert ? "Already linked to " + member.linked_expert.display_name + ". " : "") + (member.role_note || "")
      );
    }

    function renderEditor() {
      var editor = $(root, "[data-expert-editor]");
      show(editor, state.editorOpen && state.caps.expert_ops);
      if (!state.editorOpen) return;
      var e = state.creating ? null : selectedExpert();
      setText($(root, "[data-expert-edit-title]"), e ? e.display_name : "New expert");
      setText(
        $(root, "[data-expert-meta]"),
        e ? "Status " + label(STATUS_LABELS, e.status) + " · Updated " + shortDate(e.updated_at) + (e.is_test ? " · TEST expert" : "") : "Starts as Draft."
      );
      setField(expertForm, "display_name", e ? e.display_name : "");
      setField(expertForm, "slug", e ? e.slug : "");
      setField(expertForm, "professional_title", e ? e.professional_title : "");
      setField(expertForm, "timezone", e ? e.timezone : "Asia/Kolkata");
      setField(expertForm, "bio_markdown", e ? e.bio_markdown : "");
      setChecked(expertForm, "languages", e ? e.languages : []);
      setChecked(expertForm, "categories", e ? e.categories : []);
      var slugEl = field(expertForm, "slug");
      if (slugEl) slugEl.disabled = !!(e && ["draft", "pending_verification"].indexOf(e.status) === -1);
      setText($(root, "[data-save-expert]"), e ? "Save expert" : "Create expert");
      var linkable = !e || ["draft", "pending_verification"].indexOf(e.status) !== -1;
      show($(root, "[data-member-part]"), linkable);
      show($(root, "[data-member-link]"), !!e && linkable);
      renderMember(e && state.detail ? state.detail.member : null, null);

      var statusPart = $(root, "[data-status-part]");
      show(statusPart, !!e);
      if (!e) return;
      setText($(root, "[data-status-current]"), "Current status: " + label(STATUS_LABELS, e.status) + ".");
      var next = $(root, "[data-status-next]");
      clear(next);
      (STATUS_MOVES[e.status] || []).forEach(function (s) {
        var opt = make(doc, "option", label(STATUS_LABELS, s));
        opt.setAttribute("value", s);
        next.appendChild(opt);
      });
      var saveStatus = $(root, "[data-status-save]");
      if (saveStatus) saveStatus.disabled = !(STATUS_MOVES[e.status] || []).length;
    }

    function openNewExpert() {
      state.creating = true;
      state.editorOpen = true;
      renderEditor();
      var email = $(root, "[data-member-email]");
      if (email) email.value = "";
      renderMember(null);
      switchTab("experts");
    }

    function expertFields() {
      return {
        display_name: valueOf(expertForm, "display_name"),
        slug: valueOf(expertForm, "slug").toLowerCase(),
        professional_title: valueOf(expertForm, "professional_title"),
        timezone: valueOf(expertForm, "timezone"),
        bio_markdown: field(expertForm, "bio_markdown") ? String(field(expertForm, "bio_markdown").value || "") : "",
        languages: checkedValues(expertForm, "languages"),
        categories: checkedValues(expertForm, "categories")
      };
    }

    // ---- writes ----

    async function write(action, payload, okMessage) {
      if (state.busy) return null;
      state.busy = true;
      fail("");
      say("Saving…");
      var res = await AuthApi.adminExpertsPost(action, payload);
      state.busy = false;
      if (!okResult(res)) {
        if (authFailure(res)) return null;
        say("");
        var body = bodyOf(res);
        if (res && res.status === 409 && body.error === "stale") {
          fail("This record was changed by someone else. The latest version has been loaded; check it and try again.");
          if (action === "update_settings") await loadSettings();
          else if (state.selectedId) await selectExpert(state.selectedId);
          return null;
        }
        fail(messageOf(res, "Something went wrong. Try again."));
        return null;
      }
      say(okMessage);
      return bodyOf(res);
    }

    async function refresh(message) {
      await loadList();
      if (state.selectedId) await selectExpert(state.selectedId, { message: message });
      else say(message);
    }

    async function checkMember() {
      var email = valueOf(root, "member_email");
      if (!email) {
        fail("Enter the member's registered email address.");
        return;
      }
      var body = await write("lookup_member", { member_email: email }, "");
      if (!body) return;
      var member = Object.assign({}, body.member, { role_note: body.role_note });
      renderMember(member, body.member.display_id || "");
    }

    async function saveExpert() {
      var fields = expertFields();
      if (!fields.display_name || !fields.slug) {
        fail("Enter a display name and an address name (slug).");
        return;
      }
      var e = state.creating ? null : selectedExpert();
      if (!e) {
        var email = valueOf(root, "member_email");
        if (!email) {
          fail("Enter the member's registered email address to link the new expert.");
          return;
        }
        var created = await write("create_expert", { member_email: email, fields: fields }, "Expert created as Draft.");
        if (!created) return;
        state.creating = false;
        state.selectedId = created.expert.id;
        await refresh("Expert created as Draft.");
        state.editorOpen = true;
        renderEditor();
        return;
      }
      if (field(expertForm, "slug") && field(expertForm, "slug").disabled) delete fields.slug;
      var saved = await write("update_expert", { id: e.id, fields: fields, expected_updated_at: e.updated_at }, "Expert saved.");
      if (saved) await refresh("Expert saved.");
    }

    async function linkMember() {
      var e = selectedExpert();
      var email = valueOf(root, "member_email");
      if (!e || !email) {
        fail("Enter the member's registered email address.");
        return;
      }
      var body = await write("link_member", { id: e.id, member_email: email, expected_updated_at: e.updated_at }, "Member account linked.");
      if (body) await refresh("Member account linked.");
    }

    async function changeStatus() {
      var e = selectedExpert();
      var next = $(root, "[data-status-next]");
      if (!e || !next || !next.value) return;
      var body = await write("set_expert_status", { id: e.id, status: next.value, expected_updated_at: e.updated_at }, "Status changed.");
      if (body) await refresh("Status changed to " + label(STATUS_LABELS, body.expert.status) + ".");
    }

    // ---- credentials ----

    function renderCredentials(rows) {
      show($(root, "[data-cred-empty]"), !rows.length);
      renderRows(
        $(root, "[data-cred-rows]"),
        rows,
        function (c) {
          return [
            ["Kind", label(CREDENTIAL_LABELS, c.credential_kind)],
            ["Title", c.title],
            ["Authority", c.issuing_authority || "—"],
            ["Registration number", c.registration_number || "—"],
            ["Valid until", c.valid_until || "—"],
            ["Status", label(VERIFICATION_LABELS, c.verification_status)],
            ["On profile", c.show_on_profile ? "Yes" : "No"]
          ];
        },
        function (c) {
          var out = [actionButton("Edit", "Edit " + c.title, function () { editCredential(c); })];
          if (c.verification_status === "pending") {
            out.push(actionButton("Verify", "Verify " + c.title, function () { reviewCredential(c, "verify_credential"); }, false));
          }
          if (c.verification_status === "pending" || c.verification_status === "verified") {
            out.push(actionButton("Reject", "Reject " + c.title, function () { reviewCredential(c, "reject_credential"); }));
          }
          return out;
        }
      );
      resetCredentialForm();
    }

    function resetCredentialForm() {
      state.editCredential = null;
      ["title", "issuing_authority", "registration_number", "valid_until"].forEach(function (n) {
        setField(credForm, n, "");
      });
      setField(credForm, "credential_kind", "qualification");
      setField(credForm, "show_on_profile", false);
      show($(root, "[data-cred-profile-wrap]"), false);
      setText($(root, "[data-cred-legend]"), "Add a credential");
      setText($(root, "[data-cred-save]"), "Add credential");
      show($(root, "[data-cred-cancel]"), false);
    }

    function editCredential(c) {
      state.editCredential = c;
      setField(credForm, "credential_kind", c.credential_kind);
      setField(credForm, "title", c.title);
      setField(credForm, "issuing_authority", c.issuing_authority);
      setField(credForm, "registration_number", c.registration_number);
      setField(credForm, "valid_until", c.valid_until);
      setField(credForm, "show_on_profile", c.show_on_profile);
      show($(root, "[data-cred-profile-wrap]"), c.verification_status === "verified");
      setText($(root, "[data-cred-legend]"), "Edit credential");
      setText($(root, "[data-cred-save]"), "Save credential");
      show($(root, "[data-cred-cancel]"), true);
    }

    async function saveCredential() {
      var e = selectedExpert();
      if (!e) return;
      var fields = {
        credential_kind: valueOf(credForm, "credential_kind"),
        title: valueOf(credForm, "title"),
        issuing_authority: valueOf(credForm, "issuing_authority"),
        registration_number: valueOf(credForm, "registration_number"),
        valid_until: valueOf(credForm, "valid_until")
      };
      if (!fields.title) {
        fail("Enter the credential title.");
        return;
      }
      if (fields.credential_kind === "registration" && !(fields.registration_number && fields.issuing_authority)) {
        fail("A registration needs its registration number and issuing authority.");
        return;
      }
      var c = state.editCredential;
      var body;
      if (c) {
        if (c.verification_status === "verified") fields.show_on_profile = checkedOf(credForm, "show_on_profile");
        body = await write("update_credential", { id: c.id, fields: fields, expected_updated_at: c.updated_at }, "Credential saved.");
        if (body) await refresh(body.reset_to_pending ? "Credential saved and sent back to pending for verification." : "Credential saved.");
        return;
      }
      body = await write("add_credential", { expert_id: e.id, fields: fields }, "Credential added as pending.");
      if (body) await refresh("Credential added as pending.");
    }

    async function reviewCredential(c, action) {
      var body = await write(action, { id: c.id, expected_updated_at: c.updated_at }, "");
      if (body) await refresh(action === "verify_credential" ? "Credential verified." : "Credential rejected.");
    }

    // ---- services ----

    function renderMedicalReason(reason) {
      var kind = field(svcForm, "service_kind");
      var medical = kind ? $$(kind, "option").filter(function (o) { return o.getAttribute("value") === "medical"; })[0] : null;
      if (medical) medical.disabled = !!reason;
      setText($(root, "[data-medical-reason]"), reason ? "Medical is not available: " + reason : "Medical services also need the medical switch, which is OFF.");
    }

    function feeCell(s) {
      var fee = feeText(s);
      var span = make(doc, "span", fee.amount);
      if (fee.label) span.appendChild(make(doc, "span", fee.label, "admin-fee-label"));
      return span;
    }

    function renderServices(rows) {
      show($(root, "[data-svc-empty]"), !rows.length);
      renderRows(
        $(root, "[data-svc-rows]"),
        rows,
        function (s) {
          return [
            ["Service", s.title + " (" + s.service_code + ")"],
            ["Category", label(CATEGORY_LABELS, s.category)],
            ["Kind", s.service_kind === "medical" ? "Medical" : "Wellness"],
            ["Length", s.duration_minutes + " min + " + s.buffer_minutes + " min buffer"],
            ["Fee", feeCell(s)],
            ["Legal entity", s.is_free ? "—" : legalName(s.legal_entity_id)],
            ["Active", s.is_active ? "Yes" : "No"]
          ];
        },
        function (s) {
          var out = [actionButton("Edit", "Edit " + s.title, function () { editService(s); })];
          out.push(
            actionButton(s.is_active ? "Deactivate" : "Activate", (s.is_active ? "Deactivate " : "Activate ") + s.title, function () {
              setServiceActive(s, !s.is_active);
            })
          );
          if (state.caps.owner && !s.is_free && s.fee_paise && !s.fee_approved) {
            out.push(actionButton("Approve fee", "Approve the fee for " + s.title, function () { approveFee(s); }, false));
          }
          return out;
        }
      );
      resetServiceForm();
    }

    function resetServiceForm() {
      state.editService = null;
      ["title", "summary", "fee_rupees", "booking_window_days", "booking_cutoff_minutes", "duration_minutes"].forEach(function (n) {
        setField(svcForm, n, "");
      });
      setField(svcForm, "buffer_minutes", "0");
      setField(svcForm, "sort_order", "0");
      setField(svcForm, "service_kind", "wellness");
      setField(svcForm, "legal_entity_id", "");
      setField(svcForm, "is_free", false);
      setField(svcForm, "requires_intake", true);
      var e = selectedExpert();
      setField(svcForm, "category", e && e.categories && e.categories[0] ? e.categories[0] : "yoga");
      setText($(root, "[data-svc-legend]"), "Add a service");
      setText($(root, "[data-svc-save]"), "Add service");
      show($(root, "[data-svc-cancel]"), false);
    }

    function editService(s) {
      state.editService = s;
      setField(svcForm, "title", s.title);
      setField(svcForm, "summary", s.summary);
      setField(svcForm, "category", s.category);
      setField(svcForm, "service_kind", s.service_kind);
      setField(svcForm, "duration_minutes", s.duration_minutes);
      setField(svcForm, "buffer_minutes", s.buffer_minutes);
      setField(svcForm, "is_free", s.is_free);
      setField(svcForm, "fee_rupees", s.fee_rupees);
      setField(svcForm, "legal_entity_id", s.legal_entity_id || "");
      setField(svcForm, "booking_window_days", s.booking_window_days);
      setField(svcForm, "booking_cutoff_minutes", s.booking_cutoff_minutes);
      setField(svcForm, "requires_intake", s.requires_intake);
      setField(svcForm, "sort_order", s.sort_order);
      setText($(root, "[data-svc-legend]"), "Edit service");
      setText($(root, "[data-svc-save]"), "Save service");
      show($(root, "[data-svc-cancel]"), true);
    }

    async function saveService() {
      var e = selectedExpert();
      if (!e) return;
      var isFree = checkedOf(svcForm, "is_free");
      var fields = {
        title: valueOf(svcForm, "title"),
        summary: valueOf(svcForm, "summary"),
        category: valueOf(svcForm, "category"),
        service_kind: valueOf(svcForm, "service_kind"),
        duration_minutes: valueOf(svcForm, "duration_minutes"),
        buffer_minutes: valueOf(svcForm, "buffer_minutes") || "0",
        is_free: isFree,
        booking_window_days: valueOf(svcForm, "booking_window_days"),
        booking_cutoff_minutes: valueOf(svcForm, "booking_cutoff_minutes"),
        requires_intake: checkedOf(svcForm, "requires_intake"),
        legal_entity_id: valueOf(svcForm, "legal_entity_id"),
        sort_order: valueOf(svcForm, "sort_order") || "0"
      };
      if (!isFree) fields.fee_rupees = valueOf(svcForm, "fee_rupees");
      if (!fields.title || !fields.duration_minutes) {
        fail("Enter the service title and duration.");
        return;
      }
      var s = state.editService;
      var body;
      if (s) {
        body = await write("update_service", { id: s.id, fields: fields, expected_updated_at: s.updated_at }, "Service saved.");
        if (!body) return;
        var notes = [];
        if (body.fee_approval_withdrawn) notes.push("the fee changed, so its approval was withdrawn");
        if (body.deactivated) notes.push("the service was taken off sale");
        await refresh("Service saved" + (notes.length ? "; " + notes.join(" and ") : "") + ".");
        return;
      }
      body = await write("add_service", { expert_id: e.id, fields: fields }, "Service added (inactive).");
      if (body) await refresh("Service added (inactive).");
    }

    async function setServiceActive(s, active) {
      var body = await write("set_service_active", { id: s.id, active: active, expected_updated_at: s.updated_at }, "");
      if (body) await refresh(active ? "Service activated." : "Service deactivated.");
    }

    async function approveFee(s) {
      var body = await write("approve_fee", { id: s.id, expected_updated_at: s.updated_at }, "");
      if (body) await refresh("Fee approved.");
    }

    // ---- availability ----

    function renderRules(rows) {
      show($(root, "[data-rule-empty]"), !rows.length);
      renderRows(
        $(root, "[data-rule-rows]"),
        rows,
        function (r) {
          return [
            ["Day", WEEKDAYS[r.weekday] || r.weekday],
            ["Hours", r.start_local + "–" + r.end_local],
            ["Time zone", r.timezone],
            ["Slot kind", label(SLOT_LABELS, r.slot_kind)],
            ["Dates", (r.valid_from || "any") + " to " + (r.valid_until || "any")],
            ["Active", r.is_active ? "Yes" : "No"]
          ];
        },
        function (r) {
          return [
            actionButton("Edit", "Edit " + WEEKDAYS[r.weekday] + " " + r.start_local, function () { editRule(r); }),
            actionButton("Remove", "Remove " + WEEKDAYS[r.weekday] + " " + r.start_local, function () { removeRule(r); })
          ];
        }
      );
      resetRuleForm();
    }

    function resetRuleForm() {
      state.editRule = null;
      ["start_local", "end_local", "timezone", "valid_from", "valid_until"].forEach(function (n) {
        setField(ruleForm, n, "");
      });
      setField(ruleForm, "weekday", "1");
      setField(ruleForm, "slot_kind", "any");
      setField(ruleForm, "is_active", true);
      setText($(root, "[data-rule-legend]"), "Add a rule");
      setText($(root, "[data-rule-save]"), "Add rule");
      show($(root, "[data-rule-cancel]"), false);
    }

    function editRule(r) {
      state.editRule = r;
      setField(ruleForm, "weekday", r.weekday);
      setField(ruleForm, "start_local", r.start_local);
      setField(ruleForm, "end_local", r.end_local);
      setField(ruleForm, "timezone", r.timezone);
      setField(ruleForm, "slot_kind", r.slot_kind);
      setField(ruleForm, "valid_from", r.valid_from);
      setField(ruleForm, "valid_until", r.valid_until);
      setField(ruleForm, "is_active", r.is_active);
      setText($(root, "[data-rule-legend]"), "Edit rule");
      setText($(root, "[data-rule-save]"), "Save rule");
      show($(root, "[data-rule-cancel]"), true);
    }

    async function saveRule() {
      var e = selectedExpert();
      if (!e) return;
      var fields = {
        weekday: valueOf(ruleForm, "weekday"),
        start_local: valueOf(ruleForm, "start_local"),
        end_local: valueOf(ruleForm, "end_local"),
        timezone: valueOf(ruleForm, "timezone"),
        slot_kind: valueOf(ruleForm, "slot_kind"),
        valid_from: valueOf(ruleForm, "valid_from"),
        valid_until: valueOf(ruleForm, "valid_until"),
        is_active: checkedOf(ruleForm, "is_active")
      };
      if (!fields.start_local || !fields.end_local) {
        fail("Enter the start and end times.");
        return;
      }
      var r = state.editRule;
      var body = r
        ? await write("update_rule", { id: r.id, fields: fields, expected_updated_at: r.updated_at }, "Rule saved.")
        : await write("add_rule", { expert_id: e.id, fields: fields }, "Rule added.");
      if (body) await refresh(r ? "Rule saved." : "Rule added.");
    }

    async function removeRule(r) {
      var body = await write("remove_rule", { id: r.id, expected_updated_at: r.updated_at }, "");
      if (body) await refresh("Rule removed.");
    }

    // ---- calendar blocks ----

    function renderBlocks(rows) {
      show($(root, "[data-block-empty]"), !rows.length);
      renderRows(
        $(root, "[data-block-rows]"),
        rows,
        function (b) {
          return [
            ["Kind", label(BLOCK_LABELS, b.block_kind)],
            ["From", shortDate(b.starts_at) + " UTC"],
            ["To", shortDate(b.ends_at) + " UTC"],
            ["Status", label(BLOCK_STATUS_LABELS, b.status)]
          ];
        },
        function (b) {
          var out = [];
          if (b.status === "requested") {
            out.push(actionButton("Approve", "Approve block from " + shortDate(b.starts_at), function () { blockAction(b, "approve_block"); }, false));
          }
          if (b.status !== "cancelled") {
            out.push(actionButton("Cancel block", "Cancel block from " + shortDate(b.starts_at), function () { blockAction(b, "cancel_block"); }));
          }
          return out;
        }
      );
    }

    async function saveBlock() {
      var e = selectedExpert();
      if (!e) return;
      var payload = {
        expert_id: e.id,
        block_kind: valueOf(blockForm, "block_kind"),
        starts_at: valueOf(blockForm, "starts_at"),
        ends_at: valueOf(blockForm, "ends_at")
      };
      if (!payload.starts_at || !payload.ends_at) {
        fail("Enter when the block starts and ends.");
        return;
      }
      var warning = $(root, "[data-block-warning]");
      show(warning, false);
      var body = await write("add_block", payload, "Block added as requested.");
      if (!body) return;
      setField(blockForm, "starts_at", "");
      setField(blockForm, "ends_at", "");
      await refresh("Block added as requested.");
      if (body.warning) {
        setText(warning, body.warning);
        show(warning, true);
      }
    }

    async function blockAction(b, action) {
      var body = await write(action, { id: b.id, expected_updated_at: b.updated_at }, "");
      if (body) await refresh(action === "approve_block" ? "Block approved." : "Block cancelled.");
    }

    // ---- settings ----

    function renderSettings(body) {
      state.settings = body;
      var box = $(root, "[data-settings-fields]");
      clear(box);
      Object.keys(SETTINGS_LABELS).forEach(function (key) {
        var range = (body.ranges && body.ranges[key]) || [0, 0];
        var wrap = make(doc, "label", SETTINGS_LABELS[key] + " (" + range[0] + " to " + range[1] + ")");
        var input = doc.createElement("input");
        input.type = "number";
        input.name = key;
        input.setAttribute("min", String(range[0]));
        input.setAttribute("max", String(range[1]));
        input.setAttribute("step", "1");
        input.value = body.settings && body.settings[key] != null ? String(body.settings[key]) : "";
        wrap.appendChild(input);
        box.appendChild(wrap);
      });
      setText($(root, "[data-settings-medical]"), body.medical ? body.medical.notice : "");
      setText($(root, "[data-retention-notice]"), body.retention ? body.retention.notice : "");
      renderRows(
        $(root, "[data-retention-rows]"),
        (body.retention && body.retention.rows) || [],
        function (r) {
          return [
            ["Record type", String(r.record_type).replace(/_/g, " ")],
            ["Keep for", r.retention_days ? r.retention_days + " days" : "Not decided"],
            ["Automatic deletion", "Off"]
          ];
        },
        null
      );
    }

    async function loadSettings() {
      say("Loading settings…");
      var res = await AuthApi.adminExpertsGet({ view: "settings" });
      if (!okResult(res)) {
        if (authFailure(res)) return;
        say("");
        fail(messageOf(res, "Settings could not load. Try again."));
        return;
      }
      renderSettings(bodyOf(res));
      say("");
    }

    async function saveSettings() {
      if (!state.settings) return;
      var fields = {};
      Object.keys(SETTINGS_LABELS).forEach(function (key) {
        var v = valueOf(settingsForm, key);
        if (v !== "" && String(state.settings.settings[key]) !== v) fields[key] = v;
      });
      if (!Object.keys(fields).length) {
        say("Nothing changed.");
        return;
      }
      var body = await write("update_settings", { fields: fields, expected_updated_at: state.settings.updated_at }, "Settings saved.");
      if (body) {
        renderSettings(body);
        say("Settings saved.");
      }
    }

    // ---- boot ----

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
        setText(mfaStatus, data.mfa_enrolled ? "Enter a 6-digit authenticator code." : "Enroll an authenticator app, then confirm with a code.");
        return;
      }
      show(gate, false);
      show(mfaBox, false);
      show(consoleEl, true);
      if (await loadList()) switchTab("experts");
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

    $$(root, "[data-tab]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchTab(btn.getAttribute("data-tab"));
      });
    });

    if (picker) {
      picker.addEventListener("change", function () {
        if (picker.value) selectExpert(picker.value);
      });
    }

    function onSubmit(form, fn) {
      if (!form) return;
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        fn();
      });
    }

    function onClick(sel, fn) {
      var el = $(root, sel);
      if (el) {
        el.addEventListener("click", function () {
          if (!el.disabled) fn();
        });
      }
    }

    onClick("[data-new-expert]", openNewExpert);
    onClick("[data-close-expert]", function () {
      state.editorOpen = false;
      state.creating = false;
      renderEditor();
    });
    onClick("[data-member-check]", checkMember);
    onClick("[data-member-link]", linkMember);
    onClick("[data-status-save]", changeStatus);
    onClick("[data-cred-cancel]", resetCredentialForm);
    onClick("[data-svc-cancel]", resetServiceForm);
    onClick("[data-rule-cancel]", resetRuleForm);
    onSubmit(expertForm, saveExpert);
    onSubmit(credForm, saveCredential);
    onSubmit(svcForm, saveService);
    onSubmit(ruleForm, saveRule);
    onSubmit(blockForm, saveBlock);
    onSubmit(settingsForm, saveSettings);

    return { ready: boot(), state: state };
  }

  return {
    mount: mount,
    feeText: feeText,
    STATUS_MOVES: STATUS_MOVES,
    SETTINGS_LABELS: SETTINGS_LABELS
  };
});
