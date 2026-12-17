/**
 * Protected /app/admin/practices/ console.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAdminPractices = api;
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

  function $$(root, sel) {
    return Array.prototype.slice.call(root.querySelectorAll(sel));
  }

  function setText(el, value) {
    if (el) el.textContent = value == null ? "—" : String(value);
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

  function statusLabel(practice) {
    return practice.publication_status || (practice.is_published ? "published" : "draft");
  }

  function mediaLabel(media) {
    if (!media) return "No media";
    if (media.media_ready) return "Ready";
    if (media.has_streaming) return "Streaming file uploaded";
    return "No streaming file";
  }

  var STREAM_MAX_BYTES = 50 * 1024 * 1024;

  function mimeFromFile(file, kind) {
    if (file && file.type) return file.type;
    var name = String((file && file.name) || "").toLowerCase();
    if (kind === "video" && name.slice(-4) === ".mp4") return "video/mp4";
    if (kind === "transcript" && name.slice(-4) === ".vtt") return "text/vtt";
    if (kind === "transcript" && name.slice(-4) === ".txt") return "text/plain";
    if (kind === "audio" && name.slice(-4) === ".mp3") return "audio/mpeg";
    if (kind === "audio" && name.slice(-4) === ".m4a") return "audio/mp4";
    if (kind === "cover" && (name.slice(-4) === ".jpg" || name.slice(-5) === ".jpeg")) return "image/jpeg";
    if (kind === "cover" && name.slice(-4) === ".png") return "image/png";
    if (kind === "cover" && name.slice(-5) === ".webp") return "image/webp";
    return "application/octet-stream";
  }

  function readMediaDuration(file, kind) {
    return new Promise(function (resolve) {
      if (!file || (kind !== "audio" && kind !== "video")) {
        resolve(null);
        return;
      }
      var url = URL.createObjectURL(file);
      var el = document.createElement(kind === "video" ? "video" : "audio");
      el.preload = "metadata";
      el.onloadedmetadata = function () {
        var seconds = Math.round(el.duration);
        URL.revokeObjectURL(url);
        resolve(Number.isFinite(seconds) && seconds > 0 ? seconds : null);
      };
      el.onerror = function () {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      el.src = url;
    });
  }

  function applyPermissions(root, meData) {
    var roles = (meData && meData.roles) || [];
    var isStaff =
      roles.indexOf("staff") !== -1 ||
      roles.indexOf("admin") !== -1 ||
      (meData && meData.is_staff);
    // Staff/admin with practice CMS access — buttons also gated server-side.
    $$ (root, "[data-perm-edit],[data-perm-review],[data-perm-publish]").forEach(function (el) {
      show(el, !!isStaff);
      if ("disabled" in el) el.disabled = !isStaff;
    });
  }

  function currentTemplate(form) {
    return form && form.template ? String(form.template.value || "guided_audio") : "guided_audio";
  }

  function syncTemplateFields(root) {
    var form = $(root, "[data-admin-practice-form]");
    if (!form) return;
    var template = currentTemplate(form);
    $$ (root, "[data-admin-template-yoga]").forEach(function (el) {
      show(el, template === "yoga");
    });
    $$ (root, "[data-admin-template-ayurveda]").forEach(function (el) {
      show(el, template === "ayurveda");
    });
    show($(root, "[data-admin-category-text]"), template !== "ayurveda");
    show($(root, "[data-admin-category-ayurveda]"), template === "ayurveda");
  }

  function fillForm(root, practice) {
    var form = $(root, "[data-admin-practice-form]");
    if (!form || !practice) return;
    form.practice_id.value = practice.id || "";
    form.title.value = practice.title || "";
    form.slug.value = practice.slug || "";
    form.summary.value = practice.summary || "";
    if (form.template) form.template.value = practice.template || "guided_audio";
    form.category.value = practice.category || "";
    var ayurvedaCategory = $(root, "[data-admin-ayurveda-category]");
    if (ayurvedaCategory) ayurvedaCategory.value = practice.category || "";
    if (form.instructor) form.instructor.value = practice.instructor || "";
    if (form.equipment) form.equipment.value = practice.equipment || "";
    if (form.modifications) form.modifications.value = practice.modifications || "";
    if (form.evidence_note) form.evidence_note.value = practice.evidence_note || "";
    syncTemplateFields(root);
    form.language.value = practice.language || "hi";
    form.difficulty.value = practice.difficulty || "beginner";
    form.access_level.value = practice.access_level || "free_member";
    if (form.media_kind) {
      form.media_kind.value = practice.content_type === "video" ? "video" : "audio";
      form.media_kind.disabled = !!practice.content_type_locked;
    }
    form.duration_seconds.value =
      practice.duration_seconds != null ? practice.duration_seconds : "";
    form.tags.value = (practice.tags || []).join(", ");
    form.preparation.value = practice.preparation || "";
    form.precautions.value = practice.precautions || "";

    var badge = $(root, "[data-admin-status-badge]");
    var st = statusLabel(practice);
    setText(badge, "Status: " + st);
    badge.className = "admin-status-badge is-" + st;

    var flags = $(root, "[data-media-flags]");
    if (flags) {
      var m = practice.media || {};
      flags.innerHTML =
        "<li>Type: " +
        escapeHtml(practice.content_type === "video" ? "video" : "audio") +
        "</li><li>Streaming file: " +
        escapeHtml(m.has_streaming ? "yes" : "no") +
        "</li><li>Cover: " +
        escapeHtml(m.has_cover ? "yes" : "no") +
        "</li><li>Transcript or captions: " +
        escapeHtml(m.has_transcript ? "yes" : "no") +
        "</li><li>Captions (.vtt): " +
        escapeHtml(m.has_captions ? "yes" : "no") +
        "</li><li>Rights confirmed: " +
        escapeHtml(m.rights_confirmed ? "yes" : "no") +
        "</li><li>Approved: " +
        escapeHtml(m.approved_by ? "yes" : "no") +
        "</li><li>Version: " +
        escapeHtml(String(m.content_version || 1)) +
        "</li>";
    }

    var reviewForm = $(root, "[data-admin-review-form]");
    if (reviewForm) {
      reviewForm.rights_confirmed.checked = !!(practice.media && practice.media.rights_confirmed);
      reviewForm.rights_note.value = (practice.media && practice.media.rights_note) || "";
    }

    syncUploadControls(root);
  }

  function syncUploadControls(root) {
    var form = $(root, "[data-admin-practice-form]");
    var saved = !!(form && form.practice_id && form.practice_id.value);
    show($(root, "[data-upload-need-save]"), !saved);
    var kind = form && form.media_kind ? String(form.media_kind.value || "audio") : "audio";
    $$ (root, "input[data-upload-kind]").forEach(function (input) {
      var uploadKind = input.getAttribute("data-upload-kind");
      var hide = (uploadKind === "audio" && kind === "video") || (uploadKind === "video" && kind !== "video");
      input.disabled = !saved || hide;
      var label = input.closest("label");
      if (label) label.hidden = hide;
    });
    var transcript = $(root, "#admin-upload-transcript");
    if (transcript) {
      transcript.setAttribute(
        "accept",
        kind === "video" ? "text/vtt,.vtt" : "text/vtt,text/plain,.vtt,.txt"
      );
    }
    var transcriptLabel = $(root, 'label[for="admin-upload-transcript"]');
    if (transcriptLabel && transcriptLabel.childNodes[0]) {
      transcriptLabel.childNodes[0].nodeValue = kind === "video" ? "Captions (.vtt required)" : "Transcript";
    }
  }

  function renderList(root, practices, onEdit) {
    var tbody = $(root, "[data-admin-practice-rows]");
    tbody.innerHTML = "";
    show($(root, "[data-admin-empty]"), !(practices && practices.length));
    (practices || []).forEach(function (row) {
      var tr = document.createElement("tr");
      tr.innerHTML =
        "<td>" +
        escapeHtml(row.title) +
        "</td><td>" +
        escapeHtml(statusLabel(row)) +
        "</td><td>" +
        escapeHtml(mediaLabel(row.media)) +
        "</td><td>" +
        escapeHtml(row.media && row.media.rights_confirmed ? "Confirmed" : "Pending") +
        "</td><td>" +
        escapeHtml(row.language || "—") +
        '</td><td class="admin-row-actions"></td>';
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Edit";
      btn.addEventListener("click", function () {
        onEdit(row.id);
      });
      tr.querySelector(".admin-row-actions").appendChild(btn);
      tbody.appendChild(tr);
    });
  }

  async function loadList(root) {
    var status = $(root, "[data-admin-status]");
    var res = await AuthApi.adminPracticesList(true);
    var data = (res && res.data) || res || {};
    if (!res.ok || !data.ok) {
      setText(status, (data && (data.message || data.error)) || "Unable to load practices.");
      return data;
    }
    renderList(root, data.practices, function (id) {
      openEdit(root, id);
    });
    setText(status, "");
    await loadDiscomfortReports(root);
    await loadMonthlyReport(root);
    return data;
  }

  function utcMonthValue() {
    var now = new Date();
    var month = String(now.getUTCMonth() + 1).padStart(2, "0");
    return now.getUTCFullYear() + "-" + month;
  }

  function formatBytes(bytes) {
    var n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return "size unknown";
    if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
    return (n / (1024 * 1024)).toFixed(2) + " MB";
  }

  function selectedMonth(root) {
    var input = $(root, "[data-admin-analytics-month]");
    return (input && input.value) || utcMonthValue();
  }

  async function loadMonthlyReport(root) {
    var monthInput = $(root, "[data-admin-analytics-month]");
    if (monthInput && !monthInput.value) monthInput.value = utcMonthValue();
    var totalsEl = $(root, "[data-admin-analytics-totals]");
    var rowsEl = $(root, "[data-admin-analytics-rows]");
    var emptyEl = $(root, "[data-admin-analytics-empty]");
    if (!rowsEl || !AuthApi.adminPracticeAnalyticsGet) return;
    var res = await AuthApi.adminPracticeAnalyticsGet(selectedMonth(root));
    var data = (res && res.data) || res || {};
    if (!res.ok || !data.ok) {
      if (totalsEl) totalsEl.textContent = (data && (data.message || data.error)) || "Unable to load the monthly report.";
      return;
    }
    var totals = data.totals || {};
    if (totalsEl) {
      totalsEl.replaceChildren();
      [
        ["Opens", totals.open_count],
        ["Plays", totals.play_count],
        ["Completions", totals.complete_count],
        ["Unique listeners", totals.unique_listener_count],
        ["Estimated transfer", formatBytes(totals.estimated_transfer_bytes)],
        ["Estimated listening minutes", totals.estimated_listening_minutes]
      ].forEach(function (pair) {
        var chip = document.createElement("p");
        chip.className = "admin-analytics-chip";
        chip.textContent = pair[0] + ": " + (pair[1] == null ? "0" : pair[1]);
        totalsEl.appendChild(chip);
      });
      if (Number(totals.transfer_size_unknown_practices) > 0) {
        var unknown = document.createElement("p");
        unknown.className = "admin-analytics-chip";
        unknown.textContent = "size unknown: " + totals.transfer_size_unknown_practices;
        totalsEl.appendChild(unknown);
      }
    }
    rowsEl.replaceChildren();
    var practices = data.practices || [];
    show(emptyEl, practices.length === 0);
    practices.forEach(function (row) {
      var tr = document.createElement("tr");
      [
        row.practice_title || row.practice_slug || "",
        row.open_count,
        row.play_count,
        row.complete_count,
        row.unique_listener_count,
        row.size_unknown ? "size unknown" : formatBytes(row.streaming_file_bytes),
        row.size_unknown ? "size unknown" : formatBytes(row.estimated_transfer_bytes),
        row.estimated_listening_minutes
      ].forEach(function (value) {
        var td = document.createElement("td");
        td.textContent = value == null ? "0" : String(value);
        tr.appendChild(td);
      });
      rowsEl.appendChild(tr);
    });
  }

  async function loadDiscomfortReports(root) {
    var listEl = $(root, "[data-admin-discomfort-list]");
    var emptyEl = $(root, "[data-admin-discomfort-empty]");
    var countEl = $(root, "[data-admin-discomfort-count]");
    if (!listEl || !AuthApi.adminDiscomfortReportsGet) return;
    var res = await AuthApi.adminDiscomfortReportsGet();
    var data = (res && res.data) || res || {};
    listEl.textContent = "";
    if (!res.ok || !data.ok) {
      if (emptyEl) {
        emptyEl.hidden = false;
        emptyEl.textContent = (data && (data.message || data.error)) || "Unable to load discomfort reports.";
      }
      return;
    }
    var reports = data.reports || [];
    var newCount = Number(data.new_count) || 0;
    if (countEl) {
      countEl.hidden = newCount < 1;
      countEl.textContent = newCount === 1 ? "1 new report" : newCount + " new reports";
    }
    if (emptyEl) emptyEl.hidden = reports.length > 0;
    reports.forEach(function (report) {
      var item = document.createElement("article");
      item.className = "admin-discomfort-item";
      var title = document.createElement("p");
      title.textContent =
        (report.practice_title || "Practice") +
        (report.practice_slug ? " · " + report.practice_slug : "");
      var reason = document.createElement("p");
      reason.textContent = report.reason_label || report.reason_code || "";
      var note = document.createElement("p");
      note.textContent = report.note ? report.note : "No note";
      var meta = document.createElement("p");
      meta.className = "app-note";
      var bits = [];
      bits.push(report.status === "reviewed" ? "Reviewed" : "New");
      if (report.contact_ok) {
        bits.push(
          "Contact OK" +
            (report.member && report.member.display_id ? " · " + report.member.display_id : "")
        );
      } else {
        bits.push("No contact");
      }
      if (report.created_at) bits.push(report.created_at);
      meta.textContent = bits.join(" · ");
      item.appendChild(title);
      item.appendChild(reason);
      item.appendChild(note);
      item.appendChild(meta);
      if (report.status !== "reviewed") {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "app-btn";
        btn.textContent = "Mark reviewed";
        btn.addEventListener("click", async function () {
          btn.disabled = true;
          var marked = await AuthApi.adminDiscomfortReviewedPost(report.id);
          var markedBody = (marked && marked.data) || marked || {};
          if (!marked.ok || !markedBody.ok) {
            btn.disabled = false;
            return;
          }
          await loadDiscomfortReports(root);
        });
        item.appendChild(btn);
      }
      listEl.appendChild(item);
    });
  }

  async function openEdit(root, practiceId) {
    var status = $(root, "[data-admin-status]");
    show($(root, "[data-admin-list-view]"), false);
    show($(root, "[data-admin-discomfort]"), false);
    show($(root, "[data-admin-analytics]"), false);
    show($(root, "[data-admin-edit-view]"), true);
    if (!practiceId) {
      fillForm(root, {
        id: "",
        title: "",
        slug: "",
        language: "hi",
        difficulty: "beginner",
        access_level: "free_member",
        content_type: "audio",
        publication_status: "draft",
        tags: [],
        media: {}
      });
      setText($(root, "[data-admin-practice-edit-title]"), "New practice");
      return;
    }
    setText(status, "Loading…");
    var res = await AuthApi.adminPracticeGet(practiceId);
    var data = (res && res.data) || res || {};
    if (!res.ok || !data.ok) {
      setText(status, (data && (data.message || data.error)) || "Could not load practice.");
      return;
    }
    setText($(root, "[data-admin-practice-edit-title]"), "Edit practice");
    fillForm(root, data.practice);
    setText(status, "");
  }

  async function uploadFile(root, kind, file) {
    var status = $(root, "[data-upload-progress]");
    var form = $(root, "[data-admin-practice-form]");
    var practiceId = form.practice_id.value;
    if (!practiceId) {
      syncUploadControls(root);
      setText(status, "Save the practice first, then upload media.");
      return;
    }
    if (file.size > STREAM_MAX_BYTES) {
      setText(status, "Files must be 50 MB or smaller.");
      return;
    }
    setText(status, "Creating upload link…");
    var duration = kind === "audio" || kind === "video" ? await readMediaDuration(file, kind) : null;
    var mime = mimeFromFile(file, kind);
    var urlRes = await AuthApi.adminPracticesAction("upload_url", {
      practice_id: practiceId,
      kind: kind,
      filename: file.name,
      content_type: mime,
      size_bytes: file.size
    });
    var urlData = (urlRes && urlRes.data) || urlRes || {};
    if (!urlRes.ok || !urlData.ok) {
      setText(status, (urlData && (urlData.message || urlData.error)) || "Could not start upload.");
      return;
    }

    setText(status, "Uploading " + kind + "…");
    var put = await fetch(urlData.upload_url, {
      method: "PUT",
      headers: {
        "Content-Type": mime
      },
      body: file
    });
    if (!put.ok) {
      setText(status, "Upload to storage failed (" + put.status + "). Try again.");
      return;
    }

    setText(status, "Confirming upload…");
    var confirm = await AuthApi.adminPracticesAction("upload_confirm", {
      practice_id: practiceId,
      kind: kind,
      storage_key: urlData.storage_key,
      content_type: mime,
      size_bytes: file.size,
      duration_seconds: duration,
      content_version: urlData.content_version
    });
    var confData = (confirm && confirm.data) || confirm || {};
    if (!confirm.ok || !confData.ok) {
      setText(status, (confData && (confData.message || confData.error)) || "Confirm failed.");
      return;
    }
    fillForm(root, confData.practice);
    setText(
      status,
      confData.replaced
        ? "Streaming file replaced. Old file kept. Review and rights must be confirmed again."
        : "Upload saved."
    );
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
    applyPermissions(root, data);
    var loaded = await loadList(root);
    if (loaded && (loaded.error === "forbidden" || loaded.error === "mfa_required")) {
      show(consoleEl, false);
      show(gate, true);
      setText(gateMsg, "Your account does not have practice edit permission.");
    }
  }

  function mount(doc) {
    var root = doc.querySelector("[data-admin-practices]");
    if (!root || !AuthApi) return;
    var pendingSecret = null;
    var status = $(root, "[data-admin-status]");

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
        pendingSecret = start.secret;
        show(otpauth, true);
        setText(otpauth, start.otpauth_url || start.secret);
        setText(mfaStatus, "Scan the otpauth URL in your authenticator, then confirm below.");
      });
    }

    var verifyForm = $(root, "[data-admin-mfa-verify-form]");
    if (verifyForm) {
      verifyForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var code = new FormData(verifyForm).get("code");
        var mfaStatus = $(root, "[data-admin-mfa-status]");
        var result;
        if (pendingSecret) {
          result = await AuthApi.mfaEnrollConfirm({ secret: pendingSecret, code: code });
        } else {
          result = await AuthApi.mfaVerify({ code: code });
        }
        if (!result.ok) {
          setText(mfaStatus, result.message || result.error || "Invalid code.");
          return;
        }
        pendingSecret = null;
        await boot(root);
      });
    }

    var newBtn = $(root, "[data-admin-new-practice]");
    if (newBtn) {
      newBtn.addEventListener("click", function () {
        openEdit(root, null);
      });
    }

    var backBtn = $(root, "[data-admin-back-list]");
    if (backBtn) {
      backBtn.addEventListener("click", async function () {
        show($(root, "[data-admin-edit-view]"), false);
        show($(root, "[data-admin-list-view]"), true);
        show($(root, "[data-admin-discomfort]"), true);
        show($(root, "[data-admin-analytics]"), true);
        await loadList(root);
      });
    }

    var form = $(root, "[data-admin-practice-form]");
    if (form && form.media_kind) {
      form.media_kind.addEventListener("change", function () {
        syncUploadControls(root);
      });
    }
    if (form && form.template) {
      form.template.addEventListener("change", function () {
        syncTemplateFields(root);
      });
    }
    var monthInput = $(root, "[data-admin-analytics-month]");
    if (monthInput) {
      monthInput.value = utcMonthValue();
      monthInput.addEventListener("change", function () {
        loadMonthlyReport(root);
      });
    }
    var csvBtn = $(root, "[data-admin-analytics-csv]");
    if (csvBtn) {
      csvBtn.addEventListener("click", async function () {
        if (!AuthApi.adminPracticeAnalyticsCsv) return;
        setText(status, "Preparing CSV…");
        var result = await AuthApi.adminPracticeAnalyticsCsv(selectedMonth(root));
        if (!result || !result.ok) {
          setText(status, (result && (result.message || result.error)) || "CSV download failed.");
          return;
        }
        setText(status, "CSV downloaded.");
      });
    }
    if (form) {
      form.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var data = new FormData(form);
        var payload = {
          practice_id: data.get("practice_id") || undefined,
          title: data.get("title"),
          slug: data.get("slug"),
          summary: data.get("summary"),
          category: data.get("category"),
          language: data.get("language"),
          difficulty: data.get("difficulty"),
          access_level: data.get("access_level"),
          media_kind: data.get("media_kind") || (form.media_kind && form.media_kind.value) || "audio",
          duration_seconds: data.get("duration_seconds")
            ? Number(data.get("duration_seconds"))
            : null,
          tags: data.get("tags"),
          preparation: data.get("preparation"),
          precautions: data.get("precautions"),
          template: data.get("template") || "guided_audio",
          instructor: data.get("instructor"),
          equipment: data.get("equipment"),
          modifications: data.get("modifications"),
          evidence_note: data.get("evidence_note")
        };
        if (payload.template === "ayurveda") {
          var ayurvedaCategory = $(root, "[data-admin-ayurveda-category]");
          payload.category = ayurvedaCategory ? ayurvedaCategory.value : "";
        }
        setText(status, "Saving…");
        var action = payload.practice_id ? "update" : "create";
        var result = await AuthApi.adminPracticesAction(action, payload);
        var body = (result && result.data) || result || {};
        if (!result.ok || !body.ok) {
          setText(status, (body && (body.message || body.error)) || "Save failed.");
          return;
        }
        fillForm(root, body.practice);
        setText(status, "Saved.");
      });
    }

    $$ (root, "input[data-upload-kind]").forEach(function (input) {
      input.addEventListener("change", async function () {
        var file = input.files && input.files[0];
        if (!file) return;
        await uploadFile(root, input.getAttribute("data-upload-kind"), file);
        input.value = "";
      });
    });

    var reviewForm = $(root, "[data-admin-review-form]");
    if (reviewForm) {
      reviewForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var practiceId = $(root, "[data-admin-practice-form]").practice_id.value;
        var data = new FormData(reviewForm);
        setText(status, "Saving review…");
        var result = await AuthApi.adminPracticesAction("review", {
          practice_id: practiceId,
          rights_confirmed: data.get("rights_confirmed") === "true",
          rights_note: data.get("rights_note")
        });
        var body = (result && result.data) || result || {};
        if (!result.ok || !body.ok) {
          setText(status, (body && (body.message || body.error)) || "Review save failed.");
          return;
        }
        fillForm(root, body.practice);
        setText(status, "Review saved.");
      });
    }

    $$ (root, "[data-action]").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        var action = btn.getAttribute("data-action");
        var practiceId = $(root, "[data-admin-practice-form]").practice_id.value;
        if (!practiceId) {
          setText(status, "Save the practice first.");
          return;
        }
        setText(status, "Working…");
        var result = await AuthApi.adminPracticesAction(action, { practice_id: practiceId });
        var body = (result && result.data) || result || {};
        if (!result.ok || !body.ok) {
          setText(status, (body && (body.message || body.error)) || "Action failed.");
          return;
        }
        fillForm(root, body.practice);
        setText(status, "Done: " + action.replace(/_/g, " ") + ".");
      });
    });

    var featuredForm = $(root, "[data-admin-featured-form]");
    if (featuredForm) {
      featuredForm.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var practiceId = $(root, "[data-admin-practice-form]").practice_id.value;
        var data = new FormData(featuredForm);
        setText(status, "Saving featured day…");
        var result = await AuthApi.adminPracticesAction("set_featured", {
          practice_id: practiceId,
          schedule_date: data.get("schedule_date"),
          headline: data.get("headline")
        });
        var body = (result && result.data) || result || {};
        if (!result.ok || !body.ok) {
          setText(status, (body && (body.message || body.error)) || "Featured save failed.");
          return;
        }
        setText(status, "Featured day saved.");
      });
    }

    boot(root);
  }

  return { mount: mount };
});
