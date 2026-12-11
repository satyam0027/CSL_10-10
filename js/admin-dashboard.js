/**
 * Protected /app/admin/dashboard/ settings console.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAdminDashboard = api;
    if (root.document && root.document.readyState !== "loading") {
      api.mount(root.document);
    } else if (root.document) {
      root.document.addEventListener("DOMContentLoaded", function () {
        api.mount(root.document);
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthApi) {
  function $(root, sel) {
    return root.querySelector(sel);
  }

  function setText(el, value) {
    if (el) el.textContent = value == null ? "" : String(value);
  }

  function show(el, on) {
    if (el) el.hidden = !on;
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fillPractices(select, practices) {
    if (!select) return;
    var current = select.value;
    select.innerHTML = '<option value="">Select a practice</option>';
    (practices || []).forEach(function (p) {
      var opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.title + (p.slug ? " (" + p.slug + ")" : "");
      select.appendChild(opt);
    });
    if (current) select.value = current;
  }

  function renderFeatured(list, rows) {
    if (!list) return;
    list.innerHTML = "";
    if (!rows || !rows.length) {
      list.innerHTML = "<li class=\"app-note\">No upcoming featured days.</li>";
      return;
    }
    rows.forEach(function (row) {
      var li = document.createElement("li");
      li.innerHTML =
        "<strong>" +
        escapeHtml(row.schedule_date) +
        "</strong> · practice " +
        escapeHtml(row.practice_id || "—") +
        (row.headline ? " · " + escapeHtml(row.headline) : "") +
        (row.is_published === false ? " · unpublished" : "");
      list.appendChild(li);
    });
  }

  function renderAnnouncements(list, rows) {
    if (!list) return;
    list.innerHTML = "";
    (rows || []).slice(0, 5).forEach(function (row) {
      var li = document.createElement("li");
      li.innerHTML =
        "<strong>" +
        escapeHtml(row.title) +
        "</strong> · " +
        escapeHtml(row.slug) +
        (row.is_published ? " · published" : " · draft");
      list.appendChild(li);
    });
  }

  function renderSections(list, rows, onToggle) {
    if (!list) return;
    list.innerHTML = "";
    (rows || []).forEach(function (row) {
      var li = document.createElement("li");
      li.className = "admin-toggle-row";
      var label = document.createElement("span");
      label.textContent = (row.title || row.section_key) + " (" + row.section_key + ")";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "app-btn app-btn-quiet";
      var enabled = row.is_enabled !== false;
      btn.textContent = enabled ? "On — turn off" : "Off — turn on";
      btn.addEventListener("click", function () {
        onToggle(row.section_key, !enabled, row.title, row.sort_order);
      });
      li.appendChild(label);
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function renderModules(list, rows, onSave) {
    if (!list) return;
    list.innerHTML = "";
    var keys = ["checkin", "experts", "academy", "mentorship", "programs", "daily"];
    var byKey = {};
    (rows || []).forEach(function (row) {
      byKey[row.module_key] = row;
    });
    keys.forEach(function (key) {
      var row = byKey[key] || { module_key: key, status: "coming_soon", label: key };
      var li = document.createElement("li");
      li.className = "admin-toggle-row";
      var label = document.createElement("span");
      label.textContent = (row.label || key) + " (" + key + ")";
      var select = document.createElement("select");
      ["available", "coming_soon", "enquiry", "maintenance", "disabled"].forEach(function (st) {
        var opt = document.createElement("option");
        opt.value = st;
        opt.textContent = st;
        if (row.status === st) opt.selected = true;
        select.appendChild(opt);
      });
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "app-btn app-btn-quiet";
      btn.textContent = "Save";
      btn.addEventListener("click", function () {
        onSave(key, select.value, row.label || key);
      });
      li.appendChild(label);
      li.appendChild(select);
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function renderRecs(list, rows, onDeactivate) {
    if (!list) return;
    list.innerHTML = "";
    (rows || []).slice(0, 40).forEach(function (row) {
      var li = document.createElement("li");
      li.className = "admin-toggle-row";
      var text = document.createElement("span");
      text.textContent =
        row.map_key +
        " · " +
        row.source_kind +
        ":" +
        row.source_value +
        " → " +
        row.target_kind +
        ":" +
        row.target_ref +
        " (w" +
        (row.weight || 0) +
        ")" +
        (row.is_active === false ? " · inactive" : "");
      li.appendChild(text);
      if (row.is_active !== false) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "app-btn app-btn-quiet is-danger";
        btn.textContent = "Deactivate";
        btn.addEventListener("click", function () {
          onDeactivate(row);
        });
        li.appendChild(btn);
      }
      list.appendChild(li);
    });
  }

  async function loadConsole(root) {
    var status = $(root, "[data-admin-status]");
    setText(status, "Loading…");
    var data = await AuthApi.adminSettingsOverview();
    if (!data.ok) {
      setText(status, data.message || data.error || "Unable to load settings.");
      return data;
    }

    fillPractices($(root, "[data-admin-practice-select]"), data.practices);
    renderFeatured($(root, "[data-admin-featured-list]"), data.featured);
    renderAnnouncements($(root, "[data-admin-announcement-list]"), data.announcements);

    renderSections($(root, "[data-admin-sections-list]"), data.sections, async function (
      sectionKey,
      isEnabled,
      title,
      sortOrder
    ) {
      setText(status, "Saving section…");
      var result = await AuthApi.adminSettingsAction("set_section", {
        section_key: sectionKey,
        is_enabled: isEnabled,
        title: title,
        sort_order: sortOrder
      });
      if (!result.ok) {
        setText(status, result.message || result.error || "Section save failed.");
        return;
      }
      setText(status, "Section updated.");
      await loadConsole(root);
    });

    renderModules($(root, "[data-admin-modules-list]"), data.modules, async function (
      moduleKey,
      moduleStatus,
      label
    ) {
      setText(status, "Saving module status…");
      var result = await AuthApi.adminSettingsAction("set_module_status", {
        module_key: moduleKey,
        status: moduleStatus,
        label: label
      });
      if (!result.ok) {
        setText(status, result.message || result.error || "Module save failed.");
        return;
      }
      setText(status, "Module status updated.");
      await loadConsole(root);
    });

    renderRecs($(root, "[data-admin-rec-list]"), data.recommendations, async function (row) {
      setText(status, "Deactivating…");
      var result = await AuthApi.adminSettingsAction("set_recommendation", {
        map_key: row.map_key,
        source_kind: row.source_kind,
        source_value: row.source_value,
        target_kind: row.target_kind,
        target_ref: row.target_ref,
        deactivate: true
      });
      if (!result.ok) {
        setText(status, result.message || result.error || "Deactivate failed.");
        return;
      }
      setText(status, "Mapping deactivated.");
      await loadConsole(root);
    });

    var featuredForm = $(root, "[data-admin-featured-form]");
    if (featuredForm && !featuredForm.getAttribute("data-bound")) {
      featuredForm.setAttribute("data-bound", "1");
      var dateInput = featuredForm.querySelector('[name="schedule_date"]');
      if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().slice(0, 10);
      }
    }

    setText(status, "Ready.");
    return data;
  }

  async function boot(root) {
    if (!AuthApi) return;
    var gate = $(root, "[data-admin-gate]");
    var mfaBox = $(root, "[data-admin-mfa]");
    var consoleEl = $(root, "[data-admin-console]");
    var gateMsg = $(root, "[data-admin-gate-msg]");
    var mfaStatus = $(root, "[data-admin-mfa-status]");

    var me = await AuthApi.getMe();
    var data = (me && me.data) || me || {};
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
        data.mfa_enrolled
          ? "Enter a 6-digit authenticator code."
          : "Enroll an authenticator app, then confirm with a code."
      );
      return;
    }

    show(gate, false);
    show(mfaBox, false);
    show(consoleEl, true);
    var loaded = await loadConsole(root);
    if (loaded && (loaded.error === "forbidden" || loaded.status === 403)) {
      show(consoleEl, false);
      show(gate, true);
      setText(gateMsg, "Admin content permission is required for dashboard settings.");
    }
  }

  function mount(doc) {
    var root = doc.querySelector("[data-admin-dashboard]");
    if (!root || !AuthApi) return;

    var pendingSecret = null;

    var enrollBtn = $(root, "[data-admin-mfa-enroll]");
    if (enrollBtn) {
      enrollBtn.addEventListener("click", async function () {
        var start = await AuthApi.mfaEnrollStart();
        var status = $(root, "[data-admin-mfa-status]");
        var otpauth = $(root, "[data-admin-otpauth]");
        if (!start.ok) {
          setText(status, start.message || start.error || "Enrollment failed.");
          return;
        }
        pendingSecret = start.secret;
        show(otpauth, true);
        setText(otpauth, start.otpauth_url || start.secret);
        setText(status, "Scan the otpauth URL in your authenticator, then confirm below.");
      });
    }

    var verifyForm = $(root, "[data-admin-mfa-verify-form]");
    if (verifyForm) {
      verifyForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var code = new FormData(verifyForm).get("code");
        var status = $(root, "[data-admin-mfa-status]");
        var result;
        if (pendingSecret) {
          result = await AuthApi.mfaEnrollConfirm({ secret: pendingSecret, code: code });
        } else {
          result = await AuthApi.mfaVerify({ code: code });
        }
        if (!result.ok) {
          setText(status, result.message || result.error || "Invalid code.");
          return;
        }
        pendingSecret = null;
        await boot(root);
      });
    }

    var featuredForm = $(root, "[data-admin-featured-form]");
    if (featuredForm) {
      featuredForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var status = $(root, "[data-admin-status]");
        var data = new FormData(featuredForm);
        setText(status, "Saving featured day…");
        var result = await AuthApi.adminSettingsAction("set_featured", {
          schedule_date: data.get("schedule_date"),
          practice_id: data.get("practice_id"),
          headline: data.get("headline") || null,
          is_published: true
        });
        if (!result.ok) {
          setText(status, result.message || result.error || "Featured save failed.");
          return;
        }
        setText(status, "Featured day saved.");
        await loadConsole(root);
      });
    }

    var annForm = $(root, "[data-admin-announcement-form]");
    if (annForm) {
      annForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var status = $(root, "[data-admin-status]");
        var data = new FormData(annForm);
        setText(status, "Saving announcement…");
        var result = await AuthApi.adminSettingsAction("set_announcement", {
          slug: data.get("slug"),
          title: data.get("title"),
          body: data.get("body"),
          is_published: data.get("is_published") !== "false",
          audience: data.get("audience") || "all_members"
        });
        if (!result.ok) {
          setText(status, result.message || result.error || "Announcement save failed.");
          return;
        }
        setText(status, "Announcement saved.");
        await loadConsole(root);
      });
    }

    var recForm = $(root, "[data-admin-rec-form]");
    if (recForm) {
      recForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var status = $(root, "[data-admin-status]");
        var data = new FormData(recForm);
        setText(status, "Saving mapping…");
        var result = await AuthApi.adminSettingsAction("set_recommendation", {
          map_key: data.get("map_key"),
          source_kind: data.get("source_kind"),
          source_value: data.get("source_value"),
          target_kind: data.get("target_kind"),
          target_ref: data.get("target_ref"),
          weight: Number(data.get("weight") || 0),
          is_active: true
        });
        if (!result.ok) {
          setText(status, result.message || result.error || "Mapping save failed.");
          return;
        }
        setText(status, "Recommendation mapping saved.");
        await loadConsole(root);
      });
    }

    boot(root);
  }

  return { mount: mount, loadConsole: loadConsole };
});
