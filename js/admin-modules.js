/**
 * Protected /app/admin/modules/ console (Part 7 Step 2B).
 * Every value from the server is written with textContent. The written-content
 * preview is rebuilt node by node from the server's sanitised HTML using an
 * allow-list of tags; innerHTML is never used.
 */
(function (root, factory) {
  var api = factory(root && root.CSLAuthApi);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CSLAdminModules = api;
    if (root.document && root.document.readyState !== "loading") {
      api.mount(root.document);
    } else if (root.document) {
      root.document.addEventListener("DOMContentLoaded", function () {
        api.mount(root.document);
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (AuthApi) {
  var STATUS_LABELS = {
    draft: "Draft",
    in_review: "In review",
    published: "Published",
    unpublished: "Unpublished",
    archived: "Archived"
  };
  var STATUS_CLASSES = {
    draft: "draft",
    in_review: "review",
    published: "published",
    unpublished: "unpublished",
    archived: "archived"
  };
  var STATUS_ACTIONS = {
    draft: ["save", "submit_for_review"],
    in_review: ["save", "publish", "back_to_draft"],
    published: ["save", "unpublish"],
    unpublished: ["back_to_draft", "archive"],
    archived: ["back_to_draft"]
  };
  var STATUS_NOTES = {
    draft: "",
    in_review: "While in review, required items cannot be emptied.",
    published: "Saving creates a new version.",
    unpublished: "Move back to draft to edit.",
    archived: "Move back to draft to edit."
  };
  var EDITABLE_STATUSES = { draft: true, in_review: true, published: true };
  var ACTION_LABELS = {
    save: "Save",
    submit_for_review: "Submit for review",
    publish: "Publish",
    back_to_draft: "Back to draft",
    unpublish: "Unpublish",
    archive: "Archive"
  };
  var ACTION_PERMISSION = {
    save: "edit",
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
    publish: "Are you sure? Publishing makes this module visible to members.",
    unpublish: "Are you sure? Members will no longer see this module.",
    archive: "Are you sure? Archived modules can be moved back to draft later."
  };
  var DONE_TEXT = {
    submit_for_review: "Submitted for review.",
    publish: "Published.",
    unpublish: "Unpublished.",
    archive: "Archived.",
    back_to_draft: "Moved back to draft."
  };
  var FIELD_LABELS = {
    title: "title",
    summary: "summary",
    written_content: "written content",
    daily_action: "daily action",
    author_name: "author",
    reviewer_name: "reviewer",
    expert_reviewer_name: "expert reviewer name",
    key_insights: "key insights",
    reflection_questions: "reflection questions",
    references: "references"
  };
  var LANGUAGE_LABELS = { en: "English", hi: "Hindi" };
  var IMPORT_TEMPLATE =
    "sequence_number,title,language,knowledge_domain,hos_dimensions,summary,estimated_minutes,slug";
  var IMPORT_MAX_CHARS = 300000;
  // A UTF-8 character is at most 3 bytes per JavaScript character, plus a 3-byte BOM.
  var IMPORT_MAX_BYTES = IMPORT_MAX_CHARS * 3 + 3;
  var IMPORT_TOO_BIG = "The file is too big. A CSV import can have at most 300,000 characters and 500 rows.";
  var IMPORT_NOT_TEXT = "This does not look like a CSV text file. In your spreadsheet choose Save As, then CSV UTF-8.";
  var IMPORT_NOT_UTF8 = "The file is not UTF-8 text. In your spreadsheet choose Save As, then CSV UTF-8, and try again.";
  var GATE_MESSAGE = "Sign in with a staff account that can edit learning modules. Staff accounts need MFA.";
  var AREAS_NEED_EDIT = "You need module:edit permission to see or change check-in areas.";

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

  function shortId(id) {
    return id ? String(id).slice(0, 8) : "—";
  }

  function formatWhen(iso) {
    if (!iso) return "—";
    var s = String(iso);
    return s.length >= 16 ? s.slice(0, 10) + " " + s.slice(11, 16) + " UTC" : s;
  }

  function sentence(text) {
    var s = String(text || "");
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  function lines(value) {
    return String(value || "")
      .split(/\r?\n/)
      .map(function (line) {
        return line.trim();
      })
      .filter(Boolean);
  }

  function sameSet(a, b) {
    var x = (a || []).map(String).sort();
    var y = (b || []).map(String).sort();
    return JSON.stringify(x) === JSON.stringify(y);
  }

  function buttonsForStatus(status) {
    return (STATUS_ACTIONS[status] || []).slice();
  }

  // ---- preview: allow-list rebuild of the server's sanitised HTML ----------

  var PREVIEW_TOKEN =
    /<(\/?)(p|h2|h3|ul|li|strong)>|<a href="(https:\/\/[^"<>\s]+)" rel="noopener noreferrer nofollow">|<\/a>/g;
  var ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

  function decodeEntities(text) {
    return String(text).replace(/&(?:amp|lt|gt|quot|#39);/g, function (m) {
      return ENTITIES[m];
    });
  }

  /**
   * Only p, h2, h3, ul, li, strong and https links become elements. Anything
   * else in the string (including tags) ends up as plain text nodes.
   */
  function renderPreview(doc, box, html) {
    clear(box);
    var source = String(html || "");
    var stack = [box];
    var last = 0;
    var match;

    function top() {
      return stack[stack.length - 1];
    }
    function addText(text) {
      if (text) top().appendChild(doc.createTextNode(decodeEntities(text)));
    }
    function open(tag) {
      var el = doc.createElement(tag);
      top().appendChild(el);
      stack.push(el);
      return el;
    }
    function close(tag) {
      if (stack.length > 1 && String(top().tagName).toLowerCase() === tag) stack.pop();
    }

    PREVIEW_TOKEN.lastIndex = 0;
    while ((match = PREVIEW_TOKEN.exec(source))) {
      addText(source.slice(last, match.index));
      last = PREVIEW_TOKEN.lastIndex;
      if (match[2]) {
        if (match[1]) close(match[2]);
        else open(match[2]);
      } else if (match[3]) {
        var href = decodeEntities(match[3]);
        if (/^https:\/\/[^\s"'<>]+$/.test(href)) {
          var link = open("a");
          link.setAttribute("href", href);
          link.setAttribute("rel", "noopener noreferrer nofollow");
          link.setAttribute("target", "_blank");
        }
      } else {
        close("a");
      }
    }
    addText(source.slice(last));
  }

  // ---- list ------------------------------------------------------------------

  function domainTitle(domains, id) {
    if (!id) return "—";
    for (var i = 0; i < (domains || []).length; i += 1) {
      if (domains[i].id === id) return domains[i].title_en || domains[i].slug;
    }
    return "—";
  }

  function statusBadge(doc, status) {
    return make(
      doc,
      "span",
      statusLabel(status),
      "admin-status-badge admin-status-badge-small is-" + (STATUS_CLASSES[status] || "draft")
    );
  }

  function renderList(doc, root, modules, domains, onOpen) {
    var tbody = $(root, "[data-module-rows]");
    clear(tbody);
    show($(root, "[data-empty]"), !(modules && modules.length));
    (modules || []).forEach(function (row) {
      var tr = doc.createElement("tr");
      [
        ["Code", row.module_code || "—"],
        ["Sequence", row.sequence_number == null ? "—" : row.sequence_number],
        ["Title", row.title || "Untitled"],
        ["Language", LANGUAGE_LABELS[row.language] || row.language || "—"],
        ["Domain", domainTitle(domains, row.knowledge_domain_id)]
      ].forEach(function (pair) {
        var td = make(doc, "td", pair[1]);
        td.setAttribute("data-label", pair[0]);
        tr.appendChild(td);
      });
      var statusCell = doc.createElement("td");
      statusCell.setAttribute("data-label", "Status");
      statusCell.appendChild(statusBadge(doc, row.publication_status));
      tr.appendChild(statusCell);
      var version = make(doc, "td", "v" + (row.content_version || 1));
      version.setAttribute("data-label", "Version");
      tr.appendChild(version);
      var updated = make(doc, "td", formatWhen(row.updated_at));
      updated.setAttribute("data-label", "Updated");
      tr.appendChild(updated);
      var actions = doc.createElement("td");
      actions.className = "admin-row-actions";
      actions.setAttribute("data-label", "Actions");
      var btn = make(doc, "button", "Open");
      btn.setAttribute("type", "button");
      btn.setAttribute("aria-label", "Open " + (row.title || "module"));
      btn.addEventListener("click", function () {
        onOpen(row.id);
      });
      actions.appendChild(btn);
      tr.appendChild(actions);
      tbody.appendChild(tr);
    });
  }

  function fillDomainOptions(doc, select, domains, placeholder) {
    if (!select) return;
    var current = select.value;
    clear(select);
    var first = make(doc, "option", placeholder);
    first.value = "";
    select.appendChild(first);
    (domains || []).forEach(function (d) {
      var opt = make(doc, "option", d.title_en || d.slug);
      opt.value = d.id;
      select.appendChild(opt);
    });
    select.value = current || "";
  }

  // ---- editor ------------------------------------------------------------------

  function field(form, name) {
    return $(form, '[name="' + name + '"]');
  }

  function valueOf(form, name) {
    var el = field(form, name);
    return el ? String(el.value == null ? "" : el.value) : "";
  }

  function setField(form, name, value) {
    var el = field(form, name);
    if (el) el.value = value == null ? "" : String(value);
  }

  function setChecked(form, name, on) {
    var el = field(form, name);
    if (el) el.checked = !!on;
  }

  function isChecked(form, name) {
    var el = field(form, name);
    return !!(el && el.checked);
  }

  function checkedValues(scope, name) {
    return $$(scope, 'input[name="' + name + '"]')
      .filter(function (el) {
        return el.checked;
      })
      .map(function (el) {
        return String(el.value);
      });
  }

  function fillForm(form, m) {
    setField(form, "title", m.title);
    setField(form, "summary", m.summary);
    setField(form, "language", m.language || "en");
    setField(form, "knowledge_domain_id", m.knowledge_domain_id);
    setField(form, "estimated_minutes", m.estimated_minutes);
    setField(form, "main_media_kind", m.main_media_kind || "none");
    setField(form, "youtube_video_id", m.youtube_video_id);
    setField(form, "written_content", m.written_content);
    setField(form, "key_insights", (m.key_insights || []).join("\n"));
    setField(form, "reflection_questions", (m.reflection_questions || []).join("\n"));
    setField(form, "daily_action", m.daily_action);
    setField(form, "references", (m.references || []).join("\n"));
    setField(form, "author_name", m.author_name);
    setField(form, "reviewer_name", m.reviewer_name);
    setField(form, "last_reviewed_at", m.last_reviewed_at ? String(m.last_reviewed_at).slice(0, 10) : "");
    setChecked(form, "expert_review_required", m.expert_review_required);
    setField(form, "expert_type", m.expert_type);
    setField(form, "expert_reviewer_name", m.expert_reviewer_name);
    setChecked(form, "rights_confirmed", m.rights_confirmed);
    var types = m.knowledge_types || [];
    $$(form, 'input[name="knowledge_types"]').forEach(function (el) {
      el.checked = types.indexOf(String(el.value)) !== -1;
    });
  }

  /** Sends every editable field; the server works out what changed. */
  function collectFields(form) {
    var minutes = valueOf(form, "estimated_minutes").trim();
    return {
      title: valueOf(form, "title"),
      summary: valueOf(form, "summary"),
      language: valueOf(form, "language"),
      knowledge_domain_id: valueOf(form, "knowledge_domain_id") || null,
      estimated_minutes: minutes === "" ? null : minutes,
      main_media_kind: valueOf(form, "main_media_kind") || "none",
      youtube_video_id: valueOf(form, "youtube_video_id").trim() || null,
      written_content: valueOf(form, "written_content"),
      key_insights: lines(valueOf(form, "key_insights")),
      reflection_questions: lines(valueOf(form, "reflection_questions")),
      daily_action: valueOf(form, "daily_action"),
      references: lines(valueOf(form, "references")),
      knowledge_types: checkedValues(form, "knowledge_types"),
      author_name: valueOf(form, "author_name"),
      reviewer_name: valueOf(form, "reviewer_name"),
      expert_review_required: isChecked(form, "expert_review_required"),
      expert_type: valueOf(form, "expert_type") || null,
      expert_reviewer_name: valueOf(form, "expert_reviewer_name"),
      last_reviewed_at: valueOf(form, "last_reviewed_at") || null,
      rights_confirmed: isChecked(form, "rights_confirmed")
    };
  }

  function choice(doc, name, value, label, checked) {
    var wrap = make(doc, "label", null, "admin-choice");
    var input = doc.createElement("input");
    input.setAttribute("type", "checkbox");
    input.setAttribute("name", name);
    input.value = String(value);
    input.checked = !!checked;
    wrap.appendChild(input);
    wrap.appendChild(doc.createTextNode(" " + label));
    return wrap;
  }

  /** Linked ids missing from the option list stay visible (ticked) so they are never dropped silently. */
  function renderChoices(doc, container, items, selected, name, labelOf, unknownLabel) {
    if (!container) return;
    clear(container);
    var picked = selected || [];
    var known = {};
    (items || []).forEach(function (item) {
      known[String(item.id)] = true;
      container.appendChild(choice(doc, name, item.id, labelOf(item), picked.indexOf(item.id) !== -1));
    });
    picked.forEach(function (id) {
      if (!known[String(id)]) {
        container.appendChild(choice(doc, name, id, unknownLabel + " (" + shortId(id) + ")", true));
      }
    });
    if (!container.children.length) {
      container.appendChild(make(doc, "p", "Nothing to choose yet.", "app-note"));
    }
  }

  function renderMissing(doc, root, m) {
    var list = $(root, "[data-missing-list]");
    clear(list);
    var items = (m.missing || []).map(sentence);
    (m.review_markers || []).forEach(function (key) {
      items.push("Remove [REVIEW NEEDED] from " + (FIELD_LABELS[key] || key));
    });
    items.forEach(function (text) {
      list.appendChild(make(doc, "li", text));
    });
    show(list, items.length > 0);
    show($(root, "[data-missing-ok]"), items.length === 0);
  }

  function renderStatusBar(root, status, permissions) {
    var badge = $(root, "[data-status-badge]");
    setText(badge, "Status: " + statusLabel(status));
    if (badge) badge.className = "admin-status-badge is-" + (STATUS_CLASSES[status] || "draft");
    setText($(root, "[data-status-note]"), STATUS_NOTES[status] || "");
    var allowed = buttonsForStatus(status);
    $$(root, "[data-module-action]").forEach(function (btn) {
      var action = btn.getAttribute("data-module-action");
      var visible = allowed.indexOf(action) !== -1;
      var permitted = !!(permissions && permissions[ACTION_PERMISSION[action]]);
      show(btn, visible);
      btn.disabled = !visible || !permitted;
      var reason = $(root, '[data-action-reason="' + action + '"]');
      setText(reason, visible && !permitted ? PERMISSION_REASONS[ACTION_PERMISSION[action]] : "");
      show(reason, visible && !permitted);
    });
    show($(root, "[data-change-summary-wrap]"), status === "published");
    show($(root, "[data-confirm]"), false);
  }

  function renderRevisions(doc, root, revisions) {
    var list = $(root, "[data-revision-list]");
    clear(list);
    var rows = revisions || [];
    show($(root, "[data-revisions-empty]"), rows.length === 0);
    rows.forEach(function (r) {
      var li = make(doc, "li", null, "admin-revision");
      li.appendChild(make(doc, "strong", "Version " + r.version));
      li.appendChild(make(doc, "span", " · " + (r.change_summary || "No summary")));
      var meta = [formatWhen(r.created_at), "editor " + shortId(r.edited_by)];
      if (r.approved_by) meta.push("approver " + shortId(r.approved_by));
      li.appendChild(make(doc, "p", meta.join(" · "), "app-note"));
      list.appendChild(li);
    });
  }

  function importProblemText(p) {
    return (
      (p.row ? "Line " + p.row : "File") + (p.column ? ", " + p.column : "") + ": " + (p.message || "Problem")
    );
  }

  function templateHref() {
    return "data:text/csv;charset=utf-8," + encodeURIComponent(IMPORT_TEMPLATE + "\n");
  }

  function readFileText(file) {
    if (file && typeof file.text === "function") return file.text();
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        resolve(String(reader.result || ""));
      };
      reader.onerror = function () {
        reject(reader.error);
      };
      reader.readAsText(file, "utf-8");
    });
  }

  /** { text } or { error } with a message for the person. */
  async function readImportFile(file) {
    if (!file) return { error: "Choose a CSV file first." };
    if (!/\.csv$/i.test(String(file.name || ""))) return { error: "Choose a .csv file saved as CSV UTF-8." };
    if (Number(file.size) > IMPORT_MAX_BYTES) return { error: IMPORT_TOO_BIG };
    var text;
    try {
      text = await readFileText(file);
    } catch (_err) {
      return { error: "The file could not be read. Choose it again." };
    }
    text = String(text || "");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    if (text.length > IMPORT_MAX_CHARS) return { error: IMPORT_TOO_BIG };
    if (/\uFFFD/.test(text)) return { error: IMPORT_NOT_UTF8 };
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) return { error: IMPORT_NOT_TEXT };
    if (!text.trim()) return { error: "The file is empty. It needs the header row and at least one data row." };
    return { text: text };
  }

  function renderProblems(doc, list, problems) {
    clear(list);
    (problems || []).forEach(function (p) {
      list.appendChild(make(doc, "li", (p.line ? "Line " + p.line + ": " : "") + (p.message || p.code)));
    });
  }

  // ---- page controller -------------------------------------------------------

  function mount(doc) {
    var root = doc.querySelector("[data-admin-modules]");
    if (!root || !AuthApi) return null;
    var win = doc.defaultView || (typeof window !== "undefined" ? window : null);
    var state = {
      domains: [],
      dimensions: [],
      permissions: {},
      module: null,
      revisions: [],
      options: { practices: [], modules: [] },
      dirty: false,
      confirmAction: null,
      leave: null,
      busy: false,
      pendingSecret: null,
      importText: null,
      importBusy: false,
      areasBusy: false
    };

    var status = $(root, "[data-admin-status]");
    var form = $(root, "[data-module-form]");
    var newForm = $(root, "[data-new-form]");
    var filterStatus = $(root, "[data-filter-status]");
    var filterDomain = $(root, "[data-filter-domain]");
    var editMessageEl = $(root, "[data-edit-message]");
    var previewBox = $(root, "[data-preview-box]");
    var contentProblems = $(root, "[data-content-problems]");
    var youtubeError = $(root, "[data-youtube-error]");
    var changeSummary = $(root, "[data-change-summary]");

    function say(text) {
      setText(status, text);
    }

    function editMessage(text) {
      setText(editMessageEl, text);
    }

    function setDirty(on) {
      state.dirty = !!on;
      show($(root, "[data-unsaved]"), state.dirty);
      if (!state.dirty) {
        state.leave = null;
        show($(root, "[data-leave-confirm]"), false);
      }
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

    /**
     * 401 / 403 → staff gate. A 403 on one action (actionEl given) only explains
     * the missing permission next to that action.
     */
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
        toGate("Your account does not have permission for learning modules. " + GATE_MESSAGE);
        return true;
      }
      return false;
    }

    function clearEditorErrors() {
      editMessage("");
      clear(contentProblems);
      setText(youtubeError, "");
      show($(root, "[data-stale]"), false);
    }

    function showWriteError(res) {
      if (authFailure(res, editMessageEl)) return;
      var body = bodyOf(res);
      say("");
      if (res && res.status === 409 && body.error === "stale") {
        show($(root, "[data-stale]"), true);
        editMessage("This module was changed by someone else. Reload it before saving again.");
        return;
      }
      editMessage(messageOf(res, "Something went wrong. Try again."));
      if (body.error === "markdown_problems") renderProblems(doc, contentProblems, body.problems);
      if (body.error === "youtube_id_only" || body.error === "invalid_youtube_id") {
        setText(youtubeError, body.message);
      }
      if (body.error === "revision_failed" && body.module) {
        state.module = body.module;
      }
    }

    function applyListPermissions() {
      var canEdit = !!state.permissions.edit;
      var btn = $(root, "[data-new-module]");
      if (btn) btn.disabled = !canEdit;
      var reason = $(root, "[data-new-module-reason]");
      setText(reason, canEdit ? "" : PERMISSION_REASONS.edit);
      show(reason, !canEdit);
      var checkBtn = $(root, "[data-import-check]");
      if (checkBtn) checkBtn.disabled = !canEdit;
      var importReason = $(root, "[data-import-reason]");
      setText(importReason, canEdit ? "" : PERMISSION_REASONS.edit);
      show(importReason, !canEdit);
      if (!canEdit) setImportReady(false);
    }

    // ---- CSV import ----

    var importSummary = $(root, "[data-import-summary]");
    var importProblems = $(root, "[data-import-problems]");
    var importMore = $(root, "[data-import-more]");

    function setImportReady(on) {
      var commitBtn = $(root, "[data-import-commit]");
      if (commitBtn) commitBtn.disabled = !on;
      if (!on) state.importText = null;
    }

    function importMessage(text) {
      show($(root, "[data-import-results]"), true);
      setText(importSummary, text);
    }

    function resetImportResults() {
      show($(root, "[data-import-results]"), false);
      setText(importSummary, "");
      clear(importProblems);
      setText(importMore, "");
    }

    function renderImportProblems(problems, total) {
      clear(importProblems);
      (problems || []).forEach(function (p) {
        importProblems.appendChild(make(doc, "li", importProblemText(p)));
      });
      var listed = (problems || []).length;
      setText(importMore, total > listed ? "Showing the first " + listed + " of " + total + " problems." : "");
    }

    function showImportFailure(res) {
      var body = bodyOf(res);
      show($(root, "[data-import-results]"), true);
      if (authFailure(res, importSummary)) return;
      if (res && res.status === 413) {
        setText(importSummary, body.message || IMPORT_TOO_BIG);
        return;
      }
      setText(importSummary, messageOf(res, "The file could not be checked. Try again."));
      if (body.problems) renderImportProblems(body.problems, body.problem_total || body.problems.length);
    }

    function lineList(rows) {
      return (rows || [])
        .map(function (r) {
          return typeof r === "object" ? r.row : r;
        })
        .join(", ");
    }

    async function runImportCheck() {
      if (state.importBusy) return;
      state.importBusy = true;
      setImportReady(false);
      resetImportResults();
      try {
        var fileInput = $(root, "[data-import-file]");
        var file = fileInput && fileInput.files ? fileInput.files[0] : null;
        var read = await readImportFile(file);
        if (read.error) {
          importMessage(read.error);
          return;
        }
        importMessage("Checking the file…");
        var res = await AuthApi.adminModulesPost("import_check", { csv_text: read.text });
        if (!okResult(res)) {
          showImportFailure(res);
          return;
        }
        var data = bodyOf(res);
        var c = data.counts || {};
        renderImportProblems(data.problems, data.problem_total || 0);
        if (!data.valid) {
          importMessage(
            data.problem_total +
              (data.problem_total === 1 ? " problem" : " problems") +
              " found. Fix the file and check it again. Nothing was imported."
          );
          return;
        }
        var skipped = c.already_imported
          ? " " + c.already_imported + " already imported row" + (c.already_imported === 1 ? " will" : "s will") + " be skipped."
          : "";
        if (!c.will_create && !c.links_to_complete) {
          importMessage("Nothing to import: every row is already imported.");
          return;
        }
        state.importText = read.text;
        setImportReady(true);
        importMessage(
          "No problems found. Ready to create " +
            c.will_create +
            " draft module" +
            (c.will_create === 1 ? "." : "s.") +
            skipped
        );
      } finally {
        state.importBusy = false;
      }
    }

    async function runImportCommit() {
      if (state.importBusy || !state.importText) return;
      state.importBusy = true;
      var text = state.importText;
      setImportReady(false);
      clear(importProblems);
      setText(importMore, "");
      importMessage("Importing…");
      try {
        var res = await AuthApi.adminModulesPost("import_commit", { csv_text: text });
        var body = bodyOf(res);
        if (okResult(res)) {
          var c = body.counts || {};
          importMessage(
            "Imported " +
              c.created +
              " draft module" +
              (c.created === 1 ? "." : "s.") +
              (c.already_imported ? " Skipped " + c.already_imported + " already imported." : "") +
              (c.links_completed ? " Added missing dimensions to " + c.links_completed + "." : "")
          );
          await loadList();
          return;
        }
        showImportFailure(res);
        if (body.error === "import_incomplete") {
          setText(
            importMore,
            "Created lines: " +
              (lineList(body.created) || "none") +
              ". Not created lines: " +
              (lineList(body.not_created) || "none") +
              "."
          );
          await loadList();
        }
      } finally {
        state.importBusy = false;
      }
    }

    async function loadList() {
      say("Loading…");
      var res = await AuthApi.adminModulesGet({
        status: filterStatus ? filterStatus.value : "",
        domain: filterDomain ? filterDomain.value : ""
      });
      if (authFailure(res, null)) return res;
      if (!okResult(res)) {
        say(messageOf(res, "Could not load modules."));
        return res;
      }
      var data = bodyOf(res);
      state.domains = data.domains || [];
      state.dimensions = data.dimensions || [];
      state.permissions = data.permissions || {};
      fillDomainOptions(doc, filterDomain, state.domains, "All domains");
      $$(root, "[data-domain-select]").forEach(function (select) {
        fillDomainOptions(doc, select, state.domains, "Choose a domain");
      });
      renderList(doc, root, data.modules, state.domains, function (id) {
        openEditor(id);
      });
      applyListPermissions();
      say("");
      return res;
    }

    function backToList() {
      setDirty(false);
      state.module = null;
      showView("list");
      loadList();
    }

    function openNew() {
      if (!state.permissions.edit) return;
      showView("new");
      setField(newForm, "title", "");
      setField(newForm, "language", "en");
      setField(newForm, "knowledge_domain_id", "");
      setField(newForm, "sequence_number", "");
      setText($(root, "[data-new-error]"), "");
      say("");
    }

    async function createDraft() {
      var errorEl = $(root, "[data-new-error]");
      setText(errorEl, "");
      var title = valueOf(newForm, "title").trim();
      var domain = valueOf(newForm, "knowledge_domain_id");
      if (!title) {
        setText(errorEl, "Please enter a title.");
        return;
      }
      if (!domain) {
        setText(errorEl, "Choose a knowledge domain.");
        return;
      }
      var fields = {
        title: title,
        language: valueOf(newForm, "language"),
        knowledge_domain_id: domain
      };
      var sequence = valueOf(newForm, "sequence_number").trim();
      if (sequence) fields.sequence_number = sequence;
      say("Creating draft…");
      var res = await AuthApi.adminModulesPost("create", { fields: fields });
      if (!okResult(res)) {
        if (!authFailure(res, errorEl)) {
          say("");
          setText(errorEl, messageOf(res, "Could not create the module."));
        }
        return;
      }
      await openEditor(bodyOf(res).module.id, "Draft created.");
    }

    function syncMedia() {
      var youtube = valueOf(form, "main_media_kind") === "youtube" || !!valueOf(form, "youtube_video_id");
      show($(root, "[data-youtube-wrap]"), youtube);
    }

    /** Labels are optional at publish: a reminder only, never a reason to disable Save or Publish. */
    function syncKnowledgeTypeReminder() {
      show($(root, "[data-knowledge-type-reminder]"), checkedValues(form, "knowledge_types").length === 0);
    }

    function setFormEnabled(on) {
      $$(form, "input, select, textarea").forEach(function (el) {
        el.disabled = !on;
      });
      var previewBtn = $(root, "[data-preview]");
      if (previewBtn) previewBtn.disabled = !on;
    }

    function renderEditor(m, revisions) {
      state.module = m;
      state.revisions = revisions || [];
      setText($(root, "[data-edit-title]"), m.title || "Untitled module");
      setText(
        $(root, "[data-edit-meta]"),
        [
          m.module_code,
          m.sequence_number != null ? "Sequence " + m.sequence_number : null,
          "Version " + (m.content_version || 1),
          m.slug ? "/" + m.slug : null
        ]
          .filter(Boolean)
          .join(" · ")
      );
      fillForm(form, m);
      syncKnowledgeTypeReminder();
      renderChoices(
        doc,
        $(root, "[data-dimension-options]"),
        state.dimensions,
        m.dimension_ids,
        "dimension_ids",
        function (d) {
          return d.title_en || d.key;
        },
        "Unknown dimension"
      );
      renderChoices(
        doc,
        $(root, "[data-practice-options]"),
        state.options.practices,
        m.practice_ids,
        "practice_ids",
        function (p) {
          return p.title + (p.slug ? " (" + p.slug + ")" : "");
        },
        "Practice no longer published"
      );
      renderChoices(
        doc,
        $(root, "[data-module-options]"),
        state.options.modules.filter(function (o) {
          return o.id !== m.id;
        }),
        m.related_ids,
        "related_ids",
        function (o) {
          return (o.module_code ? o.module_code + " · " : "") + o.title;
        },
        "Unknown module"
      );
      syncMedia();
      renderMissing(doc, root, m);
      renderStatusBar(root, m.publication_status, state.permissions);
      renderRevisions(doc, root, state.revisions);
      setFormEnabled(!!EDITABLE_STATUSES[m.publication_status] && !!state.permissions.edit);
      clear(previewBox);
      show($(root, "[data-preview-wrap]"), false);
      clearEditorErrors();
      if (changeSummary) changeSummary.value = "";
      setDirty(false);
    }

    async function fetchModule(id) {
      var res = await AuthApi.adminModulesGet({ id: id });
      if (authFailure(res, null)) return null;
      if (!okResult(res)) {
        say(messageOf(res, "Could not load the module."));
        return null;
      }
      var data = bodyOf(res);
      if (data.permissions) state.permissions = data.permissions;
      return data;
    }

    async function openEditor(id, message) {
      say("Loading…");
      var data = await fetchModule(id);
      if (!data) return;
      var opts = await AuthApi.adminModulesGet({ view: "link_options", exclude: id });
      if (authFailure(opts, null)) return;
      var optionsNote = "";
      if (okResult(opts)) {
        state.options = {
          practices: bodyOf(opts).practices || [],
          modules: bodyOf(opts).modules || []
        };
      } else {
        state.options = { practices: [], modules: [] };
        optionsNote = " Practice and module lists could not be loaded.";
      }
      showView("edit");
      renderEditor(data.module, data.revisions);
      say((message || "") + optionsNote);
      await loadCheckinAreas(data.module.id);
    }

    // ---- check-in areas (saved separately from the module form) ----

    var areasBox = $(root, "[data-checkin-area-options]");
    var areasStatus = $(root, "[data-checkin-areas-status]");
    var areasError = $(root, "[data-checkin-areas-error]");

    function areaInputs() {
      return $$(areasBox, 'input[name="checkin_areas"]');
    }

    function setAreasEnabled(on) {
      areaInputs().forEach(function (el) {
        el.disabled = !on;
      });
      var btn = $(root, "[data-checkin-areas-save]");
      if (btn) btn.disabled = !on;
    }

    function showAreas(areas) {
      areaInputs().forEach(function (el) {
        el.checked = areas.indexOf(el.value) !== -1;
      });
    }

    function areasFailure(res, fallback) {
      setText(areasStatus, "");
      if (res && res.status === 403 && bodyOf(res).error === "forbidden") {
        setText(areasError, AREAS_NEED_EDIT);
        return;
      }
      if (!authFailure(res, areasError)) setText(areasError, messageOf(res, fallback));
    }

    async function loadCheckinAreas(id) {
      setText(areasStatus, "");
      setText(areasError, "");
      showAreas([]);
      setAreasEnabled(false);
      var canEdit = !!state.permissions.edit;
      var reason = $(root, "[data-checkin-areas-reason]");
      setText(reason, canEdit ? "" : AREAS_NEED_EDIT);
      show(reason, !canEdit);
      if (!canEdit) return;
      setText(areasStatus, "Loading check-in areas…");
      var res = await AuthApi.adminModulesPost("get_checkin_areas", { id: id });
      if (!state.module || state.module.id !== id) return;
      if (!okResult(res)) {
        areasFailure(res, "Could not load the check-in areas.");
        return;
      }
      var areas = bodyOf(res).areas || [];
      showAreas(areas);
      setAreasEnabled(true);
      setText(areasStatus, areas.length ? "" : "Not suggested for any check-in area yet.");
    }

    async function saveCheckinAreas() {
      var m = state.module;
      if (!m || state.areasBusy || !state.permissions.edit) return;
      state.areasBusy = true;
      setText(areasError, "");
      setText(areasStatus, "Saving check-in areas…");
      try {
        var res = await AuthApi.adminModulesPost("set_checkin_areas", {
          id: m.id,
          areas: checkedValues(areasBox, "checkin_areas")
        });
        if (!okResult(res)) {
          areasFailure(res, "Could not save the check-in areas. Try again.");
          return;
        }
        var saved = bodyOf(res).areas || [];
        showAreas(saved);
        setText(
          areasStatus,
          saved.length
            ? "Check-in areas saved (" + saved.length + " selected)."
            : "Check-in areas saved. This module is not suggested for any area."
        );
      } finally {
        state.areasBusy = false;
      }
    }

    async function reloadModule(message) {
      if (!state.module) return;
      var data = await fetchModule(state.module.id);
      if (!data) return;
      renderEditor(data.module, data.revisions);
      say(message || "");
    }

    function changedLinks(saved) {
      var links = {};
      var dims = checkedValues($(root, "[data-dimension-options]"), "dimension_ids");
      var practices = checkedValues($(root, "[data-practice-options]"), "practice_ids");
      var related = checkedValues($(root, "[data-module-options]"), "related_ids");
      if (!sameSet(dims, saved.dimension_ids)) links.dimension_ids = dims;
      if (!sameSet(practices, saved.practice_ids)) links.practice_ids = practices;
      if (!sameSet(related, saved.related_ids)) links.related_ids = related;
      return Object.keys(links).length ? links : null;
    }

    async function save() {
      var m = state.module;
      if (!m || state.busy) return;
      state.busy = true;
      clearEditorErrors();
      say("Saving…");
      var summary = changeSummary ? changeSummary.value.trim() : "";
      try {
        var res = await AuthApi.adminModulesPost("save", {
          id: m.id,
          fields: collectFields(form),
          expected_updated_at: m.updated_at,
          change_summary: summary || undefined
        });
        if (!okResult(res)) {
          showWriteError(res);
          return;
        }
        var fieldsUnchanged = !!bodyOf(res).unchanged;
        var saved = bodyOf(res).module || m;
        state.module = saved;
        var links = changedLinks(saved);
        if (links) {
          var linkRes = await AuthApi.adminModulesPost(
            "set_links",
            Object.assign(
              { id: m.id, expected_updated_at: saved.updated_at, change_summary: summary || undefined },
              links
            )
          );
          if (!okResult(linkRes)) {
            showWriteError(linkRes);
            if (!fieldsUnchanged && editMessageEl) {
              editMessage("Fields were saved, but the links were not. " + editMessageEl.textContent);
            }
            return;
          }
        }
        if (fieldsUnchanged && !links) {
          say("No changes to save.");
          setDirty(false);
          return;
        }
        await reloadModule(
          saved.publication_status === "published" ? "Saved. A new version was created." : "Saved."
        );
      } finally {
        state.busy = false;
      }
    }

    async function perform(action) {
      var m = state.module;
      if (!m || state.busy) return;
      state.busy = true;
      clearEditorErrors();
      say("Working…");
      var summary = changeSummary ? changeSummary.value.trim() : "";
      try {
        var res = await AuthApi.adminModulesPost(action, {
          id: m.id,
          expected_updated_at: m.updated_at,
          change_summary: summary || undefined
        });
        if (!okResult(res)) {
          showWriteError(res);
          return;
        }
        await reloadModule(DONE_TEXT[action] || "Done.");
      } finally {
        state.busy = false;
      }
    }

    function requestAction(action) {
      if (action === "save") {
        save();
        return;
      }
      if (state.dirty) {
        editMessage("You have unsaved changes. Save them first, or reload the module to discard them.");
        return;
      }
      if (CONFIRM_TEXT[action]) {
        state.confirmAction = action;
        setText($(root, "[data-confirm-text]"), CONFIRM_TEXT[action]);
        setText($(root, "[data-confirm-yes]"), "Yes, " + ACTION_LABELS[action].toLowerCase());
        show($(root, "[data-confirm]"), true);
        return;
      }
      perform(action);
    }

    async function runPreview() {
      clear(contentProblems);
      editMessage("");
      var res = await AuthApi.adminModulesPost("preview", {
        written_content: valueOf(form, "written_content")
      });
      if (!okResult(res)) {
        showWriteError(res);
        return;
      }
      show($(root, "[data-preview-wrap]"), true);
      renderPreview(doc, previewBox, bodyOf(res).html);
      if (!previewBox.children.length && !previewBox.textContent) {
        setText(previewBox, "Nothing to preview yet.");
      }
      renderProblems(doc, contentProblems, bodyOf(res).problems);
    }

    function requestLeave(go) {
      if (!state.dirty) {
        go();
        return;
      }
      state.leave = go;
      show($(root, "[data-unsaved]"), true);
      show($(root, "[data-leave-confirm]"), true);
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
          data.mfa_enrolled
            ? "Enter a 6-digit authenticator code."
            : "Enroll an authenticator app, then confirm with a code."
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

    [filterStatus, filterDomain].forEach(function (select) {
      if (select) {
        select.addEventListener("change", function () {
          loadList();
        });
      }
    });

    var newBtn = $(root, "[data-new-module]");
    if (newBtn) newBtn.addEventListener("click", openNew);

    var templateLink = $(root, "[data-import-template]");
    if (templateLink) templateLink.setAttribute("href", templateHref());

    var importFile = $(root, "[data-import-file]");
    if (importFile) {
      importFile.addEventListener("change", function () {
        setImportReady(false);
        resetImportResults();
      });
    }
    var importCheckBtn = $(root, "[data-import-check]");
    if (importCheckBtn) importCheckBtn.addEventListener("click", runImportCheck);
    var importCommitBtn = $(root, "[data-import-commit]");
    if (importCommitBtn) importCommitBtn.addEventListener("click", runImportCommit);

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
      ["input", "change"].forEach(function (type) {
        form.addEventListener(type, function (ev) {
          setDirty(true);
          var name = ev && ev.target && ev.target.getAttribute ? ev.target.getAttribute("name") : "";
          if (name === "main_media_kind" || name === "youtube_video_id") syncMedia();
          if (name === "knowledge_types") syncKnowledgeTypeReminder();
        });
      });
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var saveBtn = $(root, '[data-module-action="save"]');
        if (saveBtn && !saveBtn.hidden && !saveBtn.disabled) save();
      });
    }

    $$(root, "[data-module-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (btn.disabled) return;
        requestAction(btn.getAttribute("data-module-action"));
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

    var previewBtn = $(root, "[data-preview]");
    if (previewBtn) previewBtn.addEventListener("click", runPreview);

    var areasSaveBtn = $(root, "[data-checkin-areas-save]");
    if (areasSaveBtn) {
      areasSaveBtn.addEventListener("click", function () {
        if (!areasSaveBtn.disabled) saveCheckinAreas();
      });
    }

    var reloadBtn = $(root, "[data-reload]");
    if (reloadBtn) {
      reloadBtn.addEventListener("click", function () {
        setDirty(false);
        reloadModule("Reloaded the latest version.");
      });
    }

    var backBtn = $(root, "[data-back-list]");
    if (backBtn) {
      backBtn.addEventListener("click", function () {
        requestLeave(backToList);
      });
    }

    var leaveGo = $(root, "[data-leave-go]");
    if (leaveGo) {
      leaveGo.addEventListener("click", function () {
        var go = state.leave;
        setDirty(false);
        if (go) go();
      });
    }
    var leaveStay = $(root, "[data-leave-stay]");
    if (leaveStay) {
      leaveStay.addEventListener("click", function () {
        state.leave = null;
        show($(root, "[data-leave-confirm]"), false);
      });
    }

    $$(root, ".admin-top-nav a").forEach(function (link) {
      link.addEventListener("click", function (ev) {
        if (!state.dirty) return;
        ev.preventDefault();
        requestLeave(function () {
          if (win && win.location) win.location.href = link.getAttribute("href");
        });
      });
    });

    if (win && win.addEventListener) {
      win.addEventListener("beforeunload", function (ev) {
        if (!state.dirty) return;
        ev.preventDefault();
        ev.returnValue = "";
      });
    }

    return { ready: boot(), state: state };
  }

  return {
    mount: mount,
    renderPreview: renderPreview,
    buttonsForStatus: buttonsForStatus,
    collectFields: collectFields,
    readImportFile: readImportFile,
    IMPORT_TEMPLATE: IMPORT_TEMPLATE,
    STATUS_ACTIONS: STATUS_ACTIONS
  };
});
