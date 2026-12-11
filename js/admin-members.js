/**
 * Protected /app/admin/members/ console.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAdminMembers = api;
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
    if (el) el.textContent = value == null ? "—" : String(value);
  }

  function formatDate(iso) {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric"
      });
    } catch (e) {
      return "—";
    }
  }

  function formFilters(form) {
    var data = new FormData(form);
    return {
      q: data.get("q") || "",
      display_id: data.get("display_id") || "",
      contact: data.get("contact") || "",
      created_from: data.get("created_from") || "",
      created_to: data.get("created_to") || "",
      country_code: data.get("country_code") || "",
      source: data.get("source") || "",
      status: data.get("status") || "",
      product: data.get("product") || ""
    };
  }

  function show(el, on) {
    if (el) el.hidden = !on;
  }

  function downloadJson(filename, payload) {
    var blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json"
    });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderRows(tbody, rows, onAction) {
    tbody.innerHTML = "";
    (rows || []).forEach(function (row) {
      var tr = document.createElement("tr");
      tr.innerHTML =
        "<td>" +
        escapeHtml(row.display_id) +
        "</td><td>" +
        escapeHtml(row.display_name || "—") +
        "</td><td>" +
        escapeHtml(row.status) +
        "</td><td>" +
        escapeHtml(row.country_code || "—") +
        "</td><td>" +
        escapeHtml(row.registration_source || "—") +
        "</td><td>" +
        escapeHtml(formatDate(row.created_at)) +
        "</td><td>" +
        (row.paid ? "Yes" : "No") +
        '</td><td class="admin-row-actions"></td>';
      var actions = tr.querySelector(".admin-row-actions");
      if (row.status === "active") {
        var suspend = document.createElement("button");
        suspend.type = "button";
        suspend.className = "is-danger";
        suspend.textContent = "Suspend";
        suspend.addEventListener("click", function () {
          onAction("suspend", row.display_id);
        });
        actions.appendChild(suspend);
      } else if (row.status === "suspended") {
        var restore = document.createElement("button");
        restore.type = "button";
        restore.textContent = "Restore";
        restore.addEventListener("click", function () {
          onAction("restore", row.display_id);
        });
        actions.appendChild(restore);
      }
      tbody.appendChild(tr);
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function loadConsole(root, filters) {
    var status = $(root, "[data-admin-status]");
    var data = await AuthApi.adminMembers(filters || {});
    if (!data.ok) {
      setText(status, data.message || data.error || "Unable to load members.");
      return data;
    }
    setText($(root, "[data-total-members]"), data.totals.members);
    setText($(root, "[data-total-verified]"), data.totals.verified);
    setText($(root, "[data-total-active]"), data.totals.active);
    setText($(root, "[data-total-paid]"), data.totals.paid);
    setText($(root, "[data-admin-count]"), "(" + data.total + ")");
    show($(root, "[data-admin-empty]"), !data.members.length);
    show($(root, "[data-admin-export]"), !!data.can_export);
    show($(root, "[data-admin-marketing]"), !!data.can_export);
    renderRows($(root, "[data-admin-rows]"), data.members, async function (action, displayId) {
      setText(status, action === "suspend" ? "Suspending…" : "Restoring…");
      var result =
        action === "suspend"
          ? await AuthApi.adminSuspendMember(displayId)
          : await AuthApi.adminRestoreMember(displayId);
      if (!result.ok) {
        setText(status, result.message || result.error || "Action failed.");
        return;
      }
      setText(status, action === "suspend" ? "Member suspended." : "Member restored.");
      await loadConsole(root, formFilters($(root, "[data-admin-search-form]")));
    });
    setText(status, "");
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
    var loaded = await loadConsole(root, {});
    if (loaded && loaded.error === "forbidden") {
      show(consoleEl, false);
      show(gate, true);
      setText(gateMsg, "Your account does not have members console permission (support or privacy).");
    }
  }

  function mount(doc) {
    var root = doc.querySelector("[data-admin-members]");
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

    var searchForm = $(root, "[data-admin-search-form]");
    if (searchForm) {
      searchForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        await loadConsole(root, formFilters(searchForm));
      });
    }

    var exportBtn = $(root, "[data-admin-export]");
    if (exportBtn) {
      exportBtn.addEventListener("click", async function () {
        var status = $(root, "[data-admin-status]");
        setText(status, "Exporting…");
        var result = await AuthApi.adminExportMembers(formFilters(searchForm));
        if (!result.ok) {
          setText(status, result.message || result.error || "Export denied.");
          return;
        }
        downloadJson("members-export.json", result);
        setText(status, "Exported " + result.row_count + " rows (audit logged).");
        var preview = $(root, "[data-admin-export-preview]");
        show(preview, true);
        setText(preview, JSON.stringify(result.rows.slice(0, 5), null, 2));
      });
    }

    var marketingForm = $(root, "[data-admin-marketing-form]");
    if (marketingForm) {
      marketingForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var status = $(root, "[data-admin-status]");
        var channel = new FormData(marketingForm).get("channel");
        setText(status, "Preparing marketing export…");
        var result = await AuthApi.adminMarketingExport(channel);
        if (!result.ok) {
          setText(status, result.message || result.error || "Export denied.");
          return;
        }
        downloadJson("marketing-export-" + channel + ".json", result);
        setText(
          status,
          "Marketing export: " + result.row_count + " consented contacts (audit logged)."
        );
      });
    }

    boot(root);
  }

  return { mount: mount, loadConsole: loadConsole };
});
