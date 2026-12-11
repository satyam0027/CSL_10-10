/**
 * /app/account/ — Overview, Activity, Settings. Private account, not a public profile.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi, root && root.CSLAuthReturn);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAccount = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthApi, AuthReturn) {
  var AGE_LABELS = {
    "18-24": "18–24",
    "25-34": "25–34",
    "35-44": "35–44",
    "45-54": "45–54",
    "55-64": "55–64",
    "65-plus": "65+",
    prefer_not_to_say: "Prefer not to say"
  };

  var GENDER_LABELS = {
    woman: "Woman",
    man: "Man",
    non_binary: "Non-binary",
    prefer_not_to_say: "Prefer not to say",
    self_describe: "Prefer to self-describe"
  };

  var SOURCE_LABELS = {
    web_register: "Web registration",
    web_login_upgrade: "Web login upgrade",
    admin: "Admin",
    import: "Import"
  };

  function $(root, sel) {
    return root.querySelector(sel);
  }

  function formatWhen(iso) {
    if (!iso) return "—";
    try {
      var d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "—";
      return d.toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch (e) {
      return "—";
    }
  }

  function setText(el, value) {
    if (el) el.textContent = value == null || value === "" ? "—" : String(value);
  }

  function loginHref() {
    var path = "/app/account/";
    if (AuthReturn && AuthReturn.withReturnParam) {
      return AuthReturn.withReturnParam("/app/login/index.html", path);
    }
    return "/app/login/index.html?return=" + encodeURIComponent(path);
  }

  function registerHref() {
    var path = "/app/account/";
    if (AuthReturn && AuthReturn.withReturnParam) {
      return AuthReturn.withReturnParam("/app/register/index.html", path);
    }
    return "/app/register/index.html?return=" + encodeURIComponent(path);
  }

  function showSignedOut(root) {
    var gate = $(root, "[data-account-signed-out]");
    var panels = $(root, "[data-account-signed-in]");
    if (gate) gate.hidden = false;
    if (panels) panels.hidden = true;
    var login = $(root, "[data-account-login]");
    var register = $(root, "[data-account-register]");
    if (login) login.setAttribute("href", loginHref());
    if (register) register.setAttribute("href", registerHref());
  }

  function showSignedIn(root) {
    var gate = $(root, "[data-account-signed-out]");
    var panels = $(root, "[data-account-signed-in]");
    if (gate) gate.hidden = true;
    if (panels) panels.hidden = false;
  }

  function fillIdentity(root, member) {
    setText($(root, "[data-account-name]"), member.display_name || "Member");
    setText(
      $(root, "[data-account-member-type]"),
      member.member_type_label || "Free Member"
    );
    setText($(root, "[data-account-member-id]"), member.display_id || "—");
    setText($(root, "[data-account-status]"), member.status || "—");
    setText($(root, "[data-account-created]"), formatWhen(member.created_at));
    setText($(root, "[data-account-last-login]"), formatWhen(member.last_login_at));
    setText(
      $(root, "[data-account-reg-source]"),
      SOURCE_LABELS[member.registration_source] || member.registration_source || "—"
    );
  }

  function fillView(root, member) {
    setText($(root, "[data-profile-view-name]"), member.display_name);
    setText(
      $(root, "[data-profile-view-age]"),
      AGE_LABELS[member.age_group] || member.age_group
    );
    setText(
      $(root, "[data-profile-view-gender]"),
      GENDER_LABELS[member.gender] || member.gender
    );
    setText($(root, "[data-profile-view-city]"), member.city);
    setText($(root, "[data-profile-view-locale]"), member.locale);
  }

  function fillForm(root, member) {
    var form = $(root, "[data-account-profile-form]");
    if (!form) return;
    if (form.elements.display_name) form.elements.display_name.value = member.display_name || "";
    if (form.elements.age_group) form.elements.age_group.value = member.age_group || "";
    if (form.elements.gender) form.elements.gender.value = member.gender || "";
    if (form.elements.city) form.elements.city.value = member.city || "";
  }

  function setEditing(root, editing) {
    var view = $(root, "[data-account-profile-view]");
    var edit = $(root, "[data-account-profile-edit]");
    if (view) view.hidden = !!editing;
    if (edit) edit.hidden = !editing;
  }

  function bindTabs(root) {
    var tabs = root.querySelectorAll("[data-account-tab]");
    var panels = root.querySelectorAll("[data-account-panel]");
    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        var id = tab.getAttribute("data-account-tab");
        tabs.forEach(function (t) {
          var on = t === tab;
          t.classList.toggle("is-active", on);
          t.setAttribute("aria-selected", on ? "true" : "false");
          t.setAttribute("tabindex", on ? "0" : "-1");
        });
        panels.forEach(function (panel) {
          var match = panel.getAttribute("data-account-panel") === id;
          panel.hidden = !match;
        });
      });
    });
  }

  async function saveProfile(root, form) {
    var status = $(root, "[data-account-profile-status]");
    if (status) {
      status.hidden = false;
      status.textContent = "Saving…";
    }
    if (!AuthApi || !AuthApi.patchMemberMe) {
      if (status) status.textContent = "Profile saving is unavailable.";
      return;
    }
    var payload = {
      display_name: form.elements.display_name ? form.elements.display_name.value : "",
      age_group: form.elements.age_group ? form.elements.age_group.value || null : null,
      gender: form.elements.gender ? form.elements.gender.value || null : null,
      city: form.elements.city ? form.elements.city.value : ""
    };
    var result = await AuthApi.patchMemberMe(payload);
    if (!result.ok || !result.data || !result.data.member) {
      if (status) {
        status.textContent =
          (result.data && result.data.message) || "Could not save profile. Please try again.";
      }
      return;
    }
    fillIdentity(root, result.data.member);
    fillView(root, result.data.member);
    fillForm(root, result.data.member);
    setEditing(root, false);
    if (status) status.textContent = "Profile saved.";
  }

  async function signOut(root) {
    var status = $(root, "[data-account-settings-status]");
    if (status) {
      status.hidden = false;
      status.textContent = "Signing out…";
    }
    try {
      if (AuthApi && AuthApi.signOut) {
        await AuthApi.signOut();
      } else if (AuthApi && AuthApi.logout) {
        await AuthApi.logout();
      }
    } catch (_err) {
      /* still leave the shell */
    }
    showSignedOut(root);
    var login = $(root, "[data-account-login]");
    var loginHref = (login && login.getAttribute("href")) || "../login/index.html";
    window.location.replace(loginHref);
  }

  function fillPreferences(root, preferences) {
    var form = $(root, "[data-account-prefs-form]");
    if (!form || !preferences) return;
    ["wellness_emails", "daily_practice_reminders", "course_program_offers", "optional_analytics"].forEach(
      function (key) {
        var input = form.querySelector('[data-pref-key="' + key + '"]');
        if (input) input.checked = !!preferences[key];
      }
    );
    // WhatsApp delivery is not available yet — keep control disabled.
    var wa = form.querySelector('[data-pref-key="whatsapp_updates"]');
    if (wa) {
      wa.checked = false;
      wa.disabled = true;
    }
    if (typeof globalThis !== "undefined" && globalThis.CSLAnalytics) {
      globalThis.CSLAnalytics.setOptionalAnalyticsAllowed(!!preferences.optional_analytics);
    }
  }

  async function savePreferences(root, form) {
    var status = $(root, "[data-account-prefs-status]");
    if (status) {
      status.hidden = false;
      status.textContent = "Saving preferences…";
    }
    if (!AuthApi || !AuthApi.patchPreferences) {
      if (status) status.textContent = "Preferences are unavailable.";
      return;
    }
    var preferences = {};
    form.querySelectorAll("[data-pref-key]").forEach(function (input) {
      if (input.disabled) return;
      preferences[input.getAttribute("data-pref-key")] = !!input.checked;
    });
    preferences.whatsapp_updates = false;
    var result = await AuthApi.patchPreferences({ preferences: preferences, source: "account_settings" });
    if (!result.ok || !result.data || !result.data.preferences) {
      if (status) status.textContent = "Could not save preferences. Please try again.";
      return;
    }
    fillPreferences(root, result.data.preferences);
    if (typeof globalThis !== "undefined" && globalThis.CSLAnalytics) {
      globalThis.CSLAnalytics.setOptionalAnalyticsAllowed(
        !!result.data.preferences.optional_analytics
      );
    }
    if (status) {
      status.textContent =
        "Preferences saved. Each change is stored in consent history. Withdrawal stops that communication.";
    }
  }

  function fillReminders(root, reminders) {
    var form = $(root, "[data-account-reminders-form]");
    if (!form || !reminders) return;
    var channel = form.querySelector("[data-reminder-channel]");
    var time = form.querySelector("[data-reminder-time]");
    var language = form.querySelector("[data-reminder-language]");
    var consent = form.querySelector("[data-reminder-consent]");
    if (channel) channel.value = reminders.channel || "none";
    if (time) {
      time.value = reminders.reminder_time ? String(reminders.reminder_time).slice(0, 5) : "";
    }
    if (language) language.value = reminders.language || "en";
    if (consent) consent.checked = !!reminders.reminder_consent;
  }

  async function saveReminders(root, form) {
    var status = $(root, "[data-account-reminders-status]");
    if (status) {
      status.hidden = false;
      status.textContent = "Saving reminders…";
    }
    if (!AuthApi || !AuthApi.patchReminderPreferences) {
      if (status) status.textContent = "Reminders are unavailable.";
      return;
    }
    var channelEl = form.querySelector("[data-reminder-channel]");
    var timeEl = form.querySelector("[data-reminder-time]");
    var langEl = form.querySelector("[data-reminder-language]");
    var consentEl = form.querySelector("[data-reminder-consent]");
    var result = await AuthApi.patchReminderPreferences({
      reminders: {
        channel: channelEl ? channelEl.value : "none",
        reminder_time: timeEl ? timeEl.value : null,
        language: langEl ? langEl.value : "en",
        reminder_consent: !!(consentEl && consentEl.checked)
      }
    });
    if (!result.ok || !result.data || !result.data.reminders) {
      if (status) {
        status.textContent =
          (result.data && result.data.message) || "Could not save reminders. Please try again.";
      }
      return;
    }
    fillReminders(root, result.data.reminders);
    if (status) status.textContent = "Reminders saved.";
  }

  function setPrivacyStatus(root, message) {
    var status = $(root, "[data-account-privacy-status]");
    if (!status) return;
    status.hidden = false;
    status.textContent = message;
  }

  function showPrivacyPanel(root, html) {
    var panel = $(root, "[data-privacy-panel]");
    if (!panel) return;
    panel.hidden = false;
    panel.innerHTML = html;
  }

  async function handlePrivacyAction(root, action) {
    if (!AuthApi) return;
    if (action === "view_my_data") {
      var dataRes = await AuthApi.getPrivacy("data");
      if (!dataRes.ok || !dataRes.data || !dataRes.data.data) {
        setPrivacyStatus(root, "Could not load your data summary.");
        return;
      }
      var d = dataRes.data.data;
      showPrivacyPanel(
        root,
        "<h4>My data</h4><dl class=\"app-account-fields\">" +
          "<div><dt>Member ID</dt><dd>" +
          (d.display_id || "—") +
          "</dd></div>" +
          "<div><dt>Name</dt><dd>" +
          (d.display_name || "—") +
          "</dd></div>" +
          "<div><dt>Status</dt><dd>" +
          (d.status || "—") +
          "</dd></div>" +
          "<div><dt>Created</dt><dd>" +
          formatWhen(d.created_at) +
          "</dd></div>" +
          "<div><dt>Last login</dt><dd>" +
          formatWhen(d.last_login_at) +
          "</dd></div>" +
          "<div><dt>Consent events</dt><dd>" +
          String(d.consent_event_count || 0) +
          "</dd></div>" +
          "</dl><p class=\"app-note\">" +
          (d.note || "") +
          "</p>"
      );
      return;
    }
    if (action === "request_copy") {
      var copyRes = await AuthApi.postPrivacy({ action: "request_copy" });
      setPrivacyStatus(
        root,
        (copyRes.data && copyRes.data.message) ||
          (copyRes.ok ? "Copy request received." : "Could not submit copy request.")
      );
      return;
    }
    if (action === "request_correction") {
      var corrRes = await AuthApi.postPrivacy({ action: "request_correction" });
      setPrivacyStatus(
        root,
        (corrRes.data && corrRes.data.message) ||
          (corrRes.ok ? "Correction request received." : "Could not submit correction request.")
      );
      return;
    }
    if (action === "withdraw_consent") {
      var prefsForm = $(root, "[data-account-prefs-form]");
      if (prefsForm) {
        prefsForm.scrollIntoView({ behavior: "smooth", block: "start" });
        prefsForm.querySelectorAll("[data-pref-key]").forEach(function (input) {
          input.checked = false;
        });
      }
      setPrivacyStatus(
        root,
        "Uncheck any optional preference and save to withdraw. Withdrawal stops that communication and optional processing. History is kept."
      );
      return;
    }
    if (action === "view_devices") {
      var devicesRes = await AuthApi.getPrivacy("devices");
      if (!devicesRes.ok || !devicesRes.data || !devicesRes.data.devices) {
        setPrivacyStatus(root, "Could not load devices.");
        return;
      }
      var items = devicesRes.data.devices
        .map(function (device) {
          return (
            "<li>" +
            (device.current ? "<strong>This device</strong> · " : "") +
            (device.device_label || "Device") +
            " · " +
            (device.active ? "Active" : "Ended") +
            " · Last used " +
            formatWhen(device.last_used_at || device.created_at) +
            "</li>"
          );
        })
        .join("");
      showPrivacyPanel(
        root,
        "<h4>Devices / sessions</h4><ul class=\"app-account-device-list\">" +
          (items || "<li>No sessions listed.</li>") +
          "</ul>"
      );
      return;
    }
    if (action === "logout_all") {
      var out = await AuthApi.logoutAll();
      setPrivacyStatus(
        root,
        out.ok ? "All sessions logged out." : "Could not log out all sessions. Please try again."
      );
      if (out.ok) showSignedOut(root);
      return;
    }
    if (action === "delete_account") {
      var delSection = $(root, "[data-account-delete-section]");
      if (delSection) {
        delSection.hidden = false;
        delSection.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      setPrivacyStatus(root, "Review the deletion effects, then start the identity check.");
    }
  }

  var deletionChallengeId = "";

  function setDeleteStatus(root, message) {
    var status = $(root, "[data-account-delete-status]");
    if (!status) return;
    status.hidden = false;
    status.textContent = message;
  }

  async function handleDeleteStep(root, step) {
    if (!AuthApi || !AuthApi.postPrivacy) return;
    if (step === "start") {
      var start = await AuthApi.postPrivacy({ action: "start_deletion" });
      if (!start.ok) {
        setDeleteStatus(root, "Could not start deletion.");
        return;
      }
      var verify = $(root, "[data-delete-verify]");
      if (verify) verify.hidden = false;
      setDeleteStatus(root, "Effects acknowledged. Verify your identity with a one-time code.");
      return;
    }
    if (step === "send_code") {
      var sent = await AuthApi.postPrivacy({ action: "request_deletion_code" });
      if (!sent.ok) {
        setDeleteStatus(
          root,
          (sent.data && sent.data.error === "resend_cooldown"
            ? "Please wait before requesting another code."
            : "Could not send verification code.")
        );
        return;
      }
      deletionChallengeId = (sent.data && sent.data.challenge_id) || "";
      setDeleteStatus(root, "Verification code sent to your verified email.");
      return;
    }
    if (step === "verify_code") {
      var codeInput = $(root, "#account-delete-code");
      var code = codeInput ? String(codeInput.value || "").trim() : "";
      var verified = await AuthApi.postPrivacy({
        action: "verify_deletion_code",
        challenge_id: deletionChallengeId,
        code: code
      });
      if (!verified.ok) {
        setDeleteStatus(root, "Identity verification failed. Check the code and try again.");
        return;
      }
      var confirm = $(root, "[data-delete-confirm]");
      if (confirm) confirm.hidden = false;
      setDeleteStatus(root, "Identity verified. Confirm deletion to continue.");
      return;
    }
    if (step === "confirm") {
      var done = await AuthApi.postPrivacy({ action: "confirm_deletion" });
      if (!done.ok) {
        setDeleteStatus(
          root,
          (done.data && done.data.message) || "Could not confirm deletion."
        );
        return;
      }
      setDeleteStatus(
        root,
        (done.data && done.data.status_message) ||
          "Deletion confirmed. Sessions revoked. Optional messages stopped."
      );
      showSignedOut(root);
    }
  }

  function bindPrivacyAndPrefs(root) {
    var prefsForm = $(root, "[data-account-prefs-form]");
    if (prefsForm) {
      prefsForm.addEventListener("submit", function (event) {
        event.preventDefault();
        savePreferences(root, prefsForm);
      });
    }
    var remindersForm = $(root, "[data-account-reminders-form]");
    if (remindersForm) {
      remindersForm.addEventListener("submit", function (event) {
        event.preventDefault();
        saveReminders(root, remindersForm);
      });
    }
    root.querySelectorAll("[data-privacy-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        handlePrivacyAction(root, btn.getAttribute("data-privacy-action"));
      });
    });
    root.querySelectorAll("[data-delete-step]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        handleDeleteStep(root, btn.getAttribute("data-delete-step"));
      });
    });
  }

  async function load(root) {
    if (!root) return;
    bindTabs(root);
    setEditing(root, false);
    bindPrivacyAndPrefs(root);

    var editBtn = $(root, "[data-account-edit]");
    var cancelBtn = $(root, "[data-account-cancel]");
    var form = $(root, "[data-account-profile-form]");
    var logoutBtns = root.querySelectorAll("[data-account-logout]");

    if (editBtn) {
      editBtn.addEventListener("click", function () {
        setEditing(root, true);
      });
    }
    if (cancelBtn) {
      cancelBtn.addEventListener("click", function () {
        setEditing(root, false);
      });
    }
    if (form) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        saveProfile(root, form);
      });
    }
    logoutBtns.forEach(function (logoutBtn) {
      logoutBtn.addEventListener("click", function () {
        signOut(root);
      });
    });

    if (!AuthApi || !AuthApi.getMemberMe) {
      showSignedOut(root);
      return;
    }

    var result = await AuthApi.getMemberMe();
    if (!result.ok || !result.data || !result.data.signed_in || !result.data.member) {
      showSignedOut(root);
      return;
    }

    showSignedIn(root);
    fillIdentity(root, result.data.member);
    fillView(root, result.data.member);
    fillForm(root, result.data.member);

    if (AuthApi.getPreferences) {
      var prefs = await AuthApi.getPreferences();
      if (prefs.ok && prefs.data && prefs.data.preferences) {
        fillPreferences(root, prefs.data.preferences);
      }
    }
    if (AuthApi.getNotifications) {
      var reminders = await AuthApi.getNotifications("reminders");
      if (reminders.ok && reminders.data && reminders.data.reminders) {
        fillReminders(root, reminders.data.reminders);
      }
    }
  }

  function mountAll(scope) {
    var doc = scope || (typeof document !== "undefined" ? document : null);
    if (!doc) return;
    doc.querySelectorAll("[data-account-root]").forEach(function (root) {
      load(root);
    });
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
    mountAll: mountAll,
    AGE_LABELS: AGE_LABELS,
    GENDER_LABELS: GENDER_LABELS,
    SOURCE_LABELS: SOURCE_LABELS
  };
});
